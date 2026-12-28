import { randomBytes } from 'node:crypto'
import { and, count, desc, eq, getTableColumns, inArray, isNull, or, sql, type SQL } from 'drizzle-orm'
import PostalMime, { type Address, type Email, type Header } from 'postal-mime'
import { meantFor, ownAddress, type Meant } from './addresses.ts'
import { getConfig } from './config.ts'
import { db } from './db.ts'
import { wasSentBack, wentTo } from './deliveries.ts'
import { keep, keptAt, messageKey } from './files.ts'
import { logError } from './log.ts'
import { attempts, deliveries, incoming, readMessages, type AttachedFile, type Category, type Source } from './schema.ts'
import { mailBucket } from './storage.ts'

/**
 * Email that comes in for the organization: people answer what they are sent.
 * It comes one of three ways, and each has the whole of a message, as it went
 * over the wire, which is read here the same for all of them:
 *
 * - Amazon SES puts it in a bucket, and says so on an SNS topic.
 * - Resend says so with a webhook, and is asked for it.
 * - A mail server hands it over: see `smtp.ts`.
 *
 * Being told is only what makes it quick. The bucket and Resend have it
 * whether or not this service was there to hear, and a mail server tries
 * again, so that while this is down mail is late and never lost: see `catchUp`.
 *
 * What it says is kept as it was written, and shown where nothing in it can
 * run. What came with it stays where the message is, and is fetched when
 * somebody opens it. An app it is for is given it: see `handoff.ts`.
 */

export type Incoming = typeof incoming.$inferSelect

/** What a mail server on the way found out about it. */
export interface Checks {
  junk: boolean
  forged: boolean
  infected: boolean
}

export interface Arrived {
  source: Source
  /** What it is called there. */
  sourceId: string
  /** Whom it came to, by the envelope. Left out where that is not known any more: then it is read from the message. */
  recipients?: readonly string[]
  raw: Uint8Array
  /** Where it is kept, when that is in SES's bucket. */
  objectKey?: string
}

/** The longest words that are kept to be shown. All of a longer one is in the original. */
const MOST_WORDS = 1_000_000

const headerOf = (headers: readonly Header[], name: string): string => headers.find(({ key }) => key === name)?.value ?? ''

/**
 * What the last mail server that looked at it wrote in it, which is at the top:
 * anybody can have written what is under that. Amazon SES writes the same, so
 * this is how it is known of what is read from the bucket later, too.
 */
export const checksIn = (headers: readonly Header[]): Checks => {
  const results = headerOf(headers, 'authentication-results')
  const says = (name: string, pattern: RegExp) => pattern.test(headerOf(headers, name).trim())
  return {
    junk: says('x-ses-spam-verdict', /^fail$/i) || says('x-spam-flag', /^yes\b/i) || says('x-spam-status', /^yes\b/i),
    forged: /\bdmarc=fail\b/i.test(results) || (/\bspf=(?:fail|softfail)\b/i.test(results) && !/\bdkim=pass\b/i.test(results)),
    infected: says('x-ses-virus-verdict', /^fail$/i) || says('x-virus-status', /^(?:yes|infected)\b/i),
  }
}

/** Whom it was handed over for, as the mail server that took it wrote at the top; or whoever it says it is to. */
const recipientsIn = ({ headers, to = [], cc = [], deliveredTo }: Email): string[] => {
  const handed = /\bfor\s+<?([^\s<>;]+@[^\s<>;]+)>?/i.exec(headerOf(headers, 'received'))?.[1]
  return handed ? [handed] : [...(deliveredTo ? [deliveredTo] : []), ...mailboxesIn([...to, ...cc]).map(({ address }) => address)]
}

const mailboxesIn = (addresses: readonly Address[] = []): { name: string; address: string }[] =>
  addresses.flatMap((each) => (each.group ? mailboxesIn(each.group) : each.address ? [{ name: each.name, address: each.address }] : []))

const sizeOf = (content: ArrayBuffer | Uint8Array | string): number => (typeof content === 'string' ? Buffer.byteLength(content) : content.byteLength)

/** One that cannot be read at all is still somebody's, and can be opened as it arrived. */
const UNREADABLE: Email = { headers: [], headerLines: [], attachments: [] }
const read = (raw: Uint8Array): Promise<Email> => PostalMime.parse(raw, { attachmentEncoding: 'arraybuffer', maxNestingDepth: 50 }).catch(() => UNREADABLE)

const wordsOf = (words: string | undefined): string | null => (words && words.trim() !== '' && words.length <= MOST_WORDS ? words : null)

/** A mail server saying that it could not deliver something, and has given up. */
const saysItFailed = ({ headers, attachments }: Email): boolean =>
  /^multipart\/report\b/i.test(headerOf(headers, 'content-type')) &&
  attachments.some(({ mimeType, content }) => mimeType === 'message/delivery-status' && /^action:\s*failed\b/im.test(typeof content === 'string' ? content : new TextDecoder().decode(content)))

/** Written by a program: that somebody is away, say. */
const isAutomatic = ({ headers }: Email): boolean =>
  /^auto-/i.test(headerOf(headers, 'auto-submitted')) || /^(?:bulk|junk|auto_reply)$/i.test(headerOf(headers, 'precedence').trim()) || headerOf(headers, 'x-autoreply') !== '' || /^multipart\/report\b/i.test(headerOf(headers, 'content-type'))

/** Which of these have been read before. */
const isRead = async (source: Source, ids: readonly string[]): Promise<Set<string>> => {
  if (ids.length === 0) return new Set()
  const found = await (await db()).select({ id: readMessages.sourceId }).from(readMessages).where(and(eq(readMessages.source, source), inArray(readMessages.sourceId, [...ids])))
  return new Set(found.map(({ id }) => id))
}

/** What a message says it answers, as mail programs do: the latest first. */
const answeredIn = ({ inReplyTo = '', references = '' }: Email): string[] => [...new Set([...`${references} ${inReplyTo}`.matchAll(/<([^\s<>]{1,300})>/g)].map(([, id]) => id).reverse())].slice(0, 20)

/**
 * The app that writes to people under one of these names, where one alone does.
 * With one address for everything, that is what says whom a new message is for:
 * somebody wrote to the "Membership Committee" they have in their contacts.
 */
const appNamed = async (tenant: string, names: readonly string[]): Promise<string | null> => {
  const said = [...new Set(names.map((name) => name.trim().toLowerCase()).filter(Boolean))]
  if (said.length === 0) return null
  const found = await (await db())
    .selectDistinct({ service: deliveries.service })
    .from(deliveries)
    .where(and(eq(deliveries.tenant, tenant), inArray(sql`lower(${deliveries.fromName})`, said)))
    .limit(2)
  return found.length === 1 ? found[0].service : null
}

/** Take a message in, once for each site it is for. Returns how many it was for: none, where it is nobody's here, or was read before. */
export const takeIn = async ({ source, sourceId, recipients, raw, objectKey }: Arrived): Promise<number> => {
  const database = await db()
  if ((await isRead(source, [sourceId])).size > 0) return 0
  const email = await read(raw)
  // Whom it was handed over for says whose it is. An inbox may have passed it on, and then only what is written in it says the rest.
  const handed = (recipients ?? recipientsIn(email)).flatMap((recipient) => meantFor(recipient) ?? [])
  const addressed = mailboxesIn([...(email.to ?? []), ...(email.cc ?? [])]).flatMap(({ name, address }) => {
    const own = ownAddress(address)
    return own ? [{ ...own, name }] : []
  })
  const tenants = new Set((handed.length > 0 ? handed : addressed).map(({ tenant }) => tenant))

  const checks = checksIn(email.headers)
  const [from] = mailboxesIn(email.from ? [email.from] : [])
  const failed = saysItFailed(email)
  const files: AttachedFile[] = email.attachments.map(({ filename, mimeType, content }) => ({ name: filename, type: mimeType, size: sizeOf(content) }))

  const rows: (typeof incoming.$inferInsert)[] = []
  for (const tenant of tenants) {
    const meant: Meant[] = [...handed, ...addressed].filter((each) => each.tenant === tenant)
    const said = <K extends 'deliveryId' | 'app' | 'mailbox'>(key: K) => meant.find((each) => each[key] !== null)?.[key] ?? null
    const named = said('deliveryId')
    // That something bounced is no letter to anybody: it is what became of a delivery.
    if (failed && named && (await wasSentBack(tenant, named))) continue
    const answered = (named ? await answeredBy(tenant, eq(deliveries.id, named)) : undefined) ?? (await answeredByMessage(tenant, answeredIn(email)))
    const id = randomBytes(10).toString('hex')
    // A mail server lets go of what it handed over. Nothing of one with a virus is kept, or shown.
    const own = source === 'smtp' && !checks.infected ? messageKey(tenant, id) : undefined
    if (own) await keep(own, raw, 'message/rfc822')
    const automatic = isAutomatic(email)
    // Nobody chose to say that they are away, and it comes from whoever had an app's news at once, not from whoever has it in a digest. So an app has it only where it is known to answer something else.
    const tellsTooMuch = automatic && (!answered || answered.category === 'CanWait')
    // Junk is for nobody but whoever looks through it.
    const service = checks.junk || checks.infected || tellsTooMuch ? null : (answered?.service ?? said('app') ?? (await appNamed(tenant, addressed.flatMap((each) => (each.tenant === tenant ? each.name : [])))))
    rows.push({
      tenant,
      id,
      source,
      sourceId,
      objectKey: own ?? objectKey ?? null,
      deliveryId: answered?.id ?? null,
      account: !checks.forged && from && answered && wentTo(tenant, from.address, answered.sentTo) ? answered.account : null,
      fromName: from?.name || null,
      fromAddress: from?.address ?? null,
      mailbox: said('mailbox') ?? answered?.mailbox ?? null,
      toAddresses: mailboxesIn([...(email.to ?? []), ...(email.cc ?? [])]).map(({ address }) => address),
      subject: email.subject?.trim() || null,
      html: checks.infected ? null : wordsOf(email.html),
      text: checks.infected ? null : wordsOf(email.text),
      files: checks.infected ? [] : files,
      ...checks,
      automatic,
      service,
      handoff: service ? 'Waiting' : null,
      nextTryAt: service ? new Date() : null,
    })
  }
  return database.transaction(async (tx) => {
    // Being told of it and looking for it can come at once: the first has it.
    const [first] = await tx.insert(readMessages).values({ source, sourceId }).onConflictDoNothing().returning()
    if (!first) return 0
    if (rows.length > 0) await tx.insert(incoming).values(rows)
    return rows.length
  })
}

interface Answered {
  id: string
  category: Category
  service: string
  account: string | null
  mailbox: string | null
  /** What each address it went to can be told by. */
  sentTo: string[]
}

/** What something from here was, for an answer to it: from which app, for whom, and where it went. */
const answeredBy = async (tenant: string, which: SQL): Promise<Answered | undefined> => {
  const found = await (await db())
    .select({ id: deliveries.id, category: deliveries.category, service: deliveries.service, account: deliveries.account, mailbox: deliveries.mailbox, sentTo: attempts.sentTo })
    .from(deliveries)
    .innerJoin(attempts, and(eq(attempts.tenant, deliveries.tenant), eq(attempts.deliveryId, deliveries.id)))
    .where(and(eq(deliveries.tenant, tenant), which))
  const [first] = found
  return first && { ...first, sentTo: found.flatMap(({ id, sentTo }) => (id === first.id && sentTo ? [sentTo] : [])) }
}

/**
 * The same, by what the email was called on its way: for an answer that went to
 * whoever it was from. A mail server's own name for one is the whole of that;
 * Amazon SES's is what comes before the `@`.
 */
const answeredByMessage = async (tenant: string, ids: readonly string[]): Promise<Answered | undefined> => {
  if (ids.length === 0) return undefined
  const [found] = await (await db())
    .select({ id: attempts.deliveryId })
    .from(attempts)
    .where(and(eq(attempts.tenant, tenant), inArray(attempts.providerId, ids.flatMap((id) => [`<${id}>`, id.split('@')[0]]))))
    .orderBy(desc(attempts.createdAt))
    .limit(1)
  return found && answeredBy(tenant, eq(deliveries.id, found.id))
}

/*
 * Where the whole of a message is.
 */

/** Longer than SES, Resend and most mail servers take. */
export const MOST_BYTES = 40 * 1024 * 1024
const PATIENCE_MS = 20_000

/** From the bucket Amazon SES put it in. */
const fromBucket = async (key: string): Promise<Uint8Array> => {
  const bucket = await mailBucket()
  if (!bucket) throw new Error('FG_DELIVERY_SES_INBOUND_BUCKET says which bucket it is in')
  return new Uint8Array(await (await bucket.download(key)).arrayBuffer())
}

const resend = async () => {
  const key = getConfig().email.resendApiKey
  if (!key) throw new Error('RESEND_API_KEY says whose mail it is')
  const { Resend } = await import('resend')
  return new Resend(key).emails.receiving
}

const fromResendsOwn = async (id: string): Promise<Uint8Array> => {
  const { data, error } = await (await resend()).get(id)
  if (!data) throw new Error(`Resend did not give a message: ${error?.name}`)
  if (!data.raw) throw new Error('Resend has let go of the message')
  const response = await fetch(data.raw.download_url, { signal: AbortSignal.timeout(PATIENCE_MS) })
  if (!response.ok) throw new Error(`Resend answered ${response.status}`)
  return new Uint8Array(await response.arrayBuffer())
}

/** SES put something in the bucket, for these. */
export const takeFromBucket = async (key: string, recipients?: readonly string[]): Promise<number> => takeIn({ source: 'ses', sourceId: key, objectKey: key, recipients, raw: await fromBucket(key) })

/** Resend has something, for these. */
export const takeFromResend = async (id: string, recipients?: readonly string[]): Promise<number> => takeIn({ source: 'resend', sourceId: id, recipients, raw: await fromResendsOwn(id) })

/*
 * What came in while nobody was told: this service was down, or what tells it
 * gave up. Both keep what comes in, so that it is late here and not lost.
 */

const DAY_MS = 24 * 60 * 60 * 1000
/** Of what is missing, as many as are found at a time. */
const AT_ONCE = 50
/** Resend is asked after everything this new, and further back for as long as something there is missing: it takes so many questions a second, and each is one that sends no email. */
const LOOKS_BACK_MS = 7 * DAY_MS

/** `passed` are those that were found already, and could not be read: enough of them would hide all the others. */
const missingFromBucket = async (since: Date, passed: ReadonlySet<string>): Promise<string[]> => {
  const bucket = await mailBucket()
  if (!bucket) return []
  const missing: string[] = []
  let cursor: string | undefined
  do {
    const page = await bucket.list({ cursor, limit: 1000 })
    // Older than what is kept here: it came in, and was let go. And what SES writes to see that it can is no letter.
    const keys = page.items.flatMap(({ key, lastModified }) => (lastModified && lastModified < since.getTime() ? [] : key.endsWith('/') || key.endsWith('AMAZON_SES_SETUP_NOTIFICATION') ? [] : [key]))
    const known = await isRead('ses', keys)
    missing.push(...keys.filter((key) => !known.has(key) && !passed.has(key)))
    cursor = page.cursor
  } while (cursor && missing.length < AT_ONCE)
  return missing.slice(0, AT_ONCE)
}

const missingFromResend = async (since: Date, passed: ReadonlySet<string>): Promise<{ id: string; recipients: string[] }[]> => {
  // One that sends email and takes none in has nothing to look for, and its key may not be let look.
  if (getConfig().inbound.through !== 'resend') return []
  const receiving = await resend()
  const missing: { id: string; recipients: string[] }[] = []
  let after: string | undefined
  do {
    // The latest first.
    const { data, error } = await receiving.list({ limit: 100, ...(after === undefined ? {} : { after }) })
    if (!data) throw new Error(`Resend did not say what came in: ${error?.name}`)
    const recent = data.data.filter(({ created_at }) => new Date(created_at) >= since)
    const known = await isRead('resend', recent.map(({ id }) => id))
    const unknown = recent.filter(({ id }) => !known.has(id) && !passed.has(id))
    missing.push(...unknown.map(({ id, received_for, to }) => ({ id, recipients: received_for.length > 0 ? received_for : to })))
    const last = recent.at(-1)
    const isEnough = !data.has_more || recent.length < data.data.length || (unknown.length === 0 && last !== undefined && Date.now() - new Date(last.created_at).getTime() > LOOKS_BACK_MS)
    after = isEnough ? undefined : last?.id
  } while (after !== undefined && missing.length < AT_ONCE)
  return missing.slice(0, AT_ONCE)
}

/** Read whatever came in and never got here, for as long as there is. Returns how many that was. */
export const catchUp = async ({ worksFor = 2 * 60_000 } = {}): Promise<number> => {
  const until = Date.now() + worksFor
  const since = new Date(Date.now() - getConfig().retentionDays * DAY_MS)
  const passed = new Set<string>()
  let taken = 0
  for (;;) {
    const [keys, messages] = await Promise.all([missingFromBucket(since, passed), missingFromResend(since, passed)])
    const found = [...keys.map((key) => ({ id: key, take: () => takeFromBucket(key) })), ...messages.map(({ id, recipients }) => ({ id, take: () => takeFromResend(id, recipients) }))]
    for (const { id, take } of found) {
      if (Date.now() >= until) return taken
      try {
        taken += await take()
      } catch (error) {
        // The others are still to be read, and this one is looked for again the next time.
        passed.add(id)
        logError('[delivery] a message that came in could not be read', error)
      }
    }
    if (keys.length < AT_ONCE && messages.length < AT_ONCE) return taken
  }
}

/** The whole of a message, as it arrived. Undefined where there is none, or one that is not to be opened. */
export const originalOf = async (tenant: string, id: string): Promise<Uint8Array | undefined> => {
  const found = await findIncoming(tenant, id)
  if (!found || found.infected) return undefined
  if (found.source === 'resend') return fromResendsOwn(found.sourceId)
  return found.objectKey ? (found.source === 'ses' ? fromBucket(found.objectKey) : keptAt(found.objectKey)) : undefined
}

/** One of the things that came with it, by its place among them. */
export const fileOf = async (tenant: string, id: string, place: number): Promise<{ name: string | null; content: Uint8Array } | undefined> => {
  const raw = await originalOf(tenant, id)
  const file = raw && (await read(raw)).attachments[place]
  if (!file) return undefined
  return { name: file.filename, content: typeof file.content === 'string' ? new TextEncoder().encode(file.content) : new Uint8Array(file.content) }
}

/*
 * What there is, for whoever looks after it.
 */

const { html: _html, text: _text, ...LISTED } = getTableColumns(incoming)
export type ListedIncoming = Omit<Incoming, 'html' | 'text'>

/** Nobody has opened it yet, somebody wrote it, and no app has it: junk, and that somebody is away, wait for nobody. */
const unopened = (tenant: string) =>
  and(eq(incoming.tenant, tenant), isNull(incoming.openedAt), eq(incoming.junk, false), eq(incoming.automatic, false), or(isNull(incoming.handoff), inArray(incoming.handoff, ['NotTaken', 'Failed'])))

export const newMail = async (tenant: string): Promise<ListedIncoming[]> => (await db()).select(LISTED).from(incoming).where(unopened(tenant)).orderBy(desc(incoming.receivedAt)).limit(100)

export const countNewMail = async (tenant: string): Promise<number> => {
  const [{ total }] = await (await db()).select({ total: count() }).from(incoming).where(unopened(tenant))
  return total
}

/** Whether there is anywhere for mail to come in, or any did. */
export const takesMail = async (tenant: string): Promise<boolean> => {
  if (getConfig().inbound.through) return true
  return (await (await db()).select({ id: incoming.id }).from(incoming).where(eq(incoming.tenant, tenant)).limit(1)).length > 0
}

export const listedIncoming = async (tenant: string, { limit, offset }: { limit: number; offset: number }): Promise<ListedIncoming[]> =>
  (await db()).select(LISTED).from(incoming).where(eq(incoming.tenant, tenant)).orderBy(desc(incoming.receivedAt), desc(incoming.id)).limit(limit).offset(offset)

export const countIncoming = async (tenant: string): Promise<number> => {
  const [{ total }] = await (await db()).select({ total: count() }).from(incoming).where(eq(incoming.tenant, tenant))
  return total
}

/** Every answer to something sent. */
export const answersTo = async (tenant: string, deliveryId: string): Promise<ListedIncoming[]> =>
  (await db()).select(LISTED).from(incoming).where(and(eq(incoming.tenant, tenant), eq(incoming.deliveryId, deliveryId))).orderBy(desc(incoming.receivedAt)).limit(100)

export const findIncoming = async (tenant: string, id: string): Promise<Incoming | undefined> => {
  const [found] = await (await db()).select().from(incoming).where(and(eq(incoming.tenant, tenant), eq(incoming.id, id)))
  return found
}

/** Somebody opened it: the first who does is written down, and it is new to nobody any more. */
export const wasOpened = async (tenant: string, id: string, by: string): Promise<void> => {
  await (await db()).update(incoming).set({ openedAt: new Date(), openedBy: by }).where(and(eq(incoming.tenant, tenant), eq(incoming.id, id), isNull(incoming.openedAt)))
}
