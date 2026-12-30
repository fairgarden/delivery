import { and, eq } from 'drizzle-orm'
import { vi } from 'vitest'

/**
 * The service, told something else by its environment: it reads that once, so
 * each has every module anew. The database stays, as it does over a deploy.
 */
export const fresh = async (told: Record<string, string | undefined> = {}) => {
  for (const [name, value] of Object.entries(told)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  vi.resetModules()
  const [api, incoming, handoff, deliveries, addressNow, schema, database, keys, site, email, mailings, queue, opens, preferences, unsubscribe, settings, digests, together, gates, files, preview, scheduled] = await Promise.all([
    import('@fairgarden/delivery/lib/deliveries-api'),
    import('@fairgarden/delivery/lib/incoming'),
    import('@fairgarden/delivery/lib/handoff'),
    import('@fairgarden/delivery/lib/deliveries'),
    import('@fairgarden/delivery/lib/address-now'),
    import('@fairgarden/delivery/lib/schema'),
    import('@fairgarden/delivery/lib/db'),
    import('@fairgarden/delivery/lib/client-keys'),
    import('@fairgarden/delivery/lib/site'),
    import('@fairgarden/delivery/lib/email'),
    import('@fairgarden/delivery/lib/mailings'),
    import('@fairgarden/delivery/lib/queue'),
    import('@fairgarden/delivery/lib/opens'),
    import('@fairgarden/delivery/lib/preferences'),
    import('@fairgarden/delivery/lib/unsubscribe'),
    import('@fairgarden/delivery/lib/settings'),
    import('@fairgarden/delivery/lib/digests'),
    import('@fairgarden/delivery/lib/together'),
    import('@fairgarden/delivery/lib/gates'),
    import('@fairgarden/delivery/lib/files'),
    import('@fairgarden/delivery/lib/preview'),
    import('@fairgarden/delivery/lib/scheduled'),
  ])
  const siteOf = (tenant: string) => site.resolveSite(`host~${tenant}`, new Headers({ host: tenant }))!
  return {
    ...api,
    ...incoming,
    ...handoff,
    ...deliveries,
    ...addressNow,
    ...email,
    ...mailings,
    ...queue,
    ...opens,
    ...preferences,
    ...settings,
    ...together,
    ...preview,
    ...scheduled,
    unsubscribe,
    gates,
    files,
    schema,
    siteToDo: site.siteToDo,
    resolveSite: site.resolveSite,
    /** What a schedule has done, for whichever site it calls: what is due, and none of what is due soon unless a test waits for that. */
    work: (tenant: string, how: Parameters<typeof queue.workThrough>[2] = { waitsFor: 0 }) => queue.workThrough(siteOf(tenant), async () => 'The 11th Street Garden', how),
    /** Have every digest written that is due, and sent no further. */
    gather: (tenant: string) => digests.gatherDue(siteOf(tenant), async () => 'The 11th Street Garden'),
    letGoOfLate: digests.letGoOfLate,
    siteOf,
    publishedKeys: keys.publishedKeys,
    db: database.db,
    /** What is in the mock mailbox, the first sent first. */
    mailbox: async () => (await database.db()).select().from(schema.mockMessages).orderBy(schema.mockMessages.createdAt),
    messages: async (tenant: string) => (await database.db()).select().from(schema.incoming).where(eq(schema.incoming.tenant, tenant)).orderBy(schema.incoming.receivedAt),
    delivery: async (tenant: string, id: string) => (await (await database.db()).select().from(schema.deliveries).where(and(eq(schema.deliveries.tenant, tenant), eq(schema.deliveries.id, id))))[0],
  }
}
export type Service = Awaited<ReturnType<typeof fresh>>
