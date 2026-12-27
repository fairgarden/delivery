import { and, arrayContains, count, desc, eq, isNotNull, max, sql } from 'drizzle-orm'
import { db } from './db.ts'
import { LISTED, onItsOwn, type Listed } from './deliveries.ts'
import { countsWhere, mailingsWhere, type Counts, type ListedMailing } from './mailings.ts'
import { deliveries, mailings } from './schema.ts'

/**
 * What belongs together, as its apps say: a campaign is what something is a
 * part of, and a tag is what kind of thing it is. Any app may name the same
 * one, as what an organization is doing is seldom one app's. They are for
 * whoever looks after deliveries, and in nothing that anybody is sent.
 */

export type By = 'campaign' | 'tag'

const has = (table: typeof deliveries | typeof mailings, by: By, name: string) => (by === 'campaign' ? eq(table.campaign, name) : arrayContains(table.tags, [name]))

export interface Named {
  name: string
  total: number
  latest: Date
}

/** More than anybody reads down a page. */
const MOST = 200

/** Every campaign there is, the latest first, and every tag, by its name. */
export const listedTogether = async (tenant: string): Promise<{ campaigns: Named[]; tags: Named[] }> => {
  const database = await db()
  const latest = max(deliveries.createdAt)
  const tagged = database.select({ tag: sql<string>`unnest(${deliveries.tags})`.as('tag'), createdAt: deliveries.createdAt }).from(deliveries).where(eq(deliveries.tenant, tenant)).as('tagged')
  const [campaigns, tags] = await Promise.all([
    database
      .select({ name: deliveries.campaign, total: count(), latest })
      .from(deliveries)
      .where(and(eq(deliveries.tenant, tenant), isNotNull(deliveries.campaign)))
      .groupBy(deliveries.campaign)
      .orderBy(desc(latest))
      .limit(MOST),
    database.select({ name: tagged.tag, total: count(), latest: max(tagged.createdAt) }).from(tagged).groupBy(tagged.tag).orderBy(tagged.tag).limit(MOST),
  ])
  return { campaigns: campaigns as Named[], tags: tags as Named[] }
}

/** Whether there are any, for whether to have a page of them. */
export const isAnyTogether = async (tenant: string): Promise<boolean> => {
  const [one] = await (await db())
    .select({ one: sql`1` })
    .from(deliveries)
    .where(and(eq(deliveries.tenant, tenant), sql`(${deliveries.campaign} is not null or ${deliveries.tags} <> '{}')`))
    .limit(1)
  return one !== undefined
}

/** Everything in one: how much of it arrived, and each thing, where one mailing is one thing however many people it is for. */
export const findTogether = async (tenant: string, by: By, name: string, { limit, offset }: { limit: number; offset: number }): Promise<{ counts: Counts; letters: ListedMailing[]; single: Listed[] }> => {
  const [counts, letters, single] = await Promise.all([
    countsWhere(tenant, has(deliveries, by, name)),
    mailingsWhere(tenant, has(mailings, by, name)),
    (await db())
      .select(LISTED)
      .from(deliveries)
      .where(and(eq(deliveries.tenant, tenant), has(deliveries, by, name), onItsOwn))
      .orderBy(desc(deliveries.createdAt), desc(deliveries.id))
      .limit(limit)
      .offset(offset),
  ])
  return { counts, letters, single }
}

/** How many of those are to one person alone, for the pages there are of them. */
export const countSingle = async (tenant: string, by: By, name: string): Promise<number> => (await db()).$count(deliveries, and(eq(deliveries.tenant, tenant), has(deliveries, by, name), onItsOwn))
