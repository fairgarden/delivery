import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { and, asc, count, desc, eq, exists, inArray, isNotNull, isNull, lt, lte, ne, not, notExists, or, sql, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { DeliverySpec } from './api.ts'
import { blackedOut, censor, type Words } from './censor.ts'
import { getConfig, isPreview } from './config.ts'
import { canLookUp } from './contacts.ts'
import { db, TO_CHANGE, type Executor } from './db.ts'
import { fileKey, keep, letGoOf } from './files.ts'
import { fill, fillAddress } from './fill.ts'
import { neededUntil, provenUntil } from './proofs.ts'
import { attempts, deliveries, events, incoming, mailings, people, readMessages, replays, type Act, type InShort, type Method, type Phase, type Reason } from './schema.ts'
import { isMarkOf, markOf, seal, unseal } from './sealing.ts'
import { BY_POST_DAYS, dayAt, isEarly, mailBy, zoneOf } from './send-at.ts'
import type { Service } from './services.ts'
import type { Site } from './site.ts'

/**
 * What the organization's apps have for people, from the moment one asks until
 * it has reached them.
 *
 * An email is sent as it comes, or at the time its app gives: see `queue.ts`. A
 * letter waits until somebody has printed it and taken it to the post, or to the
 * door, and says so here.
 *
 * What is kept of each is what a reader may see: its secrets are blacked out
 * before it is written down, and the whole of it is sealed beside that only
 * until it is on its way. So one with secrets goes the way it was asked to or
 * not at all: a code meant for an inbox is never printed for whoever looks
 * after deliveries.
 *
 * Where somebody is, is not kept at all. It is looked up as an email goes, and as
 * an envelope is printed, by what the app signed: see `proofs.ts`.
 */

/** As it is kept: one of a mailing has what is its own, and not what it says. */
type Row = typeof deliveries.$inferSelect
export type Mailing = typeof mailings.$inferSelect
export interface Delivery extends Omit<Row, 'html'> {
  html: string
  mailing: Mailing | null
}
export type Attempt = typeof attempts.$inferSelect
export type Event = typeof events.$inferSelect

const PURPOSE = 'delivery'

export const isPaper = (method: Method): boolean => method !== 'Email'

/** A delivery with what it says: its own, or its mailing's with what is this person's in it. */
export const whole = (row: Row, mailing: Mailing | null): Delivery =>
  mailing ? { ...row, ...filled(mailing, row.values ?? {}), inShort: mailing.inShort && inShortFor(mailing.inShort, row.values ?? {}), files: mailing.files, mailing } : { ...row, html: row.html ?? '', mailing }

/** What goes to somebody: what it says, and where they can ask for no more. */
interface Said extends Words {
  unsubscribe: string | null
}

const filled = (mailing: Mailing, values: Readonly<Record<string, string>>): Said => ({ ...fill(mailing, values), unsubscribe: mailing.unsubscribe && fillAddress(mailing.unsubscribe, values) })

/** The same of what a digest says of it. */
export const inShortFor = ({ title, summary, html, url }: InShort, values: Readonly<Record<string, string>>): InShort => ({
  title: fill({ subject: title, html: '', text: null }, values).subject,
  ...(summary === undefined ? {} : { summary: fill({ subject: summary, html: '', text: null }, values).subject }),
  ...(html === undefined ? {} : { html: fill({ subject: '', html, text: null }, values).html }),
  url: fillAddress(url, values),
})

/** What is kept of it: called what the letter is, where its app calls it nothing else. */
export const inShortOf = ({ digest, subject }: { digest?: Omit<InShort, 'title'> & { title?: string }; subject: string }): InShort | null => (digest ? { ...digest, title: digest.title ?? subject } : null)

/** Whose files go with it: a mailing's are kept once. */
export const filesUnder = ({ id, mailingId }: Pick<Row, 'id' | 'mailingId'>): string => mailingId ?? id

const wholeOf = async (database: Executor, tenant: string, id: string, service?: string): Promise<Delivery | undefined> => {
  const [found] = await database
    .select({ delivery: deliveries, mailing: mailings })
    .from(deliveries)
    .leftJoin(mailings, and(eq(mailings.tenant, deliveries.tenant), eq(mailings.id, deliveries.mailingId)))
    .where(and(ofDelivery({ tenant, id }), ...(service ? [eq(deliveries.service, service)] : [])))
  return found && whole(found.delivery, found.mailing)
}

/** Something by that name was asked for before, and it was something else. */
export class NotTheSame extends Error {
  constructor() {
    super('Something else was sent with this idempotencyKey')
    this.name = 'NotTheSame'
  }
}

export const record = (database: Executor, { tenant, id }: Pick<Delivery, 'tenant' | 'id'>, act: Act, { by = null, method = null }: { by?: string | null; method?: Method | null } = {}) =>
  database.insert(events).values({ tenant, id: randomUUID(), deliveryId: id, act, by, method })

export const ofAttempt = ({ tenant, id }: Pick<Attempt, 'tenant' | 'id'>) => and(eq(attempts.tenant, tenant), eq(attempts.id, id))
export const ofDelivery = ({ tenant, id }: Pick<Delivery, 'tenant' | 'id'>) => and(eq(deliveries.tenant, tenant), eq(deliveries.id, id))

/** What this deployment was given itself. A preview may have the site's database, and what one of them was given is not the other's to send, or to have anybody see to. */
export const ofThisOne = () => eq(deliveries.preview, isPreview())

/** What there was to look somebody up with, let go. */
export const FORGOTTEN = { proof: null, proofExpiresAt: null } as const

/** Where an attempt has got to, and with it the delivery it is the latest of. Once it is out of the door nobody needs the whole of it any more; and once they have it, nobody needs to look them up. */
export const moveTo = async (
  database: Executor,
  attempt: Pick<Attempt, 'tenant' | 'id' | 'deliveryId' | 'method'>,
  { phase, reason = null, ...more }: { phase: Phase; reason?: Reason | null } & Partial<Omit<Attempt, 'tenant' | 'id' | 'deliveryId' | 'method' | 'phase' | 'reason'>>
) => {
  const [moved] = await database
    .update(deliveries)
    .set({ phase, reason, method: attempt.method, ...(phase === 'Waiting' || phase === 'Sending' ? {} : { sealed: null }), ...(phase === 'Delivered' ? FORGOTTEN : {}), updatedAt: sql`now()` })
    .where(ofDelivery({ tenant: attempt.tenant, id: attempt.deliveryId }))
    .returning({ category: deliveries.category })
  await database
    .update(attempts)
    .set({ ...more, phase, reason, ...(phase === 'Sending' ? {} : { nextTryAt: more.nextTryAt ?? null }), ...(phase === 'Waiting' || phase === 'Sending' ? {} : { email: null }), updatedAt: sql`now()` })
    .where(ofAttempt(attempt))
  if (moved?.category === 'Digest') await takeAlong(database, attempt.tenant, attempt.deliveryId, { phase, reason, sentOn: more.sentOn, receivedOn: more.receivedOn })
}

/** Those of them that nobody else is at, in the order that all of them are taken in: for whatever goes through many. The rest are there the next time. */
export const whereFree = (database: Executor, which: SQL | undefined): SQL =>
  sql`(${deliveries.tenant}, ${deliveries.id}) in ${database.select({ tenant: deliveries.tenant, id: deliveries.id }).from(deliveries).where(which).orderBy(asc(deliveries.id)).for(TO_CHANGE, { skipLocked: true })}`

/** Whatever is in a digest is as far along as that is. */
const takeAlong = async (database: Executor, tenant: string, digestId: string, { phase, reason, sentOn, receivedOn }: { phase: Phase; reason: Reason | null; sentOn?: string | null; receivedOn?: string | null }) => {
  const became = { phase: phase === 'Waiting' || phase === 'Sending' ? ('Held' as const) : phase, reason, updatedAt: sql`now()` }
  const within = () => database.select({ id: deliveries.id }).from(deliveries).where(and(eq(deliveries.tenant, tenant), eq(deliveries.digestId, digestId)))
  await within().orderBy(asc(deliveries.id)).for(TO_CHANGE)
  // Each keeps what its app signed for as long as the digest keeps one, as each app is asked about when that goes again: see `queue.ts`.
  await database
    .update(deliveries)
    .set({ ...became, ...(phase === 'Delivered' || phase === 'Cancelled' ? FORGOTTEN : {}) })
    .where(and(eq(deliveries.tenant, tenant), eq(deliveries.digestId, digestId)))
  await database
    .update(attempts)
    .set({ ...became, ...(sentOn ? { sentOn } : {}), ...(receivedOn === undefined ? {} : { receivedOn }) })
    .where(and(eq(attempts.tenant, tenant), inArray(attempts.deliveryId, within())))
}

/** What it says in full. Undefined once that is gone, or cannot be opened any more. */
export const inFull = async ({ tenant, censored, sealed, subject, html, text, unsubscribe, mailing, values }: Delivery): Promise<Said | undefined> => {
  if (!censored) return { subject, html, text, unsubscribe }
  if (!sealed) return undefined
  const opened = await unseal(getConfig().secrets, PURPOSE, tenant, sealed)
  if (opened === undefined) return undefined
  return mailing ? filled(mailing, { ...values, ...(JSON.parse(opened) as Record<string, string>) }) : { unsubscribe: null, ...(JSON.parse(opened) as Words) }
}

/** What of it only whoever gets it is to see, until it is on its way. */
export const sealUp = (tenant: string, what: Said | Readonly<Record<string, string>>): Promise<string> => seal(getConfig().secrets, PURPOSE, tenant, JSON.stringify(what))

/** The message something answers is not one this app was given, or says nothing of where an answer goes. */
export class NoSuchMessage extends Error {
  constructor() {
    super('There is no such message to answer')
    this.name = 'NoSuchMessage'
  }
}

/** An address something went to, as it is kept: to be told by, and not read. */
export const sentToMark = (tenant: string, email: string): string => markOf(getConfig().secrets, 'sent to', tenant, email.trim().toLowerCase())

/** Whether something went to this address. */
export const wentTo = (tenant: string, email: string, marks: readonly string[]): boolean => marks.some((mark) => isMarkOf(getConfig().secrets, 'sent to', tenant, email.trim().toLowerCase(), mark))

/** What says when it goes, for telling whether something is the same as before. Nothing where it goes at once, as everything did until there was a choice. */
export const leftToThem = ({ category, digest, readBy, sendAt, timeZone }: Pick<DeliverySpec, 'category' | 'digest' | 'readBy' | 'sendAt' | 'timeZone'>) => [
  ...(category === 'AtOnce' ? [] : [category, digest, readBy]),
  // The moment it is, however it is written.
  ...(sendAt === undefined ? [] : [{ sendAt: new Date(sendAt).toISOString(), timeZone }]),
]

/** When it is to go, as it is kept. */
export const timeOf = ({ sendAt, timeZone }: Pick<DeliverySpec, 'sendAt' | 'timeZone'>) => ({ sendAt: sendAt ? new Date(sendAt) : null, timeZone: timeZone ?? null })

/** And as its app has it. */
export const toldTime = ({ sendAt, timeZone }: Pick<Row, 'sendAt' | 'timeZone'>) => ({ ...(sendAt ? { sendAt: sendAt.toISOString() } : {}), ...(timeZone ? { timeZone } : {}) })

/**
 * What tells that something asked for again is the same as before: made with a
 * secret of this service's, as what is asked for may have a code of six digits in
 * it, and whoever read the database could try each. With every secret there is,
 * the one in use first, which is what is kept.
 */
export const marksOf = (asked: unknown): [string, ...string[]] => {
  const { current, retired, upcoming } = getConfig().secrets
  const text = JSON.stringify(asked)
  const by = (secret: string) => createHmac('sha256', secret).update(`${PURPOSE} asked for\n${text}`).digest('base64url')
  return [by(current), ...[...retired, ...upcoming].map(by)]
}

/** What an app asked for, kept to be sent; or what it asked for before, by the same name. Throws `NotCensored`, `NotTheSame`, `NotProven` and `NoSuchMessage`. */
export const accept = async (site: Site, service: Service, spec: DeliverySpec): Promise<{ delivery: Pick<Row, 'tenant' | 'id'>; isNew: boolean }> => {
  const { tenant } = site
  const { recipient, method, from, subject, html, text = null, files, secrets, unsubscribe = null, trackOpens, expiresAt, idempotencyKey = null, category, readBy, campaign = null, tags } = spec
  const words = { subject, html, text }
  const kept = censor(words, secrets)
  const id = randomBytes(10).toString('hex')
  // What proves that the app writes to them is new each time it asks, and is no part of what it asks for.
  const { proof = null, ...whom } = recipient
  const marks = marksOf([whom, method, from, subject, html, text, files, secrets, unsubscribe, trackOpens, campaign, tags, ...leftToThem(spec)])
  const sealed = secrets.length > 0 ? await sealUp(tenant, { ...words, unsubscribe }) : null

  const database = await db()
  const sameAgain = async () => {
    if (idempotencyKey === null) return undefined
    const [before] = await database.select().from(deliveries).where(and(eq(deliveries.tenant, tenant), eq(deliveries.service, service.name), eq(deliveries.idempotencyKey, idempotencyKey), ofThisOne()))
    if (before && !marks.includes(before.digest)) throw new NotTheSame()
    return before && { delivery: before, isNew: false }
  }
  const before = await sameAgain()
  if (before) return before

  const proofExpiresAt = recipient.account !== undefined && proof !== null ? await provenUntil(site, service, { account: recipient.account, proof }, 'spec.recipient.proof', neededUntil(spec)) : null

  let to = { email: recipient.email ?? null, name: recipient.name ?? null }
  if (recipient.message !== undefined) {
    const [answered] = await database.select().from(incoming).where(and(eq(incoming.tenant, tenant), eq(incoming.id, recipient.message), eq(incoming.service, service.name)))
    if (!answered?.fromAddress) throw new NoSuchMessage()
    to = { email: answered.fromAddress, name: answered.fromName }
  }

  // In the store first: what the database says is there always is.
  const keys = files.map((_, place) => fileKey(tenant, id, place))
  const contents = files.map(({ content }) => Buffer.from(content, 'base64'))
  await Promise.all(files.map(({ contentType }, place) => keep(keys[place], contents[place], contentType)))

  const made = await database.transaction(async (tx) => {
    const [delivery] = await tx
      .insert(deliveries)
      .values({
        tenant,
        id,
        service: service.name,
        idempotencyKey,
        digest: marks[0],
        account: recipient.account ?? null,
        proof: proofExpiresAt && proof,
        proofExpiresAt,
        recipientName: to.name,
        fromName: from.name ?? null,
        mailbox: from.mailbox ?? null,
        ...kept,
        files: files.map(({ name, contentType }, place) => ({ name, type: contentType, size: contents[place].length })),
        censored: secrets.length > 0,
        sealed,
        // Whose it is may be told by one of the secrets.
        unsubscribe: unsubscribe && blackedOut(unsubscribe, secrets),
        trackOpens,
        category,
        inShort: inShortOf(spec),
        campaign,
        tags,
        readBy: readBy ? new Date(readBy) : null,
        ...timeOf(spec),
        method,
        phase: 'Waiting',
        expiresAt: expiresAt ? new Date(expiresAt) : null,
        preview: isPreview(),
      })
      .onConflictDoNothing()
      .returning()
    if (!delivery) return undefined
    await tx.insert(attempts).values({ tenant, id: randomUUID(), deliveryId: id, method, phase: 'Waiting', email: to.email, nextTryAt: sql`now()` })
    await record(tx, delivery, 'received', { method })
    return { delivery, isNew: true }
  })
  if (made) return made
  // The same thing twice at once: the other was first.
  await letGoOf(keys)
  return (await sameAgain())!
}

/** Today, where nobody has said what day it is for them. */
export const today = () => new Date().toISOString().slice(0, 10)

const DAY_MS = 24 * 60 * 60 * 1000
let sweptAt = 0

/** Once a day, forget what was settled longer ago than it is kept, whichever site's it is, and every token that is of no more use. */
export const sweep = async (): Promise<void> => {
  if (Date.now() - sweptAt < DAY_MS) return
  sweptAt = Date.now()
  const database = await db()
  const keptSince = new Date(Date.now() - getConfig().retentionDays * DAY_MS)
  // A preview may have the site's database, and keeps things for as long as it is told itself, with its files somewhere else: so it lets go of nothing but its own.
  const settled = and(inArray(deliveries.phase, ['Sent', 'Delivered', 'Failed', 'Cancelled']), lt(deliveries.updatedAt, keptSince), ...(isPreview() ? [ofThisOne()] : []))
  // Some at a time, each once its files are gone; and of more than there is time for, the rest the next day. So is one that somebody is at, with its files: it may be about to go again.
  for (let round = 0; round < 40; round++) {
    const gone = await database.transaction(async (tx) => {
      const old = await tx.select({ tenant: deliveries.tenant, id: deliveries.id, files: deliveries.files }).from(deliveries).where(settled).orderBy(asc(deliveries.id)).limit(500).for('update', { skipLocked: true })
      await letGoOf(old.flatMap(({ tenant, id, files }) => files.map((_, place) => fileKey(tenant, id, place))))
      for (const tenant of new Set(old.map((each) => each.tenant))) {
        await tx.delete(deliveries).where(and(eq(deliveries.tenant, tenant), inArray(deliveries.id, old.flatMap((each) => (each.tenant === tenant ? [each.id] : [])))))
      }
      return old.length
    })
    if (gone < 500) break
  }
  await forgetProofs(database)
  const ofMailing = database.select({ id: deliveries.id }).from(deliveries).where(and(eq(deliveries.tenant, mailings.tenant), eq(deliveries.mailingId, mailings.id)))
  const done = await database
    .select({ tenant: mailings.tenant, id: mailings.id, files: mailings.files })
    .from(mailings)
    .where(and(lt(mailings.createdAt, keptSince), notExists(ofMailing), ...(isPreview() ? [eq(mailings.preview, true)] : [])))
    .limit(500)
  await letGoOf(done.flatMap(({ tenant, id, files }) => files.map((_, place) => fileKey(tenant, id, place))))
  for (const { tenant, id } of done) await database.delete(mailings).where(and(eq(mailings.tenant, tenant), eq(mailings.id, id)))
  // What came in is the site's, and none of it a preview's.
  if (!isPreview()) {
    const mail = await database
      .select({ tenant: incoming.tenant, id: incoming.id, source: incoming.source, objectKey: incoming.objectKey })
      .from(incoming)
      .where(lt(incoming.receivedAt, keptSince))
      .limit(500)
    // SES's bucket has a rule of its own for how long it keeps anything.
    await letGoOf(mail.flatMap(({ source, objectKey }) => (source === 'smtp' && objectKey ? [objectKey] : [])))
    for (const { tenant, id } of mail) await database.delete(incoming).where(and(eq(incoming.tenant, tenant), eq(incoming.id, id)))
    // Longer than `catchUp` looks back, or what is still in the bucket would come in again.
    await database.delete(readMessages).where(lt(readMessages.readAt, new Date(keptSince.getTime() - 30 * DAY_MS)))
  }
  await database.delete(replays).where(lt(replays.expiresAt, new Date()))
  // Never a member, whatever their row says: the release before leaves that on somebody it makes one.
  await database.delete(people).where(and(lt(people.forgetAt, new Date()), eq(people.member, false)))
}

/** How long after an email went it may still come back, where nothing says that it arrived: some mail servers never do. */
const MAY_COME_BACK_MS = 7 * DAY_MS

/** Let go of every proof that nobody will be looked up by any more: it has run out; nothing more is to go to them; or an email went, and has not come back. */
export const forgetProofs = async (database: Executor): Promise<void> => {
  const gone = and(isNull(deliveries.digestId), eq(deliveries.phase, 'Sent'), eq(deliveries.method, 'Email'), lt(deliveries.updatedAt, new Date(Date.now() - MAY_COME_BACK_MS)))
  // What is in a digest, once that has none: it may be a letter, which can come back for longer.
  const digest = alias(deliveries, 'digest')
  const goneTogether = and(
    isNotNull(deliveries.digestId),
    notExists(database.select({ id: digest.id }).from(digest).where(and(eq(digest.tenant, deliveries.tenant), eq(digest.id, deliveries.digestId), isNotNull(digest.proof))))
  )
  // One after the other: the second goes by what the first has let go of.
  for (const over of [or(lte(deliveries.proofExpiresAt, sql`now()`), inArray(deliveries.phase, ['Delivered', 'Cancelled']), gone), goneTogether]) {
    await database.update(deliveries).set(FORGOTTEN).where(whereFree(database, and(isNotNull(deliveries.proof), over)))
  }
}

/** Why an email reaches somebody by no address they have, where a letter may. Not where it was `Refused`: that is mostly for what it says, or who it is from, so it is of everybody in a mailing, and somebody is to see to that. */
const FOR_A_LETTER: readonly Reason[] = ['NoAddress', 'NotReached', 'Bounced']

/** Whether something would go in a letter where an email doesn't reach them: see `letterInstead`. */
export const isForALetter = (delivery: Pick<Delivery, 'category' | 'censored' | 'phase' | 'method' | 'account' | 'digestId' | 'sendAt' | 'proof' | 'proofExpiresAt' | 'expiresAt'>): boolean => delivery.category === 'Required' && canGoAgain({ ...delivery, phase: 'Failed' }) && !isOver(delivery)

/**
 * What everybody is to have goes in a letter to whoever an email can't reach,
 * by itself: it is on *To do* at once, for whoever looks after deliveries to
 * print and mail. Not with a secret in it, nor once it has gone on paper
 * before; and somebody's digest is no letter of its own.
 */
export const letterInstead = async (tx: Executor, { tenant, id }: Pick<Delivery, 'tenant' | 'id'>, { method, reason }: { method: Method; reason?: Reason | null }): Promise<void> => {
  if (method !== 'Email' || !reason || !FOR_A_LETTER.includes(reason)) return
  const [delivery] = await tx.select().from(deliveries).where(ofDelivery({ tenant, id }))
  if (!delivery || !isForALetter(delivery)) return
  const [before] = await tx.select({ id: attempts.id }).from(attempts).where(and(eq(attempts.tenant, tenant), eq(attempts.deliveryId, id), ne(attempts.method, 'Email'))).limit(1)
  if (before) return
  await tx.insert(attempts).values({ tenant, id: randomUUID(), deliveryId: id, method: 'Mail', phase: 'Waiting', nextTryAt: sql`now()` })
  await tx.update(deliveries).set({ phase: 'Waiting', reason: null, method: 'Mail', updatedAt: sql`now()` }).where(ofDelivery(delivery))
  await record(tx, delivery, 'another_way', { method: 'Mail' })
}

/*
 * What a provider says became of an email.
 */

export type Outcome = 'delivered' | 'bounced' | 'complained'

/** Whether there was such an email. It is found by its provider's own name for it, whichever site's it is: the account with them is the deployment's. */
export const cameOf = (provider: string, providerId: string, outcome: Outcome): Promise<boolean> => cameOfOne(and(eq(attempts.provider, provider), eq(attempts.providerId, providerId)), outcome)

/** A mail server wrote back that it could not deliver one: the only way one says so. */
export const wasSentBack = (tenant: string, deliveryId: string): Promise<boolean> =>
  cameOfOne(and(eq(attempts.tenant, tenant), eq(attempts.deliveryId, deliveryId), eq(attempts.provider, 'smtp')), 'bounced')

/** The same of an attempt known by its own ID. */
export const cameOfAttempt = (tenant: string, id: string, outcome: Outcome): Promise<boolean> => cameOfOne(ofAttempt({ tenant, id }), outcome)

const cameOfOne = async (which: SQL | undefined, outcome: Outcome): Promise<boolean> =>
  (await db()).transaction(async (tx) => {
    const [found] = await tx.select({ tenant: attempts.tenant, id: attempts.id, deliveryId: attempts.deliveryId }).from(attempts).where(which).orderBy(desc(attempts.createdAt)).limit(1)
    if (!found) return false
    const delivery = { tenant: found.tenant, id: found.deliveryId }
    await tx.select({ id: deliveries.id }).from(deliveries).where(ofDelivery(delivery)).for(TO_CHANGE)
    const [attempt] = await tx.select().from(attempts).where(ofAttempt(found)).for(TO_CHANGE)
    const [latest] = await tx.select({ id: attempts.id }).from(attempts).where(and(eq(attempts.tenant, attempt.tenant), eq(attempts.deliveryId, attempt.deliveryId))).orderBy(desc(attempts.createdAt)).limit(1)
    // One that has been sent another way since is as far along as that is.
    if (latest?.id !== attempt.id || attempt.phase === 'Cancelled') return true
    if (outcome === 'complained') {
      // They have it, and did not want it.
      if (attempt.reason !== 'Complained') await moveTo(tx, attempt, { phase: 'Delivered', reason: 'Complained', receivedOn: attempt.receivedOn ?? today() })
      return true
    }
    // Said again, or late.
    if (attempt.phase === 'Failed' || (attempt.phase === 'Delivered' && (outcome === 'delivered' || attempt.reason === 'Complained'))) return true
    if (outcome === 'delivered') await moveTo(tx, attempt, { phase: 'Delivered', receivedOn: today() })
    // One mail server took it, and another has sent it back since: whoever looks after deliveries is to know.
    else await moveTo(tx, attempt, { phase: 'Failed', reason: 'Bounced', receivedOn: null })
    await record(tx, delivery, outcome === 'delivered' ? 'delivered' : 'failed', { method: attempt.method })
    if (outcome === 'bounced') await letterInstead(tx, delivery, { method: attempt.method, reason: 'Bounced' })
    return true
  })

/*
 * What whoever looks after deliveries does with one.
 */

export interface Whole {
  delivery: Delivery
  /** The latest first. */
  attempts: Attempt[]
  events: Event[]
}

export const findDelivery = async (tenant: string, id: string, service?: string): Promise<Whole | undefined> => {
  const database = await db()
  let delivery = await wholeOf(database, tenant, id, service)
  if (delivery && delivery.phase === 'Waiting' && (isOver(delivery) || (delivery.account !== null && !canLookUp(delivery)))) {
    await letGoOfOver({ tenant, id })
    delivery = await wholeOf(database, tenant, id, service)
  }
  if (!delivery) return undefined
  const [tried, done] = await Promise.all([
    database.select().from(attempts).where(and(eq(attempts.tenant, tenant), eq(attempts.deliveryId, id))).orderBy(desc(attempts.createdAt)),
    database.select().from(events).where(and(eq(events.tenant, tenant), eq(events.deliveryId, id))).orderBy(asc(events.doneAt)),
  ])
  return { delivery, attempts: tried, events: done }
}

/** It is not where whoever pressed the button thought it was: somebody else was there first. */
export class MovedOn extends Error {
  constructor() {
    super('It is not waiting for that any more')
    this.name = 'MovedOn'
  }
}

/** Do something with the latest attempt at a delivery, if it is still where that can be done. */
export const during = <T>(tenant: string, id: string, phases: readonly Phase[], act: (tx: Executor, delivery: Row, attempt: Attempt) => Promise<T>): Promise<T> =>
  db().then((database) =>
    database.transaction(async (tx) => {
      const [delivery] = await tx.select().from(deliveries).where(ofDelivery({ tenant, id })).for(TO_CHANGE)
      if (!delivery || !phases.includes(delivery.phase)) throw new MovedOn()
      const [attempt] = await tx.select().from(attempts).where(and(eq(attempts.tenant, tenant), eq(attempts.deliveryId, id))).orderBy(desc(attempts.createdAt)).limit(1).for(TO_CHANGE)
      // It is going out this very moment.
      if (attempt.phase === 'Sending') throw new MovedOn()
      return act(tx, delivery, attempt)
    })
  )

/** Whether a letter can still be said to have gone: it waits, or could go no more, or was taken back, before anybody wrote down that it went. What is written down is what happened, on whichever day that was. Not one that its app was never to send: nobody has looked up where that would go. */
export const mayHaveGone = ({ phase, reason, method }: Pick<Delivery, 'phase' | 'reason' | 'method'>, { abroad }: Pick<Attempt, 'abroad'>): boolean =>
  isPaper(method) && (phase === 'Waiting' || (phase === 'Failed' && (reason === 'Expired' || (reason === 'NotAllowed' && abroad !== null))) || (phase === 'Cancelled' && reason === 'TakenBack'))

/** Taken to the post. */
export const mailed = (tenant: string, id: string, by: string, { on, tracking }: { on: string; tracking: string | null }) =>
  during(tenant, id, ['Waiting', 'Failed', 'Cancelled'], async (tx, delivery, attempt) => {
    if (!mayHaveGone(delivery, attempt) || attempt.method === 'InPerson') throw new MovedOn()
    await moveTo(tx, attempt, { phase: 'Sent', sentOn: on, tracking, carriedBy: by })
    await record(tx, delivery, 'sent', { by, method: attempt.method })
  })

/** Put in their hands, or signed for. */
export const received = (tenant: string, id: string, by: string, { on, who, carriedBy }: { on: string; who: string | null; carriedBy?: string | null }) =>
  during(tenant, id, ['Waiting', 'Sent', 'Failed', 'Cancelled'], async (tx, delivery, attempt) => {
    // A letter is on its way first; and an email is its provider's to say.
    if (attempt.method === 'Email' || (delivery.phase !== 'Sent' && !(attempt.method === 'InPerson' && mayHaveGone(delivery, attempt)))) throw new MovedOn()
    await moveTo(tx, attempt, { phase: 'Delivered', receivedOn: on, receivedBy: who, ...(attempt.method === 'InPerson' ? { sentOn: on, carriedBy: carriedBy ?? by } : {}) })
    await record(tx, delivery, 'delivered', { by, method: attempt.method })
  })

/** It came back, or nobody was there to give it to. */
export const cameBack = (tenant: string, id: string, by: string) =>
  during(tenant, id, ['Waiting', 'Sent'], async (tx, delivery, attempt) => {
    if (attempt.method === 'Email' || (delivery.phase === 'Waiting' && attempt.method !== 'InPerson')) throw new MovedOn()
    await moveTo(tx, attempt, { phase: 'Failed', reason: attempt.method === 'InPerson' ? 'NotFound' : 'Returned' })
    await record(tx, delivery, 'returned', { by, method: attempt.method })
  })

export const cancel = (tenant: string, id: string, by: string) =>
  during(tenant, id, ['Waiting', 'Failed', 'Held', 'Cancelled'], async (tx, delivery, attempt) => {
    // One that is left to them can be taken back, which says no more of what they chose than leaving it does.
    if (!['Waiting', 'Failed'].includes(delivery.phase) && !canTakeBack(delivery)) throw new MovedOn()
    await moveTo(tx, attempt, { phase: 'Cancelled', reason: delivery.phase === 'Failed' ? delivery.reason : null })
    await tx.update(deliveries).set(FORGOTTEN).where(ofDelivery(delivery))
    await record(tx, delivery, 'cancelled', { by, method: attempt.method })
  })

/** Whether how somebody likes to hear from the organization says when they get it, or whether: which of those is not for a list to say. */
export const isUpToThem = ({ phase, reason, digestId }: Pick<Delivery, 'phase' | 'reason' | 'digestId'>): boolean => digestId !== null || phase === 'Held' || reason === 'Unwanted'

/** Whether one of those can still be taken back: it is in nobody's digest yet. */
export const canTakeBack = (delivery: Pick<Delivery, 'phase' | 'reason' | 'digestId'>): boolean => delivery.digestId === null && isUpToThem(delivery)

/** Whether it is where it could go another way than it was asked to, or that way again: an email too, while it waits for its time. Not with secrets in it: they were for whoever has that inbox, or that letterbox, and nobody else. */
export const couldGoAgain = ({ censored, phase, method, account, digestId, sendAt }: Pick<Delivery, 'censored' | 'phase' | 'method' | 'account' | 'digestId' | 'sendAt'>): boolean =>
  !censored && account !== null && digestId === null && (phase === 'Failed' || (phase === 'Waiting' && (isPaper(method) || isEarly({ sendAt }))))

/** And whether it still can: there is something to look them up with, until the app's signature runs out. After that the app has to ask for it again. */
export const canGoAgain = (delivery: Pick<Delivery, 'censored' | 'phase' | 'method' | 'account' | 'digestId' | 'sendAt' | 'proof' | 'proofExpiresAt'>): boolean => couldGoAgain(delivery) && canLookUp(delivery)

/** Until when something is of use that somebody here has go again: for as long as it takes. But what still waits for its time is over when it was to be. */
export const overOnceMore = sql<Date | null>`case when ${deliveries.sendAt} > now() then ${deliveries.expiresAt} end`

/** Have it go again, that way or another. The queue sees to it. */
export const sendAgain = (tenant: string, id: string, by: string, method: Method) =>
  during(tenant, id, ['Waiting', 'Failed'], async (tx, delivery, attempt) => {
    if (!canGoAgain(delivery)) throw new MovedOn()
    const again = { tenant, id: randomUUID(), deliveryId: id, method }
    if (delivery.phase === 'Waiting') {
      if (attempt.method === method) throw new MovedOn()
      // The attempt alone: what is to go is not over, and is still to be looked up with what was signed.
      await tx.update(attempts).set({ phase: 'Cancelled', nextTryAt: null, email: null, updatedAt: sql`now()` }).where(ofAttempt(attempt))
    }
    await tx.insert(attempts).values({ ...again, phase: 'Waiting', nextTryAt: sql`now()` })
    await tx.update(deliveries).set({ phase: 'Waiting', reason: null, method, expiresAt: overOnceMore, updatedAt: sql`now()` }).where(ofDelivery(delivery))
    if (delivery.category === 'Digest') await takeAlong(tx, tenant, id, { phase: 'Waiting', reason: null })
    await record(tx, delivery, attempt.method === method ? 'tried_again' : 'another_way', { by, method })
  })

/** Whether there is a letter to print now, and it can still be. */
export const canPrint = ({ method, phase, censored, sealed, expiresAt }: Pick<Delivery, 'method' | 'phase' | 'censored' | 'sealed' | 'expiresAt'>): boolean =>
  isPaper(method) && phase === 'Waiting' && (!censored || sealed !== null) && !isOver({ expiresAt })

/** Whether something is of no more use. */
const isOver = ({ expiresAt }: Pick<Delivery, 'expiresAt'>): boolean => expiresAt !== null && expiresAt.getTime() <= Date.now()

/** Whether there is nothing left to look somebody up with, and something still has to. Not for what is brought to them; nor for a letter whose envelope was opened since it was to go that way, which may be in the mail. */
const isOutOfReach = (tx: Executor) => {
  const since = tx.select({ at: sql`max(${attempts.createdAt})` }).from(attempts).where(and(eq(attempts.tenant, deliveries.tenant), eq(attempts.deliveryId, deliveries.id)))
  const addressed = tx.select({ one: sql`1` }).from(events).where(and(eq(events.tenant, deliveries.tenant), eq(events.deliveryId, deliveries.id), eq(events.act, 'envelope'), sql`${events.doneAt} >= ${since}`))
  return and(isNotNull(deliveries.account), ne(deliveries.method, 'InPerson'), or(isNull(deliveries.proof), lte(deliveries.proofExpiresAt, sql`now()`)), notExists(addressed))
}

/**
 * Nothing waits that can't go any more: it is of no more use, or nobody can be
 * looked up for it. A letter waits for a person, and an email may for a provider
 * that takes none, so the queue does not come to either. Here each has failed for
 * it, on every site, on one, or that one alone.
 */
export const letGoOfOver = async ({ tenant, id }: { tenant?: string; id?: string } = {}): Promise<void> => {
  const database = await db()
  const over = await database
    .select({ tenant: deliveries.tenant, id: deliveries.id })
    .from(deliveries)
    .where(and(...(tenant === undefined ? [] : [eq(deliveries.tenant, tenant)]), ...(id === undefined ? [] : [eq(deliveries.id, id)]), eq(deliveries.phase, 'Waiting'), or(lte(deliveries.expiresAt, sql`now()`), isOutOfReach(database))))
    .limit(500)
  for (const one of over) {
    try {
      await during(one.tenant, one.id, ['Waiting'], async (tx, delivery, attempt) => {
        const [reach] = isOver(delivery) ? [] : await tx.select({ id: deliveries.id }).from(deliveries).where(and(ofDelivery(delivery), isOutOfReach(tx)))
        // Somebody has just had it go again, for as long as it takes.
        if (!isOver(delivery) && !reach) return
        await moveTo(tx, attempt, { phase: 'Failed', reason: reach ? 'NotAllowed' : 'Expired' })
        await record(tx, delivery, 'failed', { method: attempt.method })
      })
    } catch (error) {
      // Somebody has just mailed it, or it is going out.
      if (!(error instanceof MovedOn)) throw error
    }
  }
}

/** The whole of a letter, to be printed: what is blacked out everywhere else as well, as it has to reach whoever it is for. Undefined where there is none to print. */
export const letterOf = async (tenant: string, id: string, by: string): Promise<{ subject: string; html: string } | undefined> => {
  const database = await db()
  const delivery = await wholeOf(database, tenant, id)
  if (!delivery || !canPrint(delivery)) return undefined
  const words = await inFull(delivery)
  if (words) await record(database, delivery, 'printed', { by, method: delivery.method })
  return words
}

/** As many letters as are printed at once: more is more than a printer has paper for. */
export const MOST_AT_ONCE = 200

/** The letters there are to mail, whole, in the order they are to be; or those of one mailing, and what is to be handed over of it too. As many as are printed at once, each as `letterOf` has it. */
export const lettersOf = async (tenant: string, by: string, { mailing }: { mailing?: string } = {}): Promise<{ html: string }[]> => {
  const database = await db()
  const ids = (await lettersToTake(tenant, mailing === undefined ? { how: 'mailed' } : { mailing })).map(({ id }) => id)
  if (ids.length === 0) return []
  const found = await database
    .select({ delivery: deliveries, mailing: mailings })
    .from(deliveries)
    .leftJoin(mailings, and(eq(mailings.tenant, deliveries.tenant), eq(mailings.id, deliveries.mailingId)))
    .where(and(eq(deliveries.tenant, tenant), inArray(deliveries.id, ids)))
  const all = await Promise.all(
    found
      .map((one) => whole(one.delivery, one.mailing))
      .filter(canPrint)
      .sort((one, other) => ids.indexOf(one.id) - ids.indexOf(other.id))
      .map(async (delivery) => ({ delivery, words: await inFull(delivery) }))
  )
  const letters = all.flatMap(({ delivery, words }) => (words ? [{ delivery, html: words.html }] : []))
  if (letters.length > 0) await database.insert(events).values(letters.map(({ delivery }) => ({ tenant, id: randomUUID(), deliveryId: delivery.id, act: 'printed' as const, by, method: delivery.method })))
  return letters.map(({ html }) => ({ html }))
}

/** Somebody opened what it says. Said once an hour for each: a page is read by reloading it, too. */
export const wasRead = async (tenant: string, id: string, by: string): Promise<void> => {
  const database = await db()
  const [lately] = await database
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.tenant, tenant), eq(events.deliveryId, id), eq(events.act, 'read'), eq(events.by, by), sql`${events.doneAt} > now() - interval '1 hour'`))
    .limit(1)
  if (!lately) await record(database, { tenant, id }, 'read', { by })
}

/*
 * Lists.
 */

/** Everything but what it says: a list has no use for that, and it is somebody's letter. */
export const LISTED = {
  id: deliveries.id,
  service: deliveries.service,
  recipientName: deliveries.recipientName,
  subject: deliveries.subject,
  method: deliveries.method,
  phase: deliveries.phase,
  reason: deliveries.reason,
  digestId: deliveries.digestId,
  readBy: deliveries.readBy,
  sendAt: deliveries.sendAt,
  timeZone: deliveries.timeZone,
  createdAt: deliveries.createdAt,
}
export type Listed = Pick<Delivery, keyof typeof LISTED>

/** Not one of a mailing, which is in a list as the one thing it is: see `mailings.ts`. A letter to print is one all the same. Nor somebody's digest, which no app sent: those have a list to themselves. */
export const onItsOwn = and(isNull(deliveries.mailingId), ne(deliveries.category, 'Digest'))
const isDigest = eq(deliveries.category, 'Digest')

/** A letter to print and take somewhere. */
export interface ToTake extends Listed {
  mailingId: string | null
  /** Whether anything goes with it that is printed by itself. */
  hasFiles: boolean
}

/** The soonest first, by the day each is to be mailed; and of what has none, which is to go as soon as somebody can, by the day it came. */
const dueOn = (letter: Listed): string => mailBy(letter) ?? dayAt(letter.createdAt, zoneOf(letter))
const soonestFirst = (one: Listed, other: Listed): number => dueOn(one).localeCompare(dueOn(other)) || one.createdAt.getTime() - other.createdAt.getTime() || (one.recipientName ?? '').localeCompare(other.recipientName ?? '')

/** Which letters: those that are mailed, or handed over; or a mailing's, of either. */
export interface Which {
  how?: 'mailed' | 'handed-over'
  mailing?: string
}

const lettersOfThose = (tenant: string, { how, mailing }: Which) =>
  and(
    eq(deliveries.tenant, tenant),
    ofThisOne(),
    how === undefined ? ne(deliveries.method, 'Email') : how === 'mailed' ? inArray(deliveries.method, ['Mail', 'CertifiedMail']) : eq(deliveries.method, 'InPerson'),
    ...(mailing === undefined ? [] : [eq(deliveries.mailingId, mailing)])
  )

/** A letter whose address has not been looked up yet has nothing to be done with it. */
const isAddressed = (database: Executor) => exists(database.select({ one: sql`1` }).from(attempts).where(and(eq(attempts.tenant, deliveries.tenant), eq(attempts.deliveryId, deliveries.id), eq(attempts.phase, 'Waiting'), isNull(attempts.nextTryAt))))

const toTake = (database: Executor, tenant: string, which: Which) => and(lettersOfThose(tenant, which), eq(deliveries.phase, 'Waiting'), isAddressed(database))

/** How many letters there are to print, and take to the post or to the door. */
export const countToTake = async (tenant: string, which: Which = {}): Promise<number> => {
  const database = await db()
  return database.$count(deliveries, toTake(database, tenant, which))
}

/** How many more there will be, once it is known where each goes. */
export const countBeingAddressed = async (tenant: string, which: Which = {}): Promise<number> => {
  const database = await db()
  return database.$count(deliveries, and(lettersOfThose(tenant, which), inArray(deliveries.phase, ['Waiting', 'Sending']), not(isAddressed(database))))
}

/** Those letters, as many as are printed at once: the same ones each time, until some of them are mailed. */
export const lettersToTake = async (tenant: string, which: Which = {}): Promise<ToTake[]> => {
  const database = await db()
  const found = await database
    .select({
      ...LISTED,
      mailingId: deliveries.mailingId,
      hasFiles: sql<boolean>`coalesce((select ${mailings.files} from ${mailings} where ${mailings.tenant} = ${deliveries.tenant} and ${mailings.id} = ${deliveries.mailingId}), ${deliveries.files}) <> '[]'::jsonb`,
    })
    .from(deliveries)
    .where(toTake(database, tenant, which))
    .orderBy(asc(sql`coalesce(least(${deliveries.sendAt}, ${deliveries.readBy} - ${BY_POST_DAYS} * interval '1 day'), ${deliveries.createdAt})`), asc(deliveries.createdAt), asc(deliveries.recipientName), asc(deliveries.id))
    .limit(MOST_AT_ONCE)
  return found.sort(soonestFirst)
}

/** What waits for a person: letters to print and take, and what did not arrive. An email being tried again waits for nobody. */
export const toDo = async (tenant: string): Promise<{ failed: Listed[]; toMail: ToTake[]; toHandOver: ToTake[] }> => {
  await letGoOfOver({ tenant })
  const [failed, toMail, toHandOver] = await Promise.all([
    // One with secrets in it was of use for some minutes, to somebody who has asked for another by now.
    (await db())
      .select(LISTED)
      .from(deliveries)
      .where(and(eq(deliveries.tenant, tenant), ofThisOne(), isNull(deliveries.mailingId), isNull(deliveries.digestId), eq(deliveries.phase, 'Failed'), or(eq(deliveries.censored, false), sql`${deliveries.method} <> 'Email'`)))
      .orderBy(asc(deliveries.createdAt))
      .limit(100),
    lettersToTake(tenant, { how: 'mailed' }),
    lettersToTake(tenant, { how: 'handed-over' }),
  ])
  return { failed, toMail, toHandOver }
}

/** Everything there is, the latest first, a page at a time. */
export const listed = async (tenant: string, { limit, offset }: { limit: number; offset: number }): Promise<Listed[]> =>
  (await db()).select(LISTED).from(deliveries).where(and(eq(deliveries.tenant, tenant), onItsOwn)).orderBy(desc(deliveries.createdAt), desc(deliveries.id)).limit(limit).offset(offset)

export const countSent = async (tenant: string): Promise<number> => {
  const [{ total }] = await (await db()).select({ total: count() }).from(deliveries).where(and(eq(deliveries.tenant, tenant), onItsOwn))
  return total
}

/** Everybody's digests, the latest first, a page at a time: see `digests.ts`. */
export const listedDigests = async (tenant: string, { limit, offset }: { limit: number; offset: number }): Promise<Listed[]> =>
  (await db()).select(LISTED).from(deliveries).where(and(eq(deliveries.tenant, tenant), isDigest)).orderBy(desc(deliveries.createdAt), desc(deliveries.id)).limit(limit).offset(offset)

export const countDigests = async (tenant: string): Promise<number> => (await db()).$count(deliveries, and(eq(deliveries.tenant, tenant), isDigest))

/** What is in one: whatever is not kept any more is in what it says all the same. */
export const listedIn = async (tenant: string, digestId: string): Promise<Listed[]> =>
  (await db()).select(LISTED).from(deliveries).where(and(eq(deliveries.tenant, tenant), eq(deliveries.digestId, digestId))).orderBy(asc(deliveries.createdAt), asc(deliveries.id))

/**
 * How far along something is, for the app that sent it. Of news it is told that
 * it is seen to, and nothing else, ever: whether somebody gets it now, with the
 * rest, or would rather not, is between them and the organization, and that it
 * waits for their address, or came back, or was cancelled in time, is so of those
 * who get it one of those ways alone. What every member is to have waits, until it
 * has gone.
 */
const toldPhase = ({ category, phase }: Pick<Row, 'category' | 'phase'>): Phase | 'Handled' => (category === 'CanWait' ? 'Handled' : phase === 'Held' ? 'Waiting' : phase)

/** Whether how it goes may be as whoever it is for would have it, and has not gone yet: its app is told how many have a letter, and not whose they are. */
const isSomebodysChoice = ({ category, mailingId, phase }: Pick<Row, 'category' | 'mailingId' | 'phase'>): boolean => (category === 'Required' || mailingId !== null) && !['Sent', 'Delivered', 'Failed'].includes(phase)

/** As the app that sent it has it: how far along it is, and never where it went. That a number follows it there is for whoever looks after deliveries: the post office tells anybody who has one the town. */
export const asObject = ({ delivery, attempts: tried }: { delivery: Row | Delivery; attempts: Attempt[] }, apiVersion: string) => {
  const [latest] = tried
  const opened = tried.find(({ openedAt }) => openedAt)?.openedAt
  const phase = toldPhase(delivery)
  const seenTo = phase === 'Handled'
  return {
    apiVersion,
    kind: 'Delivery',
    metadata: { name: delivery.id, creationTimestamp: delivery.createdAt.toISOString() },
    spec: {
      ...(delivery.account ? { recipient: { account: delivery.account } } : {}),
      ...(delivery.fromName || delivery.mailbox ? { from: { ...(delivery.fromName ? { name: delivery.fromName } : {}), ...(delivery.mailbox ? { mailbox: delivery.mailbox } : {}) } } : {}),
      subject: delivery.subject,
      ...(delivery.category === 'AtOnce' ? {} : { category: delivery.category }),
      ...(delivery.readBy ? { readBy: delivery.readBy.toISOString() } : {}),
      ...toldTime(delivery),
      ...(delivery.campaign ? { campaign: delivery.campaign } : {}),
      ...(delivery.tags.length > 0 ? { tags: delivery.tags } : {}),
      ...(delivery.expiresAt ? { expiresAt: delivery.expiresAt.toISOString() } : {}),
      ...(delivery.idempotencyKey ? { idempotencyKey: delivery.idempotencyKey } : {}),
    },
    status: {
      phase,
      // News is asked for as an email. That somebody had it on paper after all is theirs to say.
      ...(seenTo ? { method: 'Email' as const } : isSomebodysChoice(delivery) ? {} : { method: delivery.method }),
      ...(delivery.reason && !seenTo ? { reason: delivery.reason } : {}),
      ...(delivery.mailingId ? { mailing: delivery.mailingId } : {}),
      ...(latest?.sentOn && !seenTo ? { sentOn: latest.sentOn } : {}),
      ...(latest?.receivedOn && !seenTo ? { receivedOn: latest.receivedOn } : {}),
      ...(opened && !seenTo ? { openedAt: opened.toISOString() } : {}),
    },
  }
}
