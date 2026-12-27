import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import { isPreview } from './config.ts'
import { db } from './db.ts'
import { gates, type HeldFor } from './schema.ts'
import { onlySite } from './site.ts'

/**
 * How fast email goes out, and whether it does. Each provider counts what the
 * whole account sends, so what one process learns of it is for all of them:
 * it is kept in the database, by the database's own clock.
 */

const fromNow = (ms: number) => sql`now() + ${`${Math.ceil(ms)} milliseconds`}::interval`

/**
 * Take the next place in line for a provider, where that comes within `longestMs`,
 * and say how long until it does. Of a longer line it is only said how long that
 * is: a place taken by somebody who then goes away is one that nobody uses, and
 * enough of those would keep everybody waiting for good.
 */
export const placeInLine = async (name: string, perSecond: number, longestMs: number): Promise<{ isTaken: boolean; waitMs: number }> => {
  const gap = `${Math.ceil(1000 / perSecond)} milliseconds`
  const database = await db()
  const taken = await database.execute<{ wait: string }>(sql`
    insert into ${gates} (name, next_at) values (${name}, now() + ${gap}::interval)
    on conflict (name) do update set next_at = greatest(${gates.nextAt}, now()) + ${gap}::interval
      where ${gates.nextAt} is null or ${gates.nextAt} <= ${fromNow(longestMs)}
    returning extract(epoch from (next_at - ${gap}::interval - now())) * 1000 as wait`)
  if (taken.rows[0]) return { isTaken: true, waitMs: Math.max(0, Number(taken.rows[0].wait)) }
  const [line] = await database.select({ wait: sql<string>`extract(epoch from (${gates.nextAt} - now())) * 1000` }).from(gates).where(eq(gates.name, name))
  return { isTaken: false, waitMs: Math.max(0, Number(line?.wait ?? 0)) }
}

/** It said that they come too fast: nobody goes for a while, and then as before. */
export const slowDown = async (name: string, ms: number): Promise<void> => {
  await (await db())
    .insert(gates)
    .values({ name, nextAt: fromNow(ms) })
    .onConflictDoUpdate({ target: gates.name, set: { nextAt: sql`greatest(${gates.nextAt}, ${fromNow(ms)})` } })
}

/** Nothing gets through there, whatever it is: leave it for a while. */
export const hold = async (name: string, why: HeldFor, ms: number): Promise<void> => {
  await (await db())
    .insert(gates)
    .values({ name, heldFor: why, heldUntil: fromNow(ms), heldSince: sql`now()` })
    .onConflictDoUpdate({ target: gates.name, set: { heldFor: why, heldUntil: fromNow(ms), heldSince: sql`coalesce(${gates.heldSince}, now())` } })
}

/** Something got through. */
export const letThrough = async (names: readonly string[]): Promise<void> => {
  if (names.length > 0) await (await db()).update(gates).set({ heldFor: null, heldUntil: null, heldSince: null }).where(inArray(gates.name, [...names]))
}

export interface Held {
  name: string
  why: HeldFor
  /** How long nobody tries, in milliseconds: 0 once somebody may, though nothing has got through yet. */
  forMs: number
  sinceMs: number
}

/** Which of these nothing gets through, as far as anybody knows. */
export const heldAmong = async (names: readonly string[]): Promise<Held[]> => {
  if (names.length === 0) return []
  const rows = await (await db())
    .select({
      name: gates.name,
      why: gates.heldFor,
      forMs: sql<string>`greatest(0, extract(epoch from (${gates.heldUntil} - now())) * 1000)`,
      sinceMs: sql<string>`extract(epoch from (now() - ${gates.heldSince})) * 1000`,
    })
    .from(gates)
    .where(and(inArray(gates.name, [...names]), isNotNull(gates.heldFor)))
  return rows.map(({ name, why, forMs, sinceMs }) => ({ name, why: why!, forMs: Number(forMs), sinceMs: Number(sinceMs) }))
}

/*
 * Whose turn it is to work through what is due: one process at a time, so that
 * every page somebody opens does not start another. Two would do no harm, only
 * twice the asking: each email is taken by one of them. A deployment for one site
 * has turns of its own, as nobody else's would come to what is there, and so has
 * a preview.
 */

const turn = () => ['queue', isPreview() && 'preview', onlySite()].filter(Boolean).join(' ')
const TURN_MS = 60_000

export const takeTurn = async (): Promise<boolean> => {
  const { rows } = await (await db()).execute(sql`
    insert into ${gates} (name, held_until) values (${turn()}, ${fromNow(TURN_MS)})
    on conflict (name) do update set held_until = ${fromNow(TURN_MS)} where ${gates.heldUntil} is null or ${gates.heldUntil} < now()
    returning name`)
  return rows.length > 0
}
export const keepTurn = async (): Promise<void> => {
  await (await db()).update(gates).set({ heldUntil: fromNow(TURN_MS) }).where(eq(gates.name, turn()))
}
export const endTurn = async (): Promise<void> => {
  await (await db()).update(gates).set({ heldUntil: null }).where(eq(gates.name, turn()))
}
