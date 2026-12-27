import { createHmac, timingSafeEqual, verify } from 'node:crypto'
import { atMost, TooLargeError } from '@fairgarden/policy/delivery'
import { failure } from './api.ts'
import { getConfig } from './config.ts'
import { cameOf, type Outcome } from './deliveries.ts'
import { takeFromBucket, takeFromResend } from './incoming.ts'
import { logError } from './log.ts'

/**
 * What an email's provider says became of it: that it arrived, that there is
 * no such inbox, or that whoever got it called it junk. Until one says so an
 * email is only known to be on its way: a mail server says no more than that it
 * came back, by email. And that something came in, which is then fetched: see
 * `incoming.ts`.
 *
 * Neither is a FairGarden service, so each proves itself its own way: Resend
 * signs with a secret the two share, and Amazon with a certificate of its own.
 */

const MOST_BYTES = 512 * 1024
const FIVE_MINUTES_MS = 5 * 60_000
/** Longer ago than this, an email nobody here knows is another program's on the same account. */
const JUST_NOW_MS = 60_000

const heard = () => new Response(null, { status: 204 })

/** What was said, written down. Said of an email this service does not know, it may be about to: it is asked to say it again. */
const take = async (provider: string, id: string, outcome: Outcome, saidAt: number): Promise<Response> => {
  if (await cameOf(provider, id, outcome)) return heard()
  return Date.now() - saidAt < JUST_NOW_MS ? failure(503, 'ServiceUnavailable', 'That is not known here yet. Say it again.') : heard()
}

const textOf = async (request: Request): Promise<string | undefined> => {
  try {
    return await atMost(request, MOST_BYTES).text()
  } catch (error) {
    if (error instanceof TooLargeError) return undefined
    throw error
  }
}

/*
 * Resend, whose webhooks are signed as Svix signs them.
 */

const RESEND: Record<string, Outcome> = { 'email.delivered': 'delivered', 'email.bounced': 'bounced', 'email.failed': 'bounced', 'email.suppressed': 'bounced', 'email.complained': 'complained' }

export const signedByResend = (secret: string, headers: Pick<Headers, 'get'>, body: string, now = Date.now()): boolean => {
  const [id, timestamp, signatures] = ['id', 'timestamp', 'signature'].map((name) => headers.get(`svix-${name}`) ?? headers.get(`webhook-${name}`))
  if (!id || !timestamp || !signatures || Math.abs(now - Number(timestamp) * 1000) > FIVE_MINUTES_MS || Number.isNaN(Number(timestamp))) return false
  const expected = createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64')).update(`${id}.${timestamp}.${body}`).digest()
  return signatures.split(' ').some((each) => {
    const [version, value] = each.split(',')
    const given = Buffer.from(value ?? '', 'base64')
    return version === 'v1' && given.length === expected.length && timingSafeEqual(given, expected)
  })
}

export const fromResend = async (request: Request): Promise<Response> => {
  const secret = getConfig().email.resendWebhookSecret
  if (!secret) return failure(404, 'NotFound', 'Set FG_DELIVERY_RESEND_WEBHOOK_SECRET to hear from Resend.')
  const body = await textOf(request)
  if (body === undefined || !signedByResend(secret, request.headers, body)) return failure(401, 'Unauthorized', 'This is for Resend.')
  const { type, data } = JSON.parse(body) as { type?: string; data?: { email_id?: string; to?: string[]; received_for?: string[] } }
  if (type === 'email.received' && data?.email_id) {
    try {
      await takeFromResend(data.email_id, data.received_for?.length ? data.received_for : data.to)
      return heard()
    } catch (error) {
      logError('[delivery] what Resend has for this site could not be read', error)
      return failure(503, 'ServiceUnavailable', 'It could not be read. Say it again.')
    }
  }
  const outcome = type && Object.hasOwn(RESEND, type) ? RESEND[type] : undefined
  if (!outcome || !data?.email_id) return heard()
  return take('resend', data.email_id, outcome, Number(request.headers.get('svix-timestamp') ?? request.headers.get('webhook-timestamp')) * 1000)
}

/*
 * Amazon SES, which says it on an SNS topic.
 */

interface SnsMessage {
  Type?: string
  MessageId?: string
  TopicArn?: string
  Subject?: string
  Message?: string
  Timestamp?: string
  Token?: string
  SubscribeURL?: string
  SignatureVersion?: string
  Signature?: string
  SigningCertURL?: string
}

/** An address of SNS's own: anybody can write any other in a message. */
const isAmazons = (url: string | undefined): url is string => {
  if (!url || !URL.canParse(url)) return false
  const { protocol, hostname, port } = new URL(url)
  return protocol === 'https:' && port === '' && /^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/.test(hostname)
}

/** Where SNS has its certificates, and nothing that somebody has it answer. */
const isCertificate = (url: string | undefined): url is string => isAmazons(url) && /^\/SimpleNotificationService-[0-9a-f]+\.pem$/.test(new URL(url).pathname) && new URL(url).search === ''

const SIGNED: Record<string, (keyof SnsMessage)[]> = {
  Notification: ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type'],
  SubscriptionConfirmation: ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'],
}

const certificates = new Map<string, string>()
const certificateAt = async (url: string): Promise<string> => {
  const known = certificates.get(url)
  if (known) return known
  const response = await fetch(url, { signal: AbortSignal.timeout(5_000), redirect: 'error' })
  if (!response.ok) throw new Error(`SNS answered ${response.status} for its certificate`)
  const certificate = await response.text()
  if (certificates.size > 20) certificates.clear()
  certificates.set(url, certificate)
  return certificate
}

const signedByAmazon = async (message: SnsMessage, certificateOf: typeof certificateAt): Promise<boolean> => {
  const fields = SIGNED[message.Type ?? '']
  if (!fields || !message.Signature || !isCertificate(message.SigningCertURL) || !['1', '2'].includes(message.SignatureVersion ?? '')) return false
  const said = fields.flatMap((name) => (message[name] === undefined ? [] : [`${name}\n${message[name]}\n`])).join('')
  return verify(message.SignatureVersion === '2' ? 'RSA-SHA256' : 'RSA-SHA1', Buffer.from(said), await certificateOf(message.SigningCertURL), Buffer.from(message.Signature, 'base64'))
}

const SES: Record<string, Outcome> = { Delivery: 'delivered', Bounce: 'bounced', Reject: 'bounced', Complaint: 'complained' }

export const fromSes = async (request: Request, certificateOf = certificateAt): Promise<Response> => {
  const { email, inbound } = getConfig()
  const topics = [email.sesTopicArn, inbound.sesTopicArn].filter((topic) => topic !== undefined)
  if (topics.length === 0) return failure(404, 'NotFound', 'Set FG_DELIVERY_SES_TOPIC_ARN to hear from Amazon SES.')
  const no = () => failure(401, 'Unauthorized', 'This is for Amazon SNS.')
  const body = await textOf(request)
  try {
    const message = JSON.parse(body ?? '') as SnsMessage
    if (!topics.includes(message.TopicArn ?? '') || !(await signedByAmazon(message, certificateOf))) return no()
    if (message.Type === 'SubscriptionConfirmation') {
      if (!isAmazons(message.SubscribeURL)) return no()
      const answered = await fetch(message.SubscribeURL, { signal: AbortSignal.timeout(5_000), redirect: 'error' })
      if (!answered.ok) throw new Error(`SNS answered ${answered.status} to being subscribed to`)
      return heard()
    }
    const said = JSON.parse(message.Message ?? '{}') as {
      eventType?: string
      notificationType?: string
      mail?: { messageId?: string }
      receipt?: { recipients?: string[]; action?: { type?: string; bucketName?: string; objectKey?: string } }
    }
    const type = said.eventType ?? said.notificationType ?? ''
    if (type === 'Received') {
      const { recipients, action = {} } = said.receipt ?? {}
      // A rule for another bucket is another program's.
      if (action.type === 'S3' && action.objectKey && inbound.sesBucket && action.bucketName === inbound.sesBucket) await takeFromBucket(action.objectKey, recipients)
      return heard()
    }
    if (!Object.hasOwn(SES, type) || !said.mail?.messageId) return heard()
    return await take('ses', said.mail.messageId, SES[type], Date.parse(message.Timestamp ?? ''))
  } catch (error) {
    if (error instanceof SyntaxError) return no()
    logError('[delivery] what Amazon SES said could not be taken', error)
    return failure(500, 'InternalError', 'Something went wrong.')
  }
}
