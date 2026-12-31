import { randomBytes, randomUUID } from 'node:crypto'
import { and, asc, count, desc, eq, exists, gt, inArray, isNotNull, isNull, max, or, sql, type SQL } from 'drizzle-orm'
import { API_VERSION, PageUrl, Subject, UnsubscribeUrl, type MailingSpec } from './api.ts'
import { has, SHORTEST_SECRET } from './censor.ts'
import { isPreview } from './config.ts'
import { canLookUp } from './contacts.ts'
import { db, TO_CHANGE, type Executor } from './db.ts'
import { addressesIn, MOST_DIGEST_HTML, readDigestHtml } from './digest-html.ts'
import { asObject, inShortFor, inShortOf, leftToThem, LISTED, marksOf, NotTheSame, ofThisOne, overOnceMore, sealUp, timeOf, toldTime, type Listed, type Mailing } from './deliveries.ts'
import { fileKey, keep, letGoOf } from './files.ts'
import { fill, fillAddress, holesIn, withoutSecrets } from './fill.ts'
import { neededUntil, provenUntil } from './proofs.ts'
import { attempts, deliveries, events, mailings, type Act, type Method } from './schema.ts'
import type { Service } from './services.ts'
import type { Site } from './site.ts'

/**
 * One letter to many people: a mailing list, the members of one kind, everybody.
 *
 * The list is the app's. It says who, by their accounts, and what is each
 * person's own in it; and who wants no more is for it to know, the next time.
 * Here each of them has a delivery like any other, which goes out after
 * whatever is for one person, as fast as the provider takes them, and says for
 * itself what became of it. What they all say is kept once.
 */

/** Something somebody's copy would lack, or would give away. */
export class NotFilled extends Error {
  readonly field: string
  constructor(field: string, message: string) {
    super(message)
    this.name = 'NotFilled'
    this.field = field
  }
}

/** Each person's copy has all it has a place for, and reads as an email does. Told by where they are in the list, and never by what they were to be told. */
const checked = ({ recipients, subject, html, text, unsubscribe, secretValues, digest }: MailingSpec): void => {
  const holes = holesIn(subject, html, text, unsubscribe, digest?.title, digest?.summary, digest?.html, digest?.url)
  const nowhere = secretValues.find((name) => !holes.has(name))
  if (nowhere) throw new NotFilled('spec.secretValues', `{{${nowhere}}} is nowhere in it.`)
  // Only what is somebody's own is any different from one of them to the next.
  const links = digest?.html === undefined ? [] : addressesIn(readDigestHtml(digest.html).blocks).links.filter((link) => holesIn(link).size > 0)
  recipients.forEach(({ values }, place) => {
    const wrong = (message: string) => new NotFilled(`spec.recipients.${place}.values`, message)
    const lacking = [...holes].find((name) => !Object.hasOwn(values, name))
    if (lacking) throw wrong(`There is no ${lacking}, and {{${lacking}}} is in the letter.`)
    for (const name of secretValues) {
      if (values[name].trim().length < SHORTEST_SECRET) throw wrong(`${name}: a secret is ${SHORTEST_SECRET} characters or more.`)
      const other = Object.keys(values).find((each) => !secretValues.includes(each) && has(values[each], values[name]))
      if (other) throw wrong(`${other} has ${name} in it, which is secret, so it has to be in secretValues too.`)
    }
    const line = Subject.safeParse(fill({ subject, html: '', text: null }, values).subject)
    if (!line.success) throw wrong('With these the subject is empty, too long, or more than one line.')
    if (unsubscribe !== undefined && !UnsubscribeUrl.safeParse(fillAddress(unsubscribe, values)).success) throw wrong('With these spec.unsubscribe is not a whole https:// address.')
    if (!digest) return
    const { title, summary, html: own, url } = inShortFor(inShortOf({ digest, subject })!, values)
    if ([title, summary].some((line) => line !== undefined && (line.trim() === '' || line.length > 1000 || /[\r\n]/.test(line)))) throw wrong('With these what spec.digest says is empty, too long, or more than one line.')
    if (own !== undefined && own.length > 2 * MOST_DIGEST_HTML) throw wrong('With these spec.digest.html is too long.')
    if (!PageUrl.safeParse(url).success) throw wrong('With these spec.digest.url is not a whole https:// address.')
    if (links.some((link) => !PageUrl.safeParse(fillAddress(link, values)).success)) throw wrong('With these a link in spec.digest.html is not a whole https:// address.')
  })
}

/** Few enough at a time for one statement. */
export const inBatches = async <T>(all: readonly T[], act: (some: T[]) => Promise<unknown>): Promise<void> => {
  for (let from = 0; from < all.length; from += 500) await act(all.slice(from, from + 500))
}

export const recordAll = (tx: Executor, tenant: string, ids: readonly string[], act: Act, by: string | null, method: Method) =>
  inBatches(ids, (some) => tx.insert(events).values(some.map((id) => ({ tenant, id: randomUUID(), deliveryId: id, act, by, method }))))

/** What an app asked for, kept to be sent; or what it asked for before, by the same name. Throws `NotFilled`, `NotProven` and `NotTheSame`. */
export const acceptMailing = async (site: Site, service: Service, spec: MailingSpec): Promise<{ id: string; isNew: boolean }> => {
  const { tenant } = site
  const { recipients, from, subject, html, text, files, secretValues, unsubscribe = null, trackOpens, expiresAt, idempotencyKey = null, category, readBy, campaign = null, tags } = spec
  // What proves that the app writes to them is new each time it asks, and is no part of what it asks for.
  const marks = marksOf([recipients.map(({ proof: _proof, ...whom }) => whom), from, subject, html, text, files, secretValues, unsubscribe, trackOpens, expiresAt, campaign, tags, ...leftToThem(spec)])
  const [digest] = marks
  const database = await db()
  const sameAgain = async () => {
    if (idempotencyKey === null) return undefined
    const [before] = await database
      .select({ id: mailings.id, digest: mailings.digest })
      .from(mailings)
      .where(and(eq(mailings.tenant, tenant), eq(mailings.service, service.name), eq(mailings.idempotencyKey, idempotencyKey), eq(mailings.preview, isPreview())))
    if (before && !marks.includes(before.digest)) throw new NotTheSame()
    return before && { id: before.id, isNew: false }
  }
  const before = await sameAgain()
  if (before) return before
  checked(spec)
  const until = neededUntil(spec)
  const goodUntil = await Promise.all(recipients.map((one, place) => provenUntil(site, service, one, `spec.recipients.${place}.proof`, until)))

  const id = randomBytes(10).toString('hex')
  const keys = files.map((_, place) => fileKey(tenant, id, place))
  const contents = files.map(({ content }) => Buffer.from(content, 'base64'))
  await Promise.all(files.map(({ contentType }, place) => keep(keys[place], contents[place], contentType)))

  const each = await Promise.all(
    recipients.map(async ({ account, proof, values }, place) => {
      const { kept, secrets } = withoutSecrets(values, secretValues)
      return {
        tenant,
        id: randomBytes(10).toString('hex'),
        mailingId: id,
        service: service.name,
        digest,
        account,
        proof,
        proofExpiresAt: goodUntil[place],
        fromName: from.name ?? null,
        mailbox: from.mailbox ?? null,
        subject: fill({ subject, html: '', text: null }, kept).subject,
        values: kept,
        censored: secretValues.length > 0,
        sealed: secretValues.length > 0 ? await sealUp(tenant, secrets) : null,
        trackOpens,
        category,
        readBy: readBy ? new Date(readBy) : null,
        ...timeOf(spec),
        campaign,
        tags,
        method: 'Email' as const,
        phase: 'Waiting' as const,
        expiresAt: expiresAt ? new Date(expiresAt) : null,
        preview: isPreview(),
      }
    })
  )
  const isNew = await database.transaction(async (tx) => {
    const [made] = await tx
      .insert(mailings)
      .values({
        tenant,
        id,
        service: service.name,
        idempotencyKey,
        digest,
        fromName: from.name ?? null,
        mailbox: from.mailbox ?? null,
        subject,
        html,
        text,
        unsubscribe,
        category,
        inShort: inShortOf(spec),
        campaign,
        tags,
        readBy: readBy ? new Date(readBy) : null,
        ...timeOf(spec),
        files: files.map(({ name, contentType }, place) => ({ name, type: contentType, size: contents[place].length })),
        secretValues,
        preview: isPreview(),
      })
      .onConflictDoNothing()
      .returning({ id: mailings.id })
    if (!made) return false
    await inBatches(each, (some) => tx.insert(deliveries).values(some))
    await inBatches(each, (some) => tx.insert(attempts).values(some.map((one) => ({ tenant, id: randomUUID(), deliveryId: one.id, method: 'Email' as const, phase: 'Waiting' as const, bulk: true, nextTryAt: sql`now()` }))))
    await recordAll(tx, tenant, each.map((one) => one.id), 'received', null, 'Email')
    return true
  })
  if (isNew) return { id, isNew }
  // The same thing twice at once: the other was first.
  await letGoOf(keys)
  return (await sameAgain())!
}

/*
 * What became of it.
 */

/** How many people it is for, by how far along theirs is. */
export interface Counts {
  total: number
  waiting: number
  /** Up to how they like to hear from the organization, whatever that is: see `isUpToThem`. */
  upToThem: number
  /** How many of those can be taken back still. */
  canStop: number
  sent: number
  delivered: number
  failed: number
  /** Those that were taken back among them. */
  cancelled: number
  takenBack: number
  /** Letters: how many there are to print and mail; and, of what has a time to go at, how many of those are mailed. */
  toMail: number
  mailed: number
  opened: number
  /** Whether the app asked to know the last of those. */
  tracked: boolean
}

/** What to count, of whichever deliveries. */
const counting = (database: Executor) => {
  const upToThem = sql`(${deliveries.digestId} is not null or ${deliveries.phase} = 'Held' or ${deliveries.reason} is not distinct from 'Unwanted')`
  const inPhase = (...phases: string[]) => sql<number>`(count(*) filter (where ${inArray(deliveries.phase, phases as never[])} and not ${upToThem}))::int`
  const attempt = (which: SQL) => exists(database.select({ one: sql`1` }).from(attempts).where(and(eq(attempts.tenant, deliveries.tenant), eq(attempts.deliveryId, deliveries.id), which)))
  const opened = attempt(sql`${attempts.openedAt} is not null`)
  // One that came back since was mailed all the same.
  const mailed = attempt(sql`${attempts.method} <> 'Email' and ${attempts.sentOn} is not null`)
  return {
    total: count(),
    waiting: inPhase('Waiting', 'Sending'),
    upToThem: sql<number>`(count(*) filter (where ${upToThem}))::int`,
    canStop: sql<number>`(count(*) filter (where ${upToThem} and ${deliveries.digestId} is null))::int`,
    sent: inPhase('Sent'),
    delivered: inPhase('Delivered'),
    failed: inPhase('Failed'),
    cancelled: inPhase('Cancelled'),
    takenBack: sql<number>`(count(*) filter (where ${deliveries.reason} is not distinct from 'TakenBack'))::int`,
    toMail: sql<number>`(count(*) filter (where ${deliveries.method} <> 'Email' and ${inArray(deliveries.phase, ['Waiting', 'Sending'])}))::int`,
    mailed: sql<number>`(count(*) filter (where ${deliveries.sendAt} is not null and ${mailed}))::int`,
    opened: sql<number>`(count(*) filter (where ${deliveries.trackOpens} and ${opened}))::int`,
    tracked: sql<boolean>`coalesce(bool_or(${deliveries.trackOpens}), false)`,
  }
}

export const countsOf = async (tenant: string, ids: readonly string[]): Promise<Map<string, Counts>> => {
  if (ids.length === 0) return new Map()
  const database = await db()
  const rows = await database
    .select({ id: deliveries.mailingId, ...counting(database) })
    .from(deliveries)
    .where(and(eq(deliveries.tenant, tenant), inArray(deliveries.mailingId, [...ids])))
    .groupBy(deliveries.mailingId)
  return new Map(rows.map(({ id, ...counts }) => [id!, counts]))
}

/** The same of whatever is together some other way: see `together.ts`. */
export const countsWhere = async (tenant: string, which: SQL): Promise<Counts> => {
  const database = await db()
  const [counts] = await database.select(counting(database)).from(deliveries).where(and(eq(deliveries.tenant, tenant), which))
  return counts
}

export const NONE: Counts = { total: 0, waiting: 0, upToThem: 0, canStop: 0, sent: 0, delivered: 0, failed: 0, cancelled: 0, takenBack: 0, toMail: 0, mailed: 0, opened: 0, tracked: false }

/** Its subject with what is each person's own by its name, for a page about them all: “Your dues, [firstName]”. */
export const byName = <T extends Pick<Mailing, 'subject' | 'html' | 'text'>>(mailing: T): T => ({ ...mailing, ...fill(mailing, Object.fromEntries([...holesIn(mailing.subject, mailing.html, mailing.text)].map((name) => [name, `[${name}]`]))) })

export interface ListedMailing extends Counts {
  id: string
  service: string
  subject: string
  createdAt: Date
  sendAt: Date | null
  timeZone: string | null
}

const listing = async (tenant: string, found: readonly Pick<Mailing, keyof typeof LISTING>[]): Promise<ListedMailing[]> => {
  const counts = await countsOf(tenant, found.map(({ id }) => id))
  return found.map(({ subject, ...one }) => ({ ...one, subject: byName({ subject, html: '', text: '' }).subject, ...(counts.get(one.id) ?? NONE) }))
}
const LISTING = { id: mailings.id, service: mailings.service, subject: mailings.subject, createdAt: mailings.createdAt, sendAt: mailings.sendAt, timeZone: mailings.timeZone }

export const listedMailings = async (tenant: string, { limit, offset }: { limit: number; offset: number }): Promise<ListedMailing[]> =>
  listing(tenant, await (await db()).select(LISTING).from(mailings).where(eq(mailings.tenant, tenant)).orderBy(desc(mailings.createdAt), desc(mailings.id)).limit(limit).offset(offset))

/** Those that are in a campaign, or have a tag. */
export const mailingsWhere = async (tenant: string, which: SQL): Promise<ListedMailing[]> =>
  listing(tenant, await (await db()).select(LISTING).from(mailings).where(and(eq(mailings.tenant, tenant), which)).orderBy(desc(mailings.createdAt), desc(mailings.id)).limit(100))

export const countMailings = async (tenant: string): Promise<number> => {
  const [{ total }] = await (await db()).select({ total: count() }).from(mailings).where(eq(mailings.tenant, tenant))
  return total
}

/** It did not, and is to be seen to by itself. What was in somebody's digest is seen to with that. */
const didNotReach = and(eq(deliveries.phase, 'Failed'), isNull(deliveries.digestId))

/** Those that did not reach everybody, for whoever is to say what becomes of that. */
export const mailingsToDo = async (tenant: string): Promise<ListedMailing[]> => {
  const database = await db()
  const failed = database.selectDistinct({ id: deliveries.mailingId }).from(deliveries).where(and(eq(deliveries.tenant, tenant), ofThisOne(), didNotReach, sql`${deliveries.mailingId} is not null`))
  return listing(tenant, await database.select(LISTING).from(mailings).where(and(eq(mailings.tenant, tenant), inArray(mailings.id, failed))).orderBy(asc(mailings.createdAt)).limit(50))
}

const mailingAt = async (tenant: string, id: string, service?: string): Promise<Mailing | undefined> => {
  const [found] = await (await db())
    .select()
    .from(mailings)
    .where(and(eq(mailings.tenant, tenant), eq(mailings.id, id), ...(service ? [eq(mailings.service, service)] : [])))
  return found
}

/** One, as a page has it, with whom it did not reach. */
export const findMailing = async (tenant: string, id: string): Promise<{ mailing: Mailing; counts: Counts; failed: Listed[]; /** Whether any of those can still be looked up, for it to go again. */ canGoAgain: boolean; /** Whether it says something else to each of them. */ differs: boolean } | undefined> => {
  const mailing = await mailingAt(tenant, id)
  if (!mailing) return undefined
  const database = await db()
  const [counts, failed, [again]] = await Promise.all([
    countsOf(tenant, [id]),
    database
      .select(LISTED)
      .from(deliveries)
      .where(and(eq(deliveries.tenant, tenant), eq(deliveries.mailingId, id), didNotReach))
      .orderBy(asc(deliveries.recipientName), asc(deliveries.id))
      .limit(100),
    database
      .select({ id: deliveries.id })
      .from(deliveries)
      .where(and(eq(deliveries.tenant, tenant), eq(deliveries.mailingId, id), didNotReach, isNotNull(deliveries.proof), gt(deliveries.proofExpiresAt, new Date())))
      .limit(1),
  ])
  return { mailing: byName(mailing), counts: counts.get(id) ?? NONE, failed, canGoAgain: again !== undefined, differs: holesIn(mailing.subject, mailing.html).size > 0 }
}

/** Fewer than this, and how many did something says who. Of those the id service has a name for: an app can put in as many as it likes who do not exist. */
const FEWEST_TO_COUNT = 10

/**
 * How many are how far along, for the app that sent it. Of news it is told how
 * many are seen to, as `asObject` has it of each; and, of enough people that it
 * says nothing of any one of them, how many somebody here kept from going, and
 * how many opened it. What every member is to have waits while it is held.
 */
const toldCounts = async (tenant: string, id: string, category: Mailing['category'], opened: number | undefined) => {
  const rows = await (await db())
    .select({ phase: deliveries.phase, reason: deliveries.reason, count: count(), known: count(deliveries.recipientName) })
    .from(deliveries)
    .where(and(eq(deliveries.tenant, tenant), eq(deliveries.mailingId, id)))
    .groupBy(deliveries.phase, deliveries.reason)
  const how = { waiting: 0, sent: 0, delivered: 0, failed: 0, cancelled: 0 }
  const KEY = { Waiting: 'waiting', Sending: 'waiting', Held: 'waiting', Sent: 'sent', Delivered: 'delivered', Failed: 'failed', Cancelled: 'cancelled' } as const
  let [total, known, stopped] = [0, 0, 0]
  for (const { phase, reason, count: many, known: named } of rows) {
    total += many
    known += named
    how[KEY[phase]] += many
    // That somebody would rather not have it is written down as this too, and is nothing an app is told.
    if (phase === 'Cancelled' && reason !== 'Unwanted') stopped += many
  }
  const alsoOpened = opened === undefined ? {} : { opened }
  if (category !== 'CanWait') return { total, ...how, ...alsoOpened }
  return known < FEWEST_TO_COUNT ? { total, handled: total } : { total, handled: total - stopped, cancelled: stopped, ...alsoOpened }
}

/**
 * How far the sending of it is, for an app that counts days from when everybody
 * had been sent it: when the last email went; how many letters are still to be
 * mailed, and the day the last one was, as whoever mailed it says. Of which of
 * them is not said, nor any of it of news: how each person gets that is theirs
 * to say.
 */
const howFar = async (tenant: string, id: string) => {
  const database = await db()
  const ofIt = and(eq(deliveries.tenant, tenant), eq(deliveries.mailingId, id))
  const onPaper = sql`${attempts.method} <> 'Email'`
  const [[sent], [last]] = await Promise.all([
    database
      .select({
        toMail: sql<number>`(count(*) filter (where ${onPaper} and ${inArray(attempts.phase, ['Waiting', 'Sending'])}))::int`,
        // One that came back since was mailed all the same.
        mailed: sql<number>`(count(distinct ${deliveries.id}) filter (where ${onPaper} and ${attempts.sentOn} is not null))::int`,
        lastMailedOn: sql<string | null>`(max(${attempts.sentOn}) filter (where ${onPaper}))::text`,
      })
      .from(deliveries)
      .innerJoin(attempts, and(eq(attempts.tenant, deliveries.tenant), eq(attempts.deliveryId, deliveries.id)))
      .where(ofIt),
    database
      .select({ at: max(events.doneAt) })
      .from(deliveries)
      .innerJoin(events, and(eq(events.tenant, deliveries.tenant), eq(events.deliveryId, deliveries.id)))
      .where(and(ofIt, eq(events.act, 'sent'), eq(events.method, 'Email'))),
  ])
  const { toMail, mailed, lastMailedOn } = sent
  return { ...(last.at ? { lastSentAt: last.at.toISOString() } : {}), letters: { toMail, mailed, ...(lastMailedOn ? { lastMailedOn } : {}) } }
}

/** As the app that sent it has it. */
export const mailingAsObject = async (tenant: string, id: string, service: string) => {
  const mailing = await mailingAt(tenant, id, service)
  if (!mailing) return undefined
  const { opened, tracked, toMail, mailed, upToThem: _upToThem, canStop: _canStop, takenBack: _takenBack, ...counts } = (await countsOf(tenant, [id])).get(id) ?? NONE
  const { fromName, mailbox, idempotencyKey } = mailing
  // How many, and nothing of whose they are.
  const goes = mailing.category !== 'CanWait' ? await howFar(tenant, id) : mailing.sendAt ? { letters: { toMail, mailed } } : {}
  return {
    apiVersion: API_VERSION,
    kind: 'Mailing',
    metadata: { name: id, creationTimestamp: mailing.createdAt.toISOString() },
    spec: {
      ...(fromName || mailbox ? { from: { ...(fromName ? { name: fromName } : {}), ...(mailbox ? { mailbox } : {}) } } : {}),
      subject: mailing.subject,
      ...(mailing.category === 'AtOnce' ? {} : { category: mailing.category }),
      ...(mailing.readBy ? { readBy: mailing.readBy.toISOString() } : {}),
      ...toldTime(mailing),
      ...(mailing.campaign ? { campaign: mailing.campaign } : {}),
      ...(mailing.tags.length > 0 ? { tags: mailing.tags } : {}),
      ...(idempotencyKey ? { idempotencyKey } : {}),
    },
    status: { ...(mailing.category === 'AtOnce' ? { ...counts, ...(tracked ? { opened } : {}) } : await toldCounts(tenant, id, mailing.category, tracked ? opened : undefined)), ...goes },
  }
}

const PAGE = 100

/** What became of each of them, for that app, and where the next page of it starts. */
export const deliveriesOf = async (tenant: string, id: string, service: string, after?: string) => {
  if (!(await mailingAt(tenant, id, service))) return undefined
  const database = await db()
  const found = await database
    .select()
    .from(deliveries)
    .where(and(eq(deliveries.tenant, tenant), eq(deliveries.mailingId, id), ...(after ? [gt(deliveries.id, after)] : [])))
    .orderBy(asc(deliveries.id))
    .limit(PAGE + 1)
  const page = found.slice(0, PAGE)
  const tried = page.length > 0 ? await database.select().from(attempts).where(and(eq(attempts.tenant, tenant), inArray(attempts.deliveryId, page.map((one) => one.id)))).orderBy(desc(attempts.createdAt)) : []
  return {
    apiVersion: API_VERSION,
    kind: 'DeliveryList',
    metadata: found.length > PAGE ? { continue: page[PAGE - 1].id } : {},
    items: page.map((delivery) => asObject({ delivery, attempts: tried.filter(({ deliveryId }) => deliveryId === delivery.id) }, API_VERSION)),
  }
}

/*
 * What whoever looks after deliveries does with one.
 */

/** Whoever it has not gone to yet is not sent it. How many that is. */
export const stop = async (tenant: string, id: string, by: string): Promise<number> =>
  (await db()).transaction(async (tx) => {
    // Nor what is in somebody's digest already: that goes as it was written.
    const ours = tx.select({ id: deliveries.id }).from(deliveries).where(and(eq(deliveries.tenant, tenant), eq(deliveries.mailingId, id), isNull(deliveries.digestId)))
    await tx.select({ id: deliveries.id }).from(deliveries).where(and(eq(deliveries.tenant, tenant), eq(deliveries.mailingId, id), isNull(deliveries.digestId))).orderBy(asc(deliveries.id)).for(TO_CHANGE)
    const upToThem = or(eq(attempts.phase, 'Held'), eq(attempts.reason, 'Unwanted'))
    // Not one that is going out this very moment.
    const stopped = await tx
      .update(attempts)
      .set({ phase: 'Cancelled', reason: null, nextTryAt: null, updatedAt: sql`now()` })
      .where(and(eq(attempts.tenant, tenant), or(eq(attempts.phase, 'Waiting'), upToThem), eq(attempts.method, 'Email'), inArray(attempts.deliveryId, ours)))
      .returning({ id: attempts.deliveryId })
    const ids = stopped.map((one) => one.id)
    await inBatches(ids, (some) => tx.update(deliveries).set({ phase: 'Cancelled', reason: null, sealed: null, heldUntil: null, updatedAt: sql`now()` }).where(and(eq(deliveries.tenant, tenant), inArray(deliveries.id, some))))
    await recordAll(tx, tenant, ids, 'cancelled', by, 'Email')
    return ids.length
  })

/** Whom it did not reach: held on to until what becomes of theirs is written down. */
const notReached = (tx: Executor, tenant: string, id: string) =>
  tx
    .select({ id: deliveries.id, account: deliveries.account, censored: deliveries.censored, method: deliveries.method, proof: deliveries.proof, proofExpiresAt: deliveries.proofExpiresAt })
    .from(deliveries)
    .where(and(eq(deliveries.tenant, tenant), eq(deliveries.mailingId, id), didNotReach))
    .orderBy(asc(deliveries.id))
    .for(TO_CHANGE)

/** Have it go again to everybody it did not reach, that way or another. Not with secrets in it, nor to anybody there is nothing left to look up with, as for any other. */
export const sendRest = async (tenant: string, id: string, by: string, method: Method): Promise<number> =>
  (await db()).transaction(async (tx) => {
    const rest = (await notReached(tx, tenant, id)).filter((one) => one.account !== null && !one.censored && canLookUp(one))
    await inBatches(rest, async (some) => {
      await tx.insert(attempts).values(some.map((one) => ({ tenant, id: randomUUID(), deliveryId: one.id, method, phase: 'Waiting' as const, bulk: true, nextTryAt: sql`now()` })))
      await tx.update(deliveries).set({ phase: 'Waiting', reason: null, method, expiresAt: overOnceMore, updatedAt: sql`now()` }).where(and(eq(deliveries.tenant, tenant), inArray(deliveries.id, some.map((one) => one.id))))
    })
    await recordAll(tx, tenant, rest.flatMap((one) => (one.method === method ? [one.id] : [])), 'tried_again', by, method)
    await recordAll(tx, tenant, rest.flatMap((one) => (one.method === method ? [] : [one.id])), 'another_way', by, method)
    return rest.length
  })

/** There is nothing more to do about those it did not reach. */
export const setRestAside = async (tenant: string, id: string, by: string): Promise<number> =>
  (await db()).transaction(async (tx) => {
    const rest = await notReached(tx, tenant, id)
    await inBatches(rest, async (some) => {
      const which = some.map((one) => one.id)
      const later = sql`exists (select 1 from ${attempts} later where later.tenant = ${tenant} and later.delivery_id = ${attempts.deliveryId} and later.created_at > ${attempts.createdAt})`
      await tx.update(attempts).set({ phase: 'Cancelled', updatedAt: sql`now()` }).where(and(eq(attempts.tenant, tenant), inArray(attempts.deliveryId, which), sql`not ${later}`))
      await tx.update(deliveries).set({ phase: 'Cancelled', sealed: null, updatedAt: sql`now()` }).where(and(eq(deliveries.tenant, tenant), inArray(deliveries.id, which)))
    })
    for (const method of new Set(rest.map((one) => one.method))) await recordAll(tx, tenant, rest.flatMap((one) => (one.method === method ? [one.id] : [])), 'cancelled', by, method)
    return rest.length
  })
