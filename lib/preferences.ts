import { and, desc, eq, inArray, isNotNull, isNull, ne, sql, type SQL } from 'drizzle-orm'
import { db, TO_CHANGE, type Executor } from './db.ts'
import { FORGOTTEN, moveTo, ofAttempt, ofDelivery, ofThisOne, record, whereFree, whole, type Attempt, type Delivery } from './deliveries.ts'
import { asKept, groupKey, oftenOf, planFor, UNTOLD, type Choices, type Item, type Plan } from './often.ts'
import { attempts, deliveries, mailings, people, preferences, type Choice } from './schema.ts'
import { paperDigestsOf } from './settings.ts'

/**
 * How often each person likes to hear from the organization, and what that
 * comes to for what the apps have for them: see `often.ts` for the rules.
 *
 * It is between them and whoever writes it down for them. An app is told that
 * something is seen to, and never that somebody would rather not have it; and
 * nothing here says so to the group that wrote.
 */

export interface Kept extends Choices {
  /** Who wrote it down, and when: null where nobody has yet, and it is what everybody starts with. */
  changedBy: string | null
  changedAt: Date | null
  openedBy: string | null
  openedAt: Date | null
}

/** One thing at a time for each person, until this transaction is done: what is held for them, and what they say of it, are never each a step behind the other. */
export const holdStill = (tx: Executor, tenant: string, account: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`delivery ${tenant} ${account}`}, 0))`)

/** The same, but false at once where somebody else has hold of them, who may be at something else. */
export const holdStillNow = async (tx: Executor, tenant: string, account: string): Promise<boolean> => {
  const { rows } = await tx.execute<{ held: boolean }>(sql`select pg_try_advisory_xact_lock(hashtextextended(${`delivery ${tenant} ${account}`}, 0)) as held`)
  return rows[0].held
}

const theirs = (tenant: string, account: string) => and(eq(preferences.tenant, tenant), eq(preferences.account, account))

const asSaid = (kept: typeof preferences.$inferSelect | null | undefined): Kept => {
  if (!kept) return { ...UNTOLD, changedBy: null, changedAt: null, openedBy: null, openedAt: null }
  const { often, method, groups, tags, changedBy, changedAt, openedBy, openedAt } = kept
  return { often, method: method === 'Mail' ? 'Mail' : 'Email', groups, tags, changedBy, changedAt, openedBy, openedAt }
}

export const choicesIn = async (database: Executor, tenant: string, account: string): Promise<Kept> => {
  const [kept] = await database.select().from(preferences).where(theirs(tenant, account))
  return asSaid(kept)
}

export const choicesOf = async (tenant: string, account: string): Promise<Kept> => choicesIn(await db(), tenant, account)

/**
 * Those who have written to somebody with news, as each signs it, and any they
 * have said something of already: empty for the organization itself. Not every
 * group there is: that somebody has heard nothing from one is no reason to ask.
 */
const writersTo = async (tenant: string, account: string, choices: Choices): Promise<string[]> => {
  const found = await (await db())
    .select({ name: deliveries.fromName })
    .from(deliveries)
    .where(and(eq(deliveries.tenant, tenant), eq(deliveries.account, account), eq(deliveries.category, 'CanWait')))
    .groupBy(deliveries.fromName)
    .orderBy(desc(sql`max(${deliveries.createdAt})`))
    .limit(100)
  return named([...found.map((each) => each.name ?? ''), ...choices.groups.map((group) => group.name)])
}

/**
 * What news has been about for somebody, by its tags, and anything they have
 * said something of already. An app tags what it likes, so nobody knows them all
 * beforehand: one is there to choose once there was some for them.
 */
const topicsFor = async (tenant: string, account: string, choices: Choices): Promise<string[]> => {
  const { rows } = await (await db()).execute<{ tag: string }>(sql`
    select tag from ${deliveries}, unnest(${deliveries.tags}) as tag
    where ${deliveries.tenant} = ${tenant} and ${deliveries.account} = ${account} and ${deliveries.category} = 'CanWait'
    group by tag order by max(${deliveries.createdAt}) desc limit 100`)
  return named([...rows.map((each) => each.tag), ...choices.tags.map((choice) => choice.name)])
}

/** Each once, however it was written, the way it was written last. */
const named = (all: readonly string[]): string[] => {
  const names = new Map<string, string>()
  for (const name of all) if (!names.has(groupKey(name))) names.set(groupKey(name), name)
  return [...names.values()].sort((one, other) => one.localeCompare(other))
}

/** Whom, and what, there is for somebody to choose for. */
export interface Heard {
  writers: string[]
  topics: string[]
}

export const heardBy = async (tenant: string, account: string, choices: Choices): Promise<Heard> => {
  const [writers, topics] = await Promise.all([writersTo(tenant, account, choices), topicsFor(tenant, account, choices)])
  return { writers, topics }
}

/** What to call somebody nobody has looked up yet: what they were called the last time, or signed in as. */
const calledBefore = (tenant: string, account: string) => sql`coalesce(${deliveries.recipientName},
  (select ${people.name} from ${people} where ${people.tenant} = ${tenant} and ${people.sub} = ${account}),
  (select before.recipient_name from ${deliveries} before where before.tenant = ${tenant} and before.account = ${account} and before.recipient_name is not null order by before.created_at desc limit 1))`

/** What becomes of something for somebody. */
const planned = (delivery: Omit<Item, 'provenUntil'> & Pick<Delivery, 'proofExpiresAt'>, choices: Choices, when: { now: Date; paper: boolean }): Plan => planFor({ ...delivery, provenUntil: delivery.proofExpiresAt }, choices, when)

/** Do with something what was worked out for it. That it is held, and that it is nobody's to have, are written down in the same words. */
export const goBy = async (tx: Executor, attempt: Attempt, delivery: Delivery, plan: Plan): Promise<void> => {
  const { tenant, account } = delivery
  const isNew = delivery.phase !== 'Held'
  if (plan.go === 'now') {
    if (isNew) return
    await moveTo(tx, attempt, { phase: 'Waiting', nextTryAt: new Date() })
    await tx.update(deliveries).set({ heldUntil: null }).where(ofDelivery(delivery))
    return
  }
  if (plan.go === 'on-paper') {
    await moveTo(tx, { ...attempt, method: 'Mail' }, { phase: 'Waiting', nextTryAt: new Date() })
    await tx.update(attempts).set({ method: 'Mail' }).where(ofAttempt(attempt))
    await tx.update(deliveries).set({ heldUntil: null }).where(ofDelivery(delivery))
    await record(tx, delivery, 'on_paper', { method: 'Mail' })
    return
  }
  await moveTo(tx, attempt, plan.go === 'in-digest' ? { phase: 'Held' } : { phase: 'Cancelled', reason: 'Unwanted' })
  await tx
    .update(deliveries)
    .set({ heldUntil: plan.go === 'in-digest' ? plan.at : null, ...(plan.go === 'in-digest' ? {} : FORGOTTEN), ...(account ? { recipientName: calledBefore(tenant, account) } : {}) })
    .where(ofDelivery(delivery))
  if (isNew) await record(tx, delivery, 'held')
}

/** Whether it went some other time, or another way: then somebody here said how, and it is up to nobody else. */
const hasAnother = async (database: Executor, { tenant, id, deliveryId }: Attempt): Promise<boolean> =>
  (await database.$count(attempts, and(eq(attempts.tenant, tenant), eq(attempts.deliveryId, deliveryId), ne(attempts.id, id)))) > 0

/**
 * Whether an email is left to how whoever it is for likes to hear from the
 * organization, and so does not go now. What goes at once is never asked about;
 * nor is what somebody here has had sent again, as they said how.
 *
 * What waits for its time is asked about twice. `early`, only whether it is to be
 * on paper, as it will be then: that is there to print from now on. Whether they
 * get it with their digest is asked once it is due, as no digest has it before.
 */
export const isLeftToThem = async (attempt: Attempt, delivery: Delivery, { early = false } = {}): Promise<boolean> => {
  const { tenant, account, category } = delivery
  if (attempt.method !== 'Email' || !account || (category !== 'CanWait' && category !== 'Required')) return false
  return (await db()).transaction(async (tx) => {
    await holdStill(tx, tenant, account)
    // Taken back since, given another time, or taken up by somebody else: what is worked out here is of no more use.
    await tx.select({ id: deliveries.id }).from(deliveries).where(ofDelivery(delivery)).for(TO_CHANGE)
    const [now] = await tx.select({ phase: attempts.phase, tries: attempts.tries }).from(attempts).where(ofAttempt(attempt)).for(TO_CHANGE)
    if (now?.phase !== 'Sending' || now.tries !== attempt.tries) return true
    if (await hasAnother(tx, attempt)) return false
    const plan = planned(delivery, await choicesIn(tx, tenant, account), { now: early && delivery.sendAt ? delivery.sendAt : new Date(), paper: await paperDigestsOf(tenant, tx) })
    if (plan.go === 'now' || (early && plan.go !== 'on-paper')) return false
    await goBy(tx, attempt, delivery, plan)
    return true
  })
}

/** Whether what waits for its time will be in a digest on paper, as they have it now: somebody with no email address is reached by that all the same. */
export const isForPaper = async (attempt: Attempt, delivery: Delivery): Promise<boolean> => {
  const { tenant, account, sendAt } = delivery
  if (!account || !sendAt || (await hasAnother(await db(), attempt))) return false
  const [choices, paper] = await Promise.all([choicesOf(tenant, account), paperDigestsOf(tenant)])
  return paper && choices.method === 'Mail' && planned(delivery, choices, { now: sendAt, paper }).go === 'in-digest'
}

/** Whether news is something that whoever it is for would rather not have, as they say now. */
export const isUnwanted = async (delivery: Delivery): Promise<boolean> => {
  const { tenant, account, category } = delivery
  if (!account || category !== 'CanWait') return false
  const [choices, paper] = await Promise.all([choicesOf(tenant, account), paperDigestsOf(tenant)])
  return planned(delivery, choices, { now: new Date(), paper }).go === 'nowhere'
}

/** What becomes of a mailing's emails that wait. */
export interface Goes {
  /** Each by itself, and at once. */
  byItself: number
  /** For somebody to print. */
  onPaper: number
  /** With whatever else there is for whoever it is for. */
  inDigest: number
  /** When the last of those digests is. */
  until: Date | null
}

/** What becomes of a mailing's emails that wait for its time, were that now, by how each of those people likes to hear from the organization; and what became of any that wait for a digest since it came. How many alone: whose is which is theirs to say. */
export const goesHow = async (database: Executor, tenant: string, mailingId: string): Promise<Goes> => {
  const [now, paper] = [new Date(), await paperDigestsOf(tenant, database)]
  const { category, fromName, tags, readBy, expiresAt, proofExpiresAt, censored, heldUntil, phase } = deliveries
  const another = sql<boolean>`exists (select 1 from ${attempts} other where other.tenant = ${attempts.tenant} and other.delivery_id = ${attempts.deliveryId} and other.id <> ${attempts.id})`
  const waiting = await database
    .select({ item: { category, fromName, tags, inShort: mailings.inShort, readBy, expiresAt, proofExpiresAt, censored }, heldUntil, phase, another, kept: preferences })
    .from(deliveries)
    .innerJoin(mailings, and(eq(mailings.tenant, deliveries.tenant), eq(mailings.id, deliveries.mailingId)))
    .innerJoin(attempts, and(eq(attempts.tenant, deliveries.tenant), eq(attempts.deliveryId, deliveries.id), eq(attempts.method, 'Email'), inArray(attempts.phase, ['Waiting', 'Sending', 'Held'])))
    .leftJoin(preferences, and(eq(preferences.tenant, deliveries.tenant), eq(preferences.account, deliveries.account)))
    .where(and(eq(deliveries.tenant, tenant), eq(deliveries.mailingId, mailingId), isNull(deliveries.digestId)))
  const goes: Goes = { byItself: 0, onPaper: 0, inDigest: 0, until: null }
  for (const each of waiting) {
    const plan: Plan = each.phase === 'Held' && each.heldUntil ? { go: 'in-digest', at: each.heldUntil } : each.another ? { go: 'now' } : planned(each.item, asSaid(each.kept), { now, paper })
    if (plan.go === 'now') goes.byItself += 1
    else if (plan.go === 'on-paper') goes.onPaper += 1
    else if (plan.go === 'in-digest') {
      goes.inDigest += 1
      if (!goes.until || plan.at > goes.until) goes.until = plan.at
    }
  }
  return goes
}

/** What there is for somebody that has not gone yet, and is in no digest, the first that came first: held on to until what becomes of it is written down. */
const thereFor = async (tx: Executor, tenant: string, account: string, phase: 'Held' | 'Waiting', which?: SQL): Promise<{ attempt: Attempt; delivery: Delivery }[]> => {
  const found = await tx
    .select({ attempt: attempts, delivery: deliveries, mailing: mailings })
    .from(deliveries)
    .innerJoin(attempts, and(eq(attempts.tenant, deliveries.tenant), eq(attempts.deliveryId, deliveries.id), eq(attempts.phase, phase)))
    .leftJoin(mailings, and(eq(mailings.tenant, deliveries.tenant), eq(mailings.id, deliveries.mailingId)))
    .where(and(eq(deliveries.tenant, tenant), eq(deliveries.account, account), eq(deliveries.phase, phase), isNull(deliveries.digestId), which))
    .orderBy(deliveries.id)
    .for(TO_CHANGE, { of: [deliveries, attempts] })
  return found.map(({ attempt, delivery, mailing }) => ({ attempt, delivery: whole(delivery, mailing) })).sort((one, other) => one.delivery.createdAt.getTime() - other.delivery.createdAt.getTime())
}

/** What is held for somebody, and in no digest yet. */
export const heldFor = (tx: Executor, tenant: string, account: string) => thereFor(tx, tenant, account, 'Held')

/** What waits for its time, as an email. Not what somebody here has had go that way: they said how. */
const earlyFor = (tx: Executor, tenant: string, account: string) =>
  thereFor(
    tx,
    tenant,
    account,
    'Waiting',
    sql`${deliveries.sendAt} > now() and ${attempts.method} = 'Email' and not exists (select 1 from ${attempts} other where other.tenant = ${deliveries.tenant} and other.delivery_id = ${deliveries.id} and other.id <> ${attempts.id})`
  )

const isHeld = (tenant: string) => and(eq(deliveries.tenant, tenant), eq(deliveries.phase, 'Held'), isNull(deliveries.digestId), ofThisOne())

/** How much waits for somebody's digest, on a site. */
export const countHeld = async (tenant: string): Promise<number> => (await db()).$count(deliveries, isHeld(tenant))

/** Have all of that be due, whatever day it is: for whoever works on this, who would see no digest before Monday. */
export const hasten = async (tenant: string): Promise<void> => {
  const database = await db()
  await database.update(deliveries).set({ heldUntil: sql`now()` }).where(whereFree(database, isHeld(tenant)))
}

/** Write down how somebody likes to hear from the organization, and have what is held for them go by it. `by` is whoever writes it: themselves, or somebody who asked them. */
export const saveChoices = async (tenant: string, account: string, by: string, what: Choices | ((before: Choices) => Choices)): Promise<void> => {
  await (await db()).transaction(async (tx) => {
    await holdStill(tx, tenant, account)
    const before = await choicesIn(tx, tenant, account)
    const choices = asKept(typeof what === 'function' ? what(before) : what)
    const values = { ...choices, groups: [...choices.groups], tags: [...choices.tags], changedBy: by, changedAt: new Date() }
    await tx.insert(preferences).values({ tenant, account, ...values }).onConflictDoUpdate({ target: [preferences.tenant, preferences.account], set: values })

    const [now, paper] = [new Date(), await paperDigestsOf(tenant, tx)]
    for (const { attempt, delivery } of await heldFor(tx, tenant, account)) {
      const plan = planned(delivery, choices, { now, paper })
      // It is due, and goes with the next that is written.
      if (plan.go === 'in-digest' && delivery.heldUntil && delivery.heldUntil <= now) continue
      // As it comes, from now on: what has come so far is one email, and not one each. Due by the database's clock, which it is looked for by.
      if (plan.go === 'now' && oftenOf(choices, delivery) === 'AsItComes') await tx.update(deliveries).set({ heldUntil: sql`now()` }).where(ofDelivery(delivery))
      else await goBy(tx, attempt, delivery, plan)
    }
    // On paper from now on, and there is to be time to print and mail what still waits. Anything else is asked once that is due.
    for (const { attempt, delivery } of await earlyFor(tx, tenant, account)) {
      const plan = planned(delivery, choices, { now: delivery.sendAt!, paper })
      if (plan.go === 'on-paper') await goBy(tx, attempt, delivery, plan)
    }
  })
}

/** Somebody else looked at what they said: they are told who, on their own page. */
export const wereOpened = async (tenant: string, account: string, by: string): Promise<void> => {
  const values = { openedBy: by, openedAt: new Date() }
  await (await db()).insert(preferences).values({ tenant, account, ...values }).onConflictDoUpdate({ target: [preferences.tenant, preferences.account], set: values })
}

/** When the next digest with something in it goes to somebody. */
export const nextFor = async (tenant: string, account: string): Promise<Date | undefined> => {
  const [{ at }] = await (await db())
    .select({ at: sql<string | null>`min(${deliveries.heldUntil})` })
    .from(deliveries)
    .where(and(eq(deliveries.tenant, tenant), eq(deliveries.account, account), eq(deliveries.phase, 'Held'), isNull(deliveries.digestId), isNotNull(deliveries.heldUntil)))
  return at ? new Date(at) : undefined
}

/** How many have theirs on paper: whom it changes for, where the organization stops that. */
export const countOnPaper = (tenant: string): Promise<number> => db().then((database) => database.$count(preferences, and(eq(preferences.tenant, tenant), eq(preferences.method, 'Mail'))))

/*
 * Whom there is to ask.
 */

export interface Somebody {
  account: string
  name: string
}

/** Everybody this service has a name for: whoever something was sent to, and whoever has signed in here. */
const everybody = (tenant: string) => sql`(
  select account, coalesce(max(signed_in), (array_agg(sent_to order by at desc) filter (where sent_to is not null))[1]) as name from (
    select ${people.sub} as account, ${people.name} as signed_in, null::text as sent_to, null::timestamptz as at from ${people} where ${people.tenant} = ${tenant} and (${people.forgetAt} is null or ${people.member})
    union all
    select ${deliveries.account}, null, ${deliveries.recipientName}, ${deliveries.createdAt} from ${deliveries} where ${deliveries.tenant} = ${tenant} and ${deliveries.account} is not null
  ) known group by account
) everybody`

const byName = (search: string | undefined) => (search ? sql`name ilike ${`%${search.replace(/[\\%_]/g, '\\$&')}%`}` : sql`name is not null`)

export const listedPeople = async (tenant: string, { search, limit, offset }: { search?: string; limit: number; offset: number }): Promise<Somebody[]> => {
  const { rows } = await (await db()).execute<{ account: string; name: string }>(sql`select account, name from ${everybody(tenant)} where ${byName(search)} order by lower(name), account limit ${limit} offset ${offset}`)
  return rows.map(({ account, name }) => ({ account, name }))
}

export const countPeople = async (tenant: string, search?: string): Promise<number> => {
  const { rows } = await (await db()).execute<{ total: number }>(sql`select count(*)::int as total from ${everybody(tenant)} where ${byName(search)}`)
  return rows[0].total
}

/** Somebody by their account: undefined for one nothing was ever sent to, and who was never here. */
export const somebodyAt = async (tenant: string, account: string): Promise<{ account: string; name: string | null } | undefined> => {
  const { rows } = await (await db()).execute<{ account: string; name: string | null }>(sql`select account, name from ${everybody(tenant)} where account = ${account}`)
  return rows[0]
}

/*
 * Wanting no more, from the email itself.
 */

/** What the link in an email stops: all that can wait, from a digest, and one of those who write, from anything else. That was about something too, and they may want no more of that alone. */
export type Stops = { account: string; what: 'all' } | { account: string; what: 'group'; name: string; topics: readonly string[] }

/** What an attempt's own link stops. The attempt's ID is known to whoever got it, and to nobody else. Undefined for one that nobody can choose not to have. */
export const stopsWhat = async (tenant: string, attemptId: string): Promise<Stops | undefined> => {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(attemptId)) return undefined
  const [found] = await (await db())
    .select({ account: deliveries.account, category: deliveries.category, name: deliveries.fromName, topics: deliveries.tags })
    .from(attempts)
    .innerJoin(deliveries, and(eq(deliveries.tenant, attempts.tenant), eq(deliveries.id, attempts.deliveryId)))
    .where(and(eq(attempts.tenant, tenant), eq(attempts.id, attemptId), inArray(deliveries.category, ['CanWait', 'Digest'])))
  if (!found?.account) return undefined
  return found.category === 'Digest' ? { account: found.account, what: 'all' } : { account: found.account, what: 'group', name: found.name ?? '', topics: found.topics }
}

/** They want no more of it: only what every member is to have, or none of that group's; or, with `topic`, none about that, whoever writes it. */
export const stopFrom = async (tenant: string, attemptId: string, topic?: string): Promise<Stops | undefined> => {
  const stops = await stopsWhat(tenant, attemptId)
  if (!stops || (topic !== undefined && !(stops.what === 'group' && stops.topics.includes(topic)))) return undefined
  const isOff = ({ often }: Choice) => often === 'Never'
  const without = (choices: readonly Choice[], name: string): Choice[] => [...choices.filter((choice) => groupKey(choice.name) !== groupKey(name)), { name, often: 'Never' }]
  await saveChoices(tenant, stops.account, stops.account, (before) => {
    if (stops.what === 'all') return { ...before, often: 'Never', groups: before.groups.filter(isOff), tags: before.tags.filter(isOff) }
    return topic === undefined ? { ...before, groups: without(before.groups, stops.name) } : { ...before, tags: without(before.tags, topic) }
  })
  return stops
}
