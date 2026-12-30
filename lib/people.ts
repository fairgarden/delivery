import { and, eq, inArray, sql, type SQL } from 'drizzle-orm'
import { decodeJwt } from 'jose'
import { newerClaims, type ClaimsChange, type FromId, type LastTold } from '@fairgarden/policy/signals'
import { db } from './db.ts'
import { people, type Told } from './schema.ts'
import type { Session } from './session.ts'

/**
 * Who has signed in here, and what the members service said they are when they
 * did: which roles they have, by which the policy says whether they look after
 * deliveries (see `policy.ts`). Nobody is given a role here.
 *
 * And what is over of that, or is something else by now, as the members service
 * and the id service say (see `security-events.ts`). Each says when, by a clock
 * of its own, and that is only ever compared with a moment by the same clock:
 * this database's, or the id service's, which the `iat` of an ID token is by.
 *
 * Loaded natively by the CLI as well, so it keeps to syntax Node can strip.
 */

export type Person = typeof people.$inferSelect

/** What somebody is here, by their last sign-in. */
export interface Standing {
  sub: string
  member: boolean
  roles: string[]
}
const NOTHING: Pick<Standing, 'member' | 'roles'> = { member: false, roles: [] }

/** For how long a session is good. */
export const SESSION_HOURS = 12
/** For how long something about a session matters: as long as one can last, and an hour more, since clocks differ. */
const OUTLASTS_HOURS = SESSION_HOURS + 1

/** How far ahead the clock of the id service can be: as far as for an event of its (`receiveEvent`). */
const CLOCKS_APART_S = 60

/** The moment by this database's clock, in milliseconds: what a session is dated with. */
export const databaseNow = async (): Promise<number> => {
  const { rows } = await (await db()).execute<{ now: number }>(sql`select floor(extract(epoch from clock_timestamp()) * 1000)::float8 as now`)
  return rows[0].now
}

/** What an ID token says of itself: which sign-in at the id service it is from, and when all it says was read there, in milliseconds. */
const tokenOf = ({ idToken }: Pick<Session, 'idToken'>): { sid?: string; toldAt: number } => {
  const { sid, iat = 0 } = decodeJwt<{ sid?: string }>(idToken)
  return { sid, toldAt: iat * 1000 }
}

/** Whether a session is over before its time, or would be as it begins. */
const isOver = (person: Person | undefined, session: Pick<Session, 'at' | 'idToken'>): boolean => {
  if (!person) return false
  const { sessionsEndedAt, signedOutAt, endedSignIns } = person
  const { sid, toldAt } = tokenOf(session)
  return (sessionsEndedAt?.getTime() ?? 0) > (session.at ?? 0) || (signedOutAt?.getTime() ?? 0) > toldAt || (sid !== undefined && Object.hasOwn(endedSignIns, sid))
}

const being = (tenant: string, sub: string) => and(eq(people.tenant, tenant), eq(people.sub, sub))

type Kept = Partial<Pick<Person, 'name' | 'member' | 'roles' | 'signedOutAt' | 'endedSignIns' | 'told'>> & { sessionsEndedAt?: SQL }

/**
 * One transaction that has somebody to itself, for whatever says that something
 * of theirs is over or has changed, and for whatever begins a session: either
 * finds what the other did. It is a lock by their name, and not on their row,
 * since there is none of somebody who is only just coming in.
 */
const holding = async <Result>(tenant: string, sub: string, work: (person: Person | undefined, keep: (set: Kept) => Promise<void>) => Promise<Result>): Promise<Result> =>
  (await db()).transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`delivery:person:${tenant}:${sub}`}, 0))`)
    const [person] = await tx.select().from(people).where(being(tenant, sub))
    return work(person, async (kept) => {
      // Whoever has been in stays, beside what they did here: also where the release before made them a member, which knows nothing of `forgetAt`.
      const stays = person?.forgetAt === null || person?.member === true || kept.member === true
      const set = { ...kept, forgetAt: stays ? null : sql`now() + ${`${OUTLASTS_HOURS} hours`}::interval` }
      await tx
        .insert(people)
        .values({ tenant, sub, ...set })
        .onConflictDoUpdate({ target: [people.tenant, people.sub], set: { ...set, ...(kept.member === undefined ? {} : { updatedAt: sql`now()` }) } })
    })
  })

/** When this service was last told of a claim. An address is one thing here, with whether it is verified. */
const lastTold =
  (person: Person | undefined): LastTold =>
  (claim) => {
    const at = person?.told[(claim === 'email_verified' ? 'email' : claim) as keyof Told]
    return at === undefined ? undefined : new Date(at)
  }

/**
 * Take what somebody's sign-in tells: only what nothing as new is known of,
 * which is the test an event goes through as well, since either can be the
 * older. Undefined, and nothing is taken, where the session it would begin is
 * over already. Else whether they are a member: of somebody who is none and
 * never was, nothing is kept.
 */
export const rememberSignIn = async (
  tenant: string,
  { sub, name, member, roles, ...session }: Pick<Session, 'sub' | 'name' | 'at' | 'idToken'> & { member: boolean; roles: string[] }
): Promise<{ reads: boolean } | undefined> => {
  const { toldAt } = tokenOf(session)
  // What ends everything of theirs could not end this until then, nor would any event be taken.
  if (toldAt > Date.now() + CLOCKS_APART_S * 1000) throw new Error(`The clock of the id service is more than ${CLOCKS_APART_S} seconds ahead of this one, so nobody can sign in: one of the two is wrong`)
  return holding(tenant, sub, async (person, keep) => {
    if (isOver(person, session)) return undefined
    if (!person && !member) return { reads: false }
    const newer = newerClaims({ name, membership: null }, new Date(toldAt), lastTold(person))
    const isNewer = 'membership' in newer
    await keep({
      ...(newer.name ? { name } : {}),
      ...(isNewer ? { member, roles: member ? roles : [] } : {}),
      told: { ...person?.told, ...Object.fromEntries(Object.keys(newer).map((claim) => [claim, toldAt])) },
    })
    return { reads: isNewer ? member : person?.member === true }
  })
}

/**
 * A session as things are now: whether it is over; whether whoever has it is a
 * member, by their last sign-in in this browser or another; and what to call
 * them, which is what the session has only where nobody was told of that since.
 * Every page asks, so it is one read.
 */
export const asOfNow = async (session: Session): Promise<{ over: boolean; reads: boolean } & Pick<Session, 'name' | 'email' | 'emailVerified'>> => {
  const { tenant, sub, name, email, emailVerified } = session
  const [person] = await (await db()).select().from(people).where(being(tenant, sub))
  const { toldAt } = tokenOf(session)
  const isTold = (claim: 'name' | 'email') => (person?.told[claim] ?? -1) >= toldAt
  return {
    over: isOver(person, session),
    reads: person?.member === true,
    name: isTold('name') ? person.name : name,
    // Only an event tells of an address here, and which it is now is kept nowhere: there is none until they sign in again.
    ...(isTold('email') ? { email: null, emailVerified: false } : { email, emailVerified }),
  }
}

/** What somebody is here now. It is only asked of whoever has a session: of anybody who is away it may be nothing (see `endSessions`). */
export const standingOf = async (tenant: string, sub: string): Promise<Standing> => {
  const [person] = await (await db()).select().from(people).where(being(tenant, sub))
  return { sub, member: person?.member === true, roles: person?.member ? person.roles : [] }
}

/** The members service: what they are to the organization has changed. They are nothing here until they sign in again, and are told anew, be it in the second of the last time. */
export const endSessionsOf = async (tenant: string, sub: string): Promise<void> =>
  holding(tenant, sub, (person, keep) => {
    const { membership: _then, ...told } = person?.told ?? {}
    // From once nobody else has them: whoever came in while this waited is out as well.
    return keep({ ...NOTHING, told, sessionsEndedAt: sql`clock_timestamp()` })
  })

/**
 * The id service: every session of theirs by an ID token from before then is
 * over. It says so of whoever signs out everywhere, and of whoever comes to a
 * position or leaves one, and not which of the two it was. So what they are is
 * over with that, unless they have signed in since, and said it anew.
 */
export const endSessions = async (tenant: string, { sub, before }: Parameters<FromId['endSessions']>[0]): Promise<void> =>
  holding(tenant, sub, (person, keep) => {
    // The release before keeps only when it wrote what they are, so it is the later of the two. That is a moment after they signed in: what ended them just between stays written, and nobody is here by it.
    const toldAt = Math.max(person?.told.membership ?? 0, person?.updatedAt.getTime() ?? 0)
    const later = Math.max(before.getTime(), person?.signedOutAt?.getTime() ?? 0)
    return keep({ ...(toldAt < before.getTime() ? NOTHING : {}), signedOutAt: new Date(later) })
  })

/** The id service: one sign-in is over, and the sessions from it. What they are stays, as they may be here in another browser. */
export const endSignIn = async (tenant: string, { sub, sid }: Parameters<FromId['endSignIn']>[0]): Promise<void> =>
  holding(tenant, sub, (person, keep) => {
    const now = Date.now()
    const still = Object.entries(person?.endedSignIns ?? {}).filter(([, until]) => until > now)
    return keep({ endedSignIns: { ...Object.fromEntries(still), [sid]: now + OUTLASTS_HOURS * 60 * 60 * 1000 } })
  })

/**
 * The id service: what somebody lets this service know is something else now.
 * Of who they are to the organization an event says no more than that they share
 * it no longer. A name that they no longer share stays, beside what they did here.
 */
export const changeClaims = async (tenant: string, { sub, at, newerThan }: ClaimsChange): Promise<void> =>
  holding(tenant, sub, async (person, keep) => {
    const { name, email, email_verified: verified, membership } = newerThan(lastTold(person))
    const told: Told = {
      ...(name === undefined ? {} : { name: at.getTime() }),
      ...(email === undefined && verified === undefined ? {} : { email: at.getTime() }),
      ...(membership === null ? { membership: at.getTime() } : {}),
    }
    if (Object.keys(told).length === 0) return
    await keep({ ...(typeof name === 'string' && name ? { name } : {}), ...(membership === null ? NOTHING : {}), told: { ...person?.told, ...told } })
  })

/** What to call whoever did something here, by their `sub`. */
export const namesOf = async (tenant: string, subs: Iterable<string>): Promise<Map<string, string>> => {
  const wanted = [...new Set(subs)]
  if (wanted.length === 0) return new Map()
  const found = await (await db()).select({ sub: people.sub, name: people.name }).from(people).where(and(eq(people.tenant, tenant), inArray(people.sub, wanted)))
  return new Map(found.flatMap(({ sub, name }) => (name ? [[sub, name]] : [])))
}
