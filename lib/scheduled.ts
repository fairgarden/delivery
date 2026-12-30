import { and, asc, count, eq, exists, ilike, inArray, isNotNull, isNull, not, or, sql, type SQL } from 'drizzle-orm'
import { isPreview } from './config.ts'
import { db, TO_CHANGE, type Executor } from './db.ts'
import { during, FORGOTTEN, LISTED, MovedOn, ofAttempt, ofDelivery, record, type Listed, type Mailing } from './deliveries.ts'
import { byName, inBatches, mailingAsObject, recordAll } from './mailings.ts'
import { goesHow, type Goes } from './preferences.ts'
import { neededUntil } from './proofs.ts'
import { attempts, deliveries, events, mailings, type Act, type Method } from './schema.ts'
import { isEarly } from './send-at.ts'

/**
 * What waits for its time, and what its app or somebody here does with it until
 * then: give it another, have it go now, or have it not go at all.
 *
 * Whoever gets it on paper has a letter that is printed and mailed meanwhile, so
 * some of it may be gone before its time. And it may be due this very moment. So
 * all of a mailing is held on to first, and only then is it asked what is still to
 * go: by the database's clock, which the queue goes by too. See `queue.ts`.
 */

/** It waits for nothing any more: it went at once, has gone, or was taken back. */
export class NotWaiting extends Error {
  constructor() {
    super('It does not wait for its time')
    this.name = 'NotWaiting'
  }
}

/** It cannot go at that time. */
export class NotThen extends Error {
  readonly field = 'spec.sendAt'
  constructor(message: string) {
    super(message)
    this.name = 'NotThen'
  }
}

/** News is between those who get it and the organization: how many have it already says who hears from it often. */
export class NotTold extends Error {
  readonly field = 'spec.category'
  constructor() {
    super('What can wait is not taken back by its app, which is not told who has it. Whoever looks after deliveries can stop it.')
    this.name = 'NotTold'
  }
}

interface Held {
  mailing: Pick<Mailing, 'category' | 'readBy' | 'sendAt'>
  /** Whether its time is still to come. */
  early: boolean
}

const partOf = (tenant: string, id: string) => and(eq(deliveries.tenant, tenant), eq(deliveries.mailingId, id))
const isOpen = and(isNull(deliveries.digestId), inArray(deliveries.phase, ['Waiting', 'Sending']))

/** A mailing with everybody's: from here on nobody takes any of it up. Undefined where there is none, or it is another app's, or was given to a preview and this is none. */
const holding = async (tx: Executor, tenant: string, id: string, service?: string): Promise<Held | undefined> => {
  const [mailing] = await tx
    .select({ category: mailings.category, readBy: mailings.readBy, sendAt: mailings.sendAt })
    .from(mailings)
    .where(and(eq(mailings.tenant, tenant), eq(mailings.id, id), eq(mailings.preview, isPreview()), ...(service === undefined ? [] : [eq(mailings.service, service)])))
    .for(TO_CHANGE)
  if (!mailing) return undefined
  await tx.select({ id: deliveries.id }).from(deliveries).where(partOf(tenant, id)).orderBy(asc(deliveries.id)).for(TO_CHANGE)
  await tx
    .select({ id: attempts.id })
    .from(attempts)
    .where(and(eq(attempts.tenant, tenant), inArray(attempts.deliveryId, tx.select({ id: deliveries.id }).from(deliveries).where(partOf(tenant, id)))))
    .orderBy(asc(attempts.deliveryId), asc(attempts.id))
    .for(TO_CHANGE)
  const { rows } = await tx.execute<{ early: boolean | null }>(sql`select send_at > clock_timestamp() as early from ${mailings} where ${mailings.tenant} = ${tenant} and ${mailings.id} = ${id}`)
  return { mailing, early: rows[0].early === true }
}

/** Have what still waits be seen to again from the start, for when it is to go now. Whoever is at one of them this moment finds that it is not theirs any more. */
const againFromTheStart = {
  phase: 'Waiting' as const,
  tries: sql`${attempts.tries} + case when ${attempts.phase} = 'Sending' then 1 else 0 end`,
  nextTryAt: sql`now()`,
  updatedAt: sql`now()`,
}

const emailsOf = (tx: Executor, tenant: string, id: string) =>
  tx
    .update(attempts)
    .set(againFromTheStart)
    .where(
      and(
        eq(attempts.tenant, tenant),
        eq(attempts.method, 'Email'),
        inArray(attempts.phase, ['Waiting', 'Sending']),
        inArray(attempts.deliveryId, tx.select({ id: deliveries.id }).from(deliveries).where(and(partOf(tenant, id), isOpen)))
      )
    )
    .returning({ id: attempts.deliveryId })

/** Said of each, with how that one goes. */
const recordEach = async (tx: Executor, tenant: string, some: readonly { id: string; method: Method }[], act: Act, by: string | null) => {
  for (const method of new Set(some.map((one) => one.method))) await recordAll(tx, tenant, some.flatMap((one) => (one.method === method ? [one.id] : [])), act, by, method)
}

/** Another time for what still waits, as its app asks. Letters stay as they are: the same words, only later or sooner. False where the app has none by that name. Throws `NotWaiting` and `NotThen`. */
export const changeTime = async (tenant: string, id: string, service: string, sendAt: string): Promise<boolean> =>
  (await db()).transaction(async (tx) => {
    const held = await holding(tx, tenant, id, service)
    if (!held) return false
    const [open] = await tx
      .select({
        count: count(),
        expiresAt: sql<string | null>`min(${deliveries.expiresAt})`,
        // Of those who are still to be looked up as it goes. One there is nothing left for is as good as over.
        provenUntil: sql<string | null>`min(coalesce(${deliveries.proofExpiresAt}, now())) filter (where ${deliveries.method} = 'Email')`,
      })
      .from(deliveries)
      .where(and(partOf(tenant, id), isOpen))
    if (!held.early || open.count === 0) throw new NotWaiting()
    const [readBy, expiresAt] = [held.mailing.readBy?.toISOString(), open.expiresAt ? new Date(open.expiresAt).toISOString() : undefined]
    for (const [name, by] of Object.entries({ readBy, expiresAt })) if (by && Date.parse(sendAt) >= Date.parse(by)) throw new NotThen(`It has to be before ${name}.`)
    const until = neededUntil({ category: 'AtOnce', readBy, expiresAt, sendAt })
    if (open.provenUntil && new Date(open.provenUntil).getTime() < until)
      throw new NotThen(`What you signed for each of them would have to be good until ${new Date(until).toISOString()}, and is so until ${new Date(open.provenUntil).toISOString()}. For a later time, take it back and ask for it again.`)

    const at = new Date(sendAt)
    await tx.update(mailings).set({ sendAt: at }).where(and(eq(mailings.tenant, tenant), eq(mailings.id, id)))
    await tx.update(deliveries).set({ sendAt: at }).where(partOf(tenant, id))
    await emailsOf(tx, tenant, id)
    await recordEach(tx, tenant, await tx.select({ id: deliveries.id, method: deliveries.method }).from(deliveries).where(and(partOf(tenant, id), isOpen)), 'another_time', null)
    return true
  })

/** What becomes of a mailing's emails, were its time now. */
export const wereItNow = async (tenant: string, id: string): Promise<Goes> => goesHow(await db(), tenant, id)

/** Have a mailing go now, and not at its time: to whoever is still to have an email, by itself or with their digest. Letters are still to be mailed, and as soon as those go. Undefined, with nothing changed, where no email waits for that time any more. */
export const sendAtOnce = async (tenant: string, id: string, by: string): Promise<Goes | undefined> =>
  (await db()).transaction(async (tx) => {
    const held = await holding(tx, tenant, id)
    if (!held?.early) return undefined
    const goes = await goesHow(tx, tenant, id)
    if (goes.byItself + goes.onPaper + goes.inDigest === 0) return undefined
    await tx.update(mailings).set({ sendAt: sql`now()` }).where(and(eq(mailings.tenant, tenant), eq(mailings.id, id)))
    await tx.update(deliveries).set({ sendAt: sql`now()` }).where(partOf(tenant, id))
    const emails = await emailsOf(tx, tenant, id)
    await recordAll(tx, tenant, emails.map((one) => one.id), 'at_once', by, 'Email')
    return goes
  })

/** The same of one that is on its own. Throws `MovedOn`. */
export const sendOneAtOnce = (tenant: string, id: string, by: string): Promise<void> =>
  during(tenant, id, ['Waiting'], async (tx, delivery, attempt) => {
    if (!isEarly(delivery) || delivery.mailingId !== null || attempt.method !== 'Email') throw new MovedOn()
    await tx.update(deliveries).set({ sendAt: sql`now()`, updatedAt: sql`now()` }).where(ofDelivery(delivery))
    await tx.update(attempts).set(againFromTheStart).where(ofAttempt(attempt))
    await record(tx, delivery, 'at_once', { by, method: attempt.method })
  })

/**
 * Whatever of a mailing has not gone does not go: an email that waits, a letter
 * nobody has mailed, and what could not go anyhow, which nobody has to see to any
 * more. Not one that is going out this very moment, nor what is in somebody's
 * digest, which goes as it was written. Returns how many that is: none, a second
 * time. Undefined where there is no such mailing.
 */
const takeBackOf = async (tx: Executor, tenant: string, id: string, held: Held, by: string | null): Promise<number> => {
  const goesNow = held.early ? sql`false` : sql`(${attempts.method} = 'Email' and ${attempts.phase} = 'Sending')`
  const latest = sql`not exists (select 1 from ${attempts} later where later.tenant = ${attempts.tenant} and later.delivery_id = ${attempts.deliveryId} and later.created_at > ${attempts.createdAt})`
  const never = and(partOf(tenant, id), isNull(deliveries.digestId), or(inArray(deliveries.phase, ['Waiting', 'Sending', 'Held']), and(eq(deliveries.phase, 'Failed'), not(wasSent(tx)))))
  const taken = await tx
    .update(attempts)
    .set({ phase: 'Cancelled', reason: 'TakenBack', nextTryAt: null, email: null, updatedAt: sql`now()` })
    .where(and(eq(attempts.tenant, tenant), inArray(attempts.deliveryId, tx.select({ id: deliveries.id }).from(deliveries).where(never)), latest, sql`not ${goesNow}`))
    .returning({ id: attempts.deliveryId, method: attempts.method })
  await inBatches(taken, (some) =>
    tx
      .update(deliveries)
      .set({ phase: 'Cancelled', reason: 'TakenBack', sealed: null, heldUntil: null, ...FORGOTTEN, updatedAt: sql`now()` })
      .where(and(eq(deliveries.tenant, tenant), inArray(deliveries.id, some.map((one) => one.id))))
  )
  await recordEach(tx, tenant, taken, 'taken_back', by)
  return taken.length
}

/** What has not gone, taken back by its app: how the mailing stands now, with how many that was in all, and how many had gone. Undefined where the app has none by that name. Throws `NotTold`. */
export const takeBack = async (tenant: string, id: string, service: string) => {
  const isThere = await (await db()).transaction(async (tx) => {
    const held = await holding(tx, tenant, id, service)
    if (!held) return false
    if (held.mailing.category === 'CanWait') throw new NotTold()
    await takeBackOf(tx, tenant, id, held, null)
    return true
  })
  if (!isThere) return undefined
  const database = await db()
  const [mailing, [is]] = await Promise.all([mailingAsObject(tenant, id, service), database.select(gone(database)).from(deliveries).where(partOf(tenant, id))])
  return mailing && { ...mailing, status: { ...mailing.status, ...is } }
}

/** Whether one was ever sent, whatever came of that: an email, or a letter that somebody mailed. */
const wasSent = (tx: Executor) => exists(tx.select({ one: sql`1` }).from(attempts).where(and(eq(attempts.tenant, deliveries.tenant), eq(attempts.deliveryId, deliveries.id), isNotNull(attempts.sentOn))))

/** By how it stands, so that asking twice is answered the same: what is in a digest, or is going out, has gone too. */
const gone = (tx: Executor) => {
  const isBack = sql`(${deliveries.reason} is not distinct from 'TakenBack')`
  return {
    takenBack: sql<number>`(count(*) filter (where ${isBack}))::int`,
    gone: sql<number>`(count(*) filter (where not ${isBack} and (${inArray(deliveries.phase, ['Waiting', 'Sending', 'Held', 'Sent', 'Delivered'])} or ${wasSent(tx)})))::int`,
  }
}

/** The same by somebody here, while it waits for its time: once that has come, `stop` keeps the rest of it from going. How many that is. */
export const stopEarly = async (tenant: string, id: string, by: string): Promise<number> =>
  (await db()).transaction(async (tx) => {
    const held = await holding(tx, tenant, id)
    return held?.early ? takeBackOf(tx, tenant, id, held, by) : 0
  })

/*
 * Lists.
 */

/** Who of a mailing still waits for an email, by name: for somebody here to have theirs on paper. */
export const waitingForEmail = async (tenant: string, id: string, { search, limit }: { search?: string; limit: number }): Promise<{ items: Listed[]; count: number }> => {
  const database = await db()
  const which = and(partOf(tenant, id), eq(deliveries.phase, 'Waiting'), eq(deliveries.method, 'Email'), ...(search ? [ilike(deliveries.recipientName, `%${search.replace(/[\\%_]/g, '\\$&')}%`)] : []))
  const [items, total] = await Promise.all([database.select(LISTED).from(deliveries).where(which).orderBy(asc(sql`lower(${deliveries.recipientName})`), asc(deliveries.id)).limit(limit), database.$count(deliveries, which)])
  return { items, count: total }
}

const did = (tx: Executor, act: SQL) => exists(tx.select({ one: sql`1` }).from(events).where(and(eq(events.tenant, deliveries.tenant), eq(events.deliveryId, deliveries.id), act)))

/** Letters that somebody printed and nobody mailed, and that were taken back since: they may lie on a desk still. Until somebody says that they are put away. */
const printedInVain = (tx: Executor, tenant: string) =>
  and(eq(deliveries.tenant, tenant), eq(deliveries.preview, isPreview()), eq(deliveries.phase, 'Cancelled'), eq(deliveries.reason, 'TakenBack'), did(tx, eq(events.act, 'printed')), not(did(tx, eq(events.act, 'cancelled'))))

export interface InVain {
  /** The mailing they are of. */
  id: string
  service: string
  subject: string
  count: number
}

export const lettersInVain = async (tenant: string): Promise<InVain[]> => {
  const database = await db()
  const found = await database
    .select({ id: mailings.id, service: mailings.service, subject: mailings.subject, count: count() })
    .from(deliveries)
    .innerJoin(mailings, and(eq(mailings.tenant, deliveries.tenant), eq(mailings.id, deliveries.mailingId)))
    .where(printedInVain(database, tenant))
    .groupBy(mailings.tenant, mailings.id)
    .orderBy(asc(mailings.createdAt))
  return found.map((one) => ({ ...one, subject: byName({ subject: one.subject, html: '', text: '' }).subject }))
}

/** How many of a mailing's those are. */
export const countInVain = async (tenant: string, id: string): Promise<number> => {
  const database = await db()
  return database.$count(deliveries, and(printedInVain(database, tenant), eq(deliveries.mailingId, id)))
}

/** They are put away. How many they were. */
export const putAway = async (tenant: string, by: string): Promise<number> =>
  (await db()).transaction(async (tx) => {
    const all = await tx.select({ id: deliveries.id, method: deliveries.method }).from(deliveries).where(printedInVain(tx, tenant)).orderBy(asc(deliveries.id)).for(TO_CHANGE)
    await recordEach(tx, tenant, all, 'cancelled', by)
    return all.length
  })
