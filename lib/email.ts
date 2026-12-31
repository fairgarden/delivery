import { randomUUID } from 'node:crypto'
import { desc, eq } from 'drizzle-orm'
import type { Transporter } from 'nodemailer'
import type { Pattern } from './address-pattern.ts'
import type { Mailbox } from './addresses.ts'
import { getConfig, isAtHome, isLocalHost, type SesSettings } from './config.ts'
import { db } from './db.ts'
import { mockMessages, type HeldFor } from './schema.ts'
import type { Site } from './site.ts'

/**
 * Sending email, through the first of these there is: an SMTP server
 * (`FG_DELIVERY_SMTP_URL`), Amazon SES (`FG_DELIVERY_SES_REGION`), or Resend
 * (`RESEND_API_KEY`, as its Vercel integration sets). Each is loaded when it is
 * first sent through, so a deployment pays for the one it has.
 *
 * With none, on a computer this is being worked on, it goes into a mock
 * mailbox that `/dev/mailbox` shows, whole, so that a sign-in can be finished
 * there. So it does on a preview, whatever there is to send it through: see
 * `preview.ts` for who can open that. On any other public host nothing is sent:
 * anyone who could read that mailbox could sign in as anyone.
 * `FG_DELIVERY_MOCK_EMAIL=true` has one all the same, for a demo.
 */

export interface Message {
  from: Mailbox
  to: string
  subject: string
  html: string
  text: string | null
  /** Where an answer goes, when that is not where it is from. */
  replyTo?: Mailbox
  files?: readonly { name: string; type: string; content: Buffer }[]
  /** Where a mail program says that whoever got it wants no more like it. */
  unsubscribe?: string | null
  /** The attempt it is, so that one sent twice by a retry is one email where the provider can tell. */
  id: string
}

export type Provider = 'smtp' | 'ses' | 'resend' | 'mock'

export interface Sent {
  provider: Provider
  /** What the provider calls it, by which it says later what became of it. */
  providerId: string | null
}

/** Nothing is set up to send it with. */
export class EmailNotConfigured extends Error {
  constructor() {
    super('Email is not set up: set FG_DELIVERY_EMAIL_ADDRESS, and FG_DELIVERY_SMTP_URL or FG_DELIVERY_SES_REGION, or connect Resend, which sets RESEND_API_KEY')
    this.name = 'EmailNotConfigured'
  }
}

/**
 * Why one did not go. `Refused` is about this email, and `NoInbox` about this
 * address, each for good; `NotNow` is too, and for now, as a mail server says of whoever it does not
 * know yet. Everything else is about what it goes through, and passes: too many at
 * once (`Rate`), or in a day (`Quota`); the account turned away (`Account`), or
 * the domain it is from (`Domain`); or no answer (`Away`).
 */
export type WhyNot = 'Refused' | 'NoInbox' | 'NotNow' | 'Rate' | Exclude<HeldFor, 'Contacts'>

/** It did not go. */
export class NotSent extends Error {
  readonly why: WhyNot
  /** How long it says to wait, where it does. */
  readonly forMs: number | undefined
  constructor(message: string, why: WhyNot, { forMs, cause }: { forMs?: number; cause?: unknown } = {}) {
    super(message, cause === undefined ? undefined : { cause })
    this.name = 'NotSent'
    this.why = why
    this.forMs = forMs
  }
}

const isLocalSite = (site: Site) => isAtHome() && isLocalHost(new URL(site.url).hostname)

/** What there is to send a site's email through, whether or not anything says who it is from: the same for every site, but on a computer this is being worked on. */
export const carrierAt = (site: Site | undefined): Provider | undefined => {
  const { email } = getConfig()
  if (!email.isReal) return 'mock'
  if (email.smtpUrl) return 'smtp'
  if (email.ses) return 'ses'
  if (email.resendApiKey) return 'resend'
  return (site && isLocalSite(site)) || email.forceMock ? 'mock' : undefined
}

/** What a site's email is from. On a computer this is being worked on, where it goes no further, an address for each app will do. */
export const patternAt = (site: Site): Pattern | undefined => getConfig().email.address ?? (carrierAt(site) === 'mock' ? { form: 'app', local: '{app}', domain: '{tenant}' } : undefined)

/** What a site sends email through; undefined where it sends none. */
export const providerAt = (site: Site): Provider | undefined => (patternAt(site) ? carrierAt(site) : undefined)

/** A word of a header that is not in ASCII, in pieces no longer than one may be: RFC 2047. */
const encoded = (words: string): string => {
  const pieces: string[] = ['']
  for (const letter of words) {
    if (Buffer.byteLength(pieces[pieces.length - 1] + letter) > 45) pieces.push('')
    pieces[pieces.length - 1] += letter
  }
  return pieces.map((piece) => `=?UTF-8?B?${Buffer.from(piece).toString('base64')}?=`).join(' ')
}

/** Nothing in a name that would end its quotes, or its header. */
const plain = (name: string): string => name.replace(/[\\"\p{Cc}]+/gu, ' ').trim()

/** A name and an address as people read them: "Membership Committee" <members@example.org>. */
export const written = ({ name, address }: Mailbox): string => `"${plain(name)}" <${address}>`

/** The same as a header has it, for a provider that takes it as it is. */
const inHeader = ({ name, address }: Mailbox): string => (/^[\x20-\x7e]*$/.test(plain(name)) ? written({ name, address }) : `${encoded(plain(name))} <${address}>`)

/** What has a mail program show a button for it: RFC 8058. */
const headersOf = ({ unsubscribe }: Pick<Message, 'unsubscribe'>): Record<string, string> => (unsubscribe ? { 'List-Unsubscribe': `<${unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : {})

let transporter: Transporter | undefined

/**
 * What a mail server means by its answer. A 4xx is for now, and a 5xx for good:
 * but only what it says of the address, or of the email itself, is about this
 * one. That the password is wrong, or that it will not send for this domain, is
 * said with a 5xx too, and is so of every other.
 */
const whyNotSmtp = ({ code, responseCode = 0, command = '', response = '' }: { code?: string; responseCode?: number; command?: string; response?: string }): WhyNot => {
  if (code === 'EAUTH' || command.startsWith('AUTH') || responseCode === 530 || responseCode === 535) return 'Account'
  if (/daily|quota/i.test(response) && command !== 'RCPT TO') return 'Quota'
  if (/throttl|too many|\brates?\b|ratelimit/i.test(response) && responseCode < 500) return 'Rate'
  if (responseCode < 500) return responseCode >= 400 && command === 'RCPT TO' ? 'NotNow' : 'Away'
  if (/relay/i.test(response)) return 'Account'
  if (command === 'MAIL FROM') return 'Domain'
  if (command !== 'RCPT TO') return 'Refused'
  // It can be of who writes as well, or of how much: only of what is said of the inbox is it known. A 5.1 is of the address, but for 5.1.7 and 5.1.8, which are of the sender’s, and a 5.2 is of what is there.
  const [said, about] = /\b5\.(\d)\.\d+/.exec(response) ?? []
  const isOfInbox = about ? (about === '1' && said !== '5.1.7' && said !== '5.1.8') || about === '2' : /\b(user|mailbox|inbox|recipient|account)\b/i.test(response) && !/\b(sender|sending|client|host|limit|exceeded|blocked|policy)\b/i.test(response)
  return isOfInbox ? 'NoInbox' : 'Refused'
}

const bySmtp = async (url: string, { id, from, to, subject, html, text, replyTo, files = [], unsubscribe }: Message): Promise<Sent> => {
  const { default: nodemailer } = await import('nodemailer')
  // Its own patience is minutes, in which somebody else would have taken this up.
  transporter ??= nodemailer.createTransport(url, { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 45_000 } as object)
  try {
    const { messageId } = await transporter.sendMail({
      from: { ...from, name: plain(from.name) },
      to,
      subject,
      html,
      ...(text ? { text } : {}),
      // The same each time it is tried, so that one that went out twice is known for one.
      messageId: `<${id}@${from.address.split('@')[1]}>`,
      headers: headersOf({ unsubscribe }),
      attachments: files.map(({ name, type, content }) => ({ filename: name, contentType: type, content })),
      // A mail server says that something bounced by writing to whoever it was from, and to nobody else.
      ...(replyTo ? { replyTo: { ...replyTo, name: plain(replyTo.name) }, envelope: { from: replyTo.address, to } } : {}),
    })
    return { provider: 'smtp', providerId: messageId ?? null }
  } catch (error) {
    const { responseCode } = error as { responseCode?: number }
    throw new NotSent(`The SMTP server did not take it${responseCode ? `: ${responseCode}` : ''}`, whyNotSmtp(error as object), { cause: error })
  }
}

/** What SES means: most of what it answers 400 to is about the account. https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_SendEmail.html */
const whyNotSes = (status: number, error: string, message: string): WhyNot => {
  if (/quota/i.test(message)) return 'Quota'
  if (status === 429 || /Throttling|TooManyRequests/.test(error)) return 'Rate'
  if (status >= 500) return 'Away'
  if (error === 'MailFromDomainNotVerifiedException' || /not verified/i.test(message)) return 'Domain'
  return error === 'MessageRejected' || error === 'BadRequestException' ? 'Refused' : 'Account'
}

/** SES's own API, signed as AWS has every request be. Its SDK would be some megabytes for this one. */
const bySes = async ({ region, configurationSet, ...credentials }: SesSettings, { from, to, subject, html, text, replyTo, files = [], unsubscribe }: Message): Promise<Sent> => {
  const { AwsClient } = await import('aws4fetch')
  const said = (Data: string) => ({ Data, Charset: 'UTF-8' })
  const headers = Object.entries(headersOf({ unsubscribe })).map(([Name, Value]) => ({ Name, Value }))
  const response = await new AwsClient({ ...credentials, region, service: 'ses', retries: 0 })
    .fetch(`https://email.${region}.amazonaws.com/v2/email/outbound-emails`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        FromEmailAddress: inHeader(from),
        Destination: { ToAddresses: [to] },
        ...(replyTo ? { ReplyToAddresses: [inHeader(replyTo)] } : {}),
        Content: {
          Simple: {
            Subject: said(subject),
            Body: { Html: said(html), ...(text ? { Text: said(text) } : {}) },
            ...(headers.length > 0 ? { Headers: headers } : {}),
            ...(files.length > 0 ? { Attachments: files.map(({ name, type, content }) => ({ FileName: name, ContentType: type, ContentDisposition: 'ATTACHMENT', RawContent: content.toString('base64') })) } : {}),
          },
        },
        ...(configurationSet ? { ConfigurationSetName: configurationSet } : {}),
      }),
      signal: AbortSignal.timeout(20_000),
    })
    .catch((cause: unknown) => {
      throw new NotSent('SES could not be reached', 'Away', { cause })
    })
  const answer = (await response.json().catch(() => ({}))) as { MessageId?: string; message?: string; Message?: string }
  if (response.ok) return { provider: 'ses', providerId: answer.MessageId ?? null }
  const error = response.headers.get('x-amzn-errortype')?.split(':')[0] ?? ''
  // Only what kind it is goes on: what it says may quote the address.
  throw new NotSent(`SES answered ${response.status} ${error}`.trim(), whyNotSes(response.status, error, answer.message ?? answer.Message ?? ''))
}

/** What Resend means. A `validation_error` is about the email, unless it is about the key or the domain. https://resend.com/docs/api-reference/errors */
const whyNotResend = ({ name, message, statusCode }: { name: string; message: string; statusCode: number | null }): WhyNot => {
  if (name === 'daily_quota_exceeded' || name === 'monthly_quota_exceeded') return 'Quota'
  if (statusCode === 429 || name === 'rate_limit_exceeded') return 'Rate'
  if (statusCode === 401 || /api key/i.test(message)) return 'Account'
  if (statusCode === 403) return name === 'validation_error' ? 'Domain' : 'Account'
  if (statusCode === 400 || statusCode === 422) return 'Refused'
  // The same email is being taken this very moment, say.
  return statusCode === 409 ? 'NotNow' : 'Away'
}

const RESENDS_PATIENCE_MS = 20_000

/** With no text it is told so: it would otherwise make some from the HTML, and what is sent is what the app wrote. */
const byResend = async (key: string, { id, from, to, subject, html, text, replyTo, files = [], unsubscribe }: Message): Promise<Sent> => {
  const { Resend } = await import('resend')
  let timer: ReturnType<typeof setTimeout> | undefined
  // It has no patience of its own to set. One that went after all is one email: the next try has the same key.
  const tooLong = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('It took too long')), RESENDS_PATIENCE_MS)))
  const asked = new Resend(key).emails.send(
    { from: written(from), to, subject, html, text: text ?? '', headers: headersOf({ unsubscribe }), ...(replyTo ? { replyTo: written(replyTo) } : {}), attachments: files.map(({ name, type, content }) => ({ filename: name, contentType: type, content })) },
    { idempotencyKey: id }
  )
  const { data, error, headers } = await Promise.race([asked, tooLong])
    .catch((cause: unknown) => {
      throw new NotSent('Resend could not be reached', 'Away', { cause })
    })
    .finally(() => clearTimeout(timer))
  if (error) {
    const seconds = Number(headers?.['retry-after'])
    // What it says may quote the address, so only what kind it is goes on.
    throw new NotSent(`Resend did not take it: ${error.name}`, whyNotResend(error), seconds > 0 ? { forMs: seconds * 1000 } : {})
  }
  return { provider: 'resend', providerId: data?.id ?? null }
}

/** For whoever works on this: the whole of it, and the link in it, which is most often what they are waiting for. */
const intoMailbox = async (site: Site, { id, from, to, subject, html, text }: Message): Promise<Sent> => {
  await (await db()).insert(mockMessages).values({ tenant: site.tenant, id: randomUUID(), from: written(from), to, subject, html, text })
  const link = /https?:\/\/\S+/.exec(text ?? '')?.[0]
  if (isLocalSite(site)) console.info(`[delivery] mock email to ${to}: ${subject}${link ? `\n     ${link}` : ''}`)
  return { provider: 'mock', providerId: id }
}

/** The last twenty that went into it. */
export const mockMailbox = async (site: Site) =>
  (await db()).select().from(mockMessages).where(eq(mockMessages.tenant, site.tenant)).orderBy(desc(mockMessages.createdAt)).limit(20)

/** Send one email. Throws `NotSent`, or `EmailNotConfigured`. */
export const sendEmail = async (site: Site, message: Message): Promise<Sent> => {
  const { email } = getConfig()
  switch (providerAt(site)) {
    case 'smtp':
      return bySmtp(email.smtpUrl!, message)
    case 'ses':
      return bySes(email.ses!, message)
    case 'resend':
      return byResend(email.resendApiKey!, message)
    case 'mock':
      return intoMailbox(site, message)
    case undefined:
      throw new EmailNotConfigured()
  }
}
