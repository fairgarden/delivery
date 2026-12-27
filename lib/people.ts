import { and, eq, inArray, sql } from 'drizzle-orm'
import { db } from './db.ts'
import { people } from './schema.ts'
import type { Session } from './session.ts'

/**
 * Who has signed in here, and what the members service said they are when they
 * did: which roles they have, by which the policy says whether they look after
 * deliveries (see `policy.ts`). Nobody is given a role here.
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

/** Keep who signed in. Of somebody who is no member nothing is kept; of one who was, only that they are not any more. */
export const rememberSignIn = async (
  tenant: string,
  { sub, email, emailVerified, name, member, roles }: Pick<Session, 'sub' | 'email' | 'emailVerified' | 'name'> & { member: boolean; roles: string[] }
): Promise<void> => {
  const database = await db()
  if (!member) {
    await database.update(people).set({ member, roles: [], updatedAt: sql`now()` }).where(and(eq(people.tenant, tenant), eq(people.sub, sub)))
    return
  }
  const known = { email: (emailVerified && email) || null, name, member, roles }
  await database
    .insert(people)
    .values({ tenant, sub, ...known })
    .onConflictDoUpdate({ target: [people.tenant, people.sub], set: { ...known, updatedAt: sql`now()` } })
}

/** Whether they were a member when they last signed in, in this browser or another; and since when a session has to be. */
export const readsHere = async (tenant: string, sub: string): Promise<{ reads: boolean; since?: Date }> => {
  const [person] = await (await db())
    .select({ member: people.member, since: people.sessionsEndedAt })
    .from(people)
    .where(and(eq(people.tenant, tenant), eq(people.sub, sub)))
  return { reads: person?.member === true, ...(person?.since ? { since: person.since } : {}) }
}

export const standingOf = async (tenant: string, sub: string): Promise<Standing> => {
  const [person] = await (await db()).select().from(people).where(and(eq(people.tenant, tenant), eq(people.sub, sub)))
  return { sub, member: person?.member === true, roles: person?.member ? person.roles : [] }
}

/** What they are to the organization has changed: they are nothing here until they sign in again, and are told anew. */
export const endSessionsOf = async (tenant: string, sub: string): Promise<void> => {
  await (await db())
    .update(people)
    .set({ sessionsEndedAt: sql`now()`, member: false, roles: [], updatedAt: sql`now()` })
    .where(and(eq(people.tenant, tenant), eq(people.sub, sub)))
}

/** What to call whoever did something here, by their `sub`. */
export const namesOf = async (tenant: string, subs: Iterable<string>): Promise<Map<string, string>> => {
  const wanted = [...new Set(subs)]
  if (wanted.length === 0) return new Map()
  const found = await (await db()).select({ sub: people.sub, name: people.name }).from(people).where(and(eq(people.tenant, tenant), inArray(people.sub, wanted)))
  return new Map(found.flatMap(({ sub, name }) => (name ? [[sub, name]] : [])))
}
