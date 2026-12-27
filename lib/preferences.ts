import { and, desc, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm'
import { db, type Executor } from './db.ts'
import { moveTo, ofAttempt, ofDelivery, record, whole, type Attempt, type Delivery } from './deliveries.ts'
import { asKept, groupKey, oftenFrom, planFor, UNTOLD, type Choices, type Plan } from './often.ts'
import { attempts, deliveries, mailings, people, preferences } from './schema.ts'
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

/** The same, where somebody else who is at it is enough. */
export const holdStillNow = async (tx: Executor, tenant: string, account: string): Promise<boolean> => {
  const { rows } = await tx.execute<{ held: boolean }>(sql`select pg_try_advisory_xact_lock(hashtextextended(${`delivery ${tenant} ${account}`}, 0)) as held`)
  return rows[0].held
}

const theirs = (tenant: string, account: string) => and(eq(preferences.tenant, tenant), eq(preferences.account, account))

export const choicesIn = async (database: Executor, tenant: string, account: string): Promise<Kept> => {
  const [kept] = await database.select().from(preferences).where(theirs(tenant, account))
  if (!kept) return { ...UNTOLD, changedBy: null, changedAt: null, openedBy: null, openedAt: null }
  const { often, method, groups, changedBy, changedAt, openedBy, openedAt } = kept
  return { often, method: method === 'Mail' ? 'Mail' : 'Email', groups, changedBy, changedAt, openedBy, openedAt }
}

export const choicesOf = async (tenant: string, account: string): Promise<Kept> => choicesIn(await db(), tenant, account)

/**
 * Those who have written to somebody with news, as each signs it, and any they
 * have said something of already: empty for the organization itself. Not every
 * group there is: that somebody has heard nothing from one is no reason to ask.
 */
export const writersTo = async (tenant: string, account: string, choices: Choices): Promise<string[]> => {
  const found = await (await db())
    .select({ name: deliveries.fromName })
    .from(deliveries)
    .where(and(eq(deliveries.tenant, tenant), eq(deliveries.account, account), eq(deliveries.category, 'CanWait')))
    .groupBy(deliveries.fromName)
    .orderBy(desc(sql`max(${deliveries.createdAt})`))
    .limit(100)
  const names = new Map<string, string>()
  for (const name of [...found.map((each) => each.name ?? ''), ...choices.groups.map((group) => group.name)]) if (!names.has(groupKey(name))) names.set(groupKey(name), name)
  return [...names.values()].sort((one, other) => one.localeCompare(other))
}

/** What to call somebody nobody has looked up yet: what they were called the last time, or signed in as. */
const calledBefore = (tenant: string, account: string) => sql`coalesce(${deliveries.recipientName},
  (select ${people.name} from ${people} where ${people.tenant} = ${tenant} and ${people.sub} = ${account}),
  (select before.recipient_name from ${deliveries} before where before.tenant = ${tenant} and before.account = ${account} and before.recipient_name is not null order by before.created_at desc limit 1))`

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
    .set({ heldUntil: plan.go === 'in-digest' ? plan.at : null, ...(account ? { recipientName: calledBefore(tenant, account) } : {}) })
    .where(ofDelivery(delivery))
  if (isNew) await record(tx, delivery, 'held')
}

/**
 * Whether an email is left to how whoever it is for likes to hear from the
 * organization, and so does not go now. What goes at once is never asked about;
 * nor is what somebody here has had sent again, as they said how.
 */
export const isLeftToThem = async (attempt: Attempt, delivery: Delivery): Promise<boolean> => {
  const { tenant, account, category } = delivery
  if (attempt.method !== 'Email' || !account || (category !== 'CanWait' && category !== 'Required')) return false
  return (await db()).transaction(async (tx) => {
    await holdStill(tx, tenant, account)
    const [other] = await tx.select({ id: attempts.id }).from(attempts).where(and(eq(attempts.tenant, tenant), eq(attempts.deliveryId, delivery.id), ne(attempts.id, attempt.id))).limit(1)
    if (other) return false
    const plan = planFor(delivery, await choicesIn(tx, tenant, account), { now: new Date(), paper: await paperDigestsOf(tenant, tx) })
    if (plan.go === 'now') return false
    await goBy(tx, attempt, delivery, plan)
    return true
  })
}

/** What is held for somebody, and in no digest yet. */
export const heldFor = async (tx: Executor, tenant: string, account: string): Promise<{ attempt: Attempt; delivery: Delivery }[]> => {
  const found = await tx
    .select({ attempt: attempts, delivery: deliveries, mailing: mailings })
    .from(deliveries)
    .innerJoin(attempts, and(eq(attempts.tenant, deliveries.tenant), eq(attempts.deliveryId, deliveries.id), eq(attempts.phase, 'Held')))
    .leftJoin(mailings, and(eq(mailings.tenant, deliveries.tenant), eq(mailings.id, deliveries.mailingId)))
    .where(and(eq(deliveries.tenant, tenant), eq(deliveries.account, account), eq(deliveries.phase, 'Held'), isNull(deliveries.digestId)))
    .orderBy(deliveries.createdAt, deliveries.id)
    .for('update', { of: [deliveries, attempts] })
  return found.map(({ attempt, delivery, mailing }) => ({ attempt, delivery: whole(delivery, mailing) }))
}

const isHeld = (tenant: string) => and(eq(deliveries.tenant, tenant), eq(deliveries.phase, 'Held'), isNull(deliveries.digestId))

/** How much waits for somebody's digest, on a site. */
export const countHeld = async (tenant: string): Promise<number> => (await db()).$count(deliveries, isHeld(tenant))

/** Have all of that be due, whatever day it is: for whoever works on this, who would see no digest before Monday. */
export const hasten = async (tenant: string): Promise<void> => {
  await (await db()).update(deliveries).set({ heldUntil: sql`now()` }).where(isHeld(tenant))
}

/** Write down how somebody likes to hear from the organization, and have what is held for them go by it. `by` is whoever writes it: themselves, or somebody who asked them. */
export const saveChoices = async (tenant: string, account: string, by: string, what: Choices | ((before: Choices) => Choices)): Promise<void> => {
  await (await db()).transaction(async (tx) => {
    await holdStill(tx, tenant, account)
    const before = await choicesIn(tx, tenant, account)
    const choices = asKept(typeof what === 'function' ? what(before) : what)
    const values = { ...choices, groups: [...choices.groups], changedBy: by, changedAt: new Date() }
    await tx.insert(preferences).values({ tenant, account, ...values }).onConflictDoUpdate({ target: [preferences.tenant, preferences.account], set: values })

    const [now, paper] = [new Date(), await paperDigestsOf(tenant, tx)]
    for (const { attempt, delivery } of await heldFor(tx, tenant, account)) {
      const plan = planFor(delivery, choices, { now, paper })
      // It is due, and goes with the next that is written.
      if (plan.go === 'in-digest' && delivery.heldUntil && delivery.heldUntil <= now) continue
      // As it comes, from now on: what has come so far is one email, and not one each.
      if (plan.go === 'now' && oftenFrom(choices, delivery.fromName) === 'AsItComes') await tx.update(deliveries).set({ heldUntil: now }).where(ofDelivery(delivery))
      else await goBy(tx, attempt, delivery, plan)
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
    select ${people.sub} as account, ${people.name} as signed_in, null::text as sent_to, null::timestamptz as at from ${people} where ${people.tenant} = ${tenant}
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

/** What the link in an email stops: all that can wait, from a digest, and one of those who write, from anything else. */
export type Stops = { account: string; what: 'all' } | { account: string; what: 'group'; name: string }

/** What an attempt's own link stops. The attempt's ID is known to whoever got it, and to nobody else. Undefined for one that nobody can choose not to have. */
export const stopsWhat = async (tenant: string, attemptId: string): Promise<Stops | undefined> => {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(attemptId)) return undefined
  const [found] = await (await db())
    .select({ account: deliveries.account, category: deliveries.category, name: deliveries.fromName })
    .from(attempts)
    .innerJoin(deliveries, and(eq(deliveries.tenant, attempts.tenant), eq(deliveries.id, attempts.deliveryId)))
    .where(and(eq(attempts.tenant, tenant), eq(attempts.id, attemptId), inArray(deliveries.category, ['CanWait', 'Digest'])))
  if (!found?.account) return undefined
  return found.category === 'Digest' ? { account: found.account, what: 'all' } : { account: found.account, what: 'group', name: found.name ?? '' }
}

/** They want no more of it: only what every member is to have, or none of that group's. */
export const stopFrom = async (tenant: string, attemptId: string): Promise<Stops | undefined> => {
  const stops = await stopsWhat(tenant, attemptId)
  if (!stops) return undefined
  await saveChoices(tenant, stops.account, stops.account, (before) =>
    stops.what === 'all'
      ? { ...before, often: 'Never', groups: before.groups.filter((group) => group.often === 'Never') }
      : { ...before, groups: [...before.groups.filter((group) => groupKey(group.name) !== groupKey(stops.name)), { name: stops.name, often: 'Never' }] }
  )
  return stops
}
