import { importJWK, SignJWT } from 'jose'
import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, inArray, lt, lte, or, sql } from 'drizzle-orm'
import { API_VERSION } from './api.ts'
import { signingKey } from './client-keys.ts'
import { db } from './db.ts'
import type { Incoming, ListedIncoming } from './incoming.ts'
import { logError } from './log.ts'
import { deliveries, incoming, type Handoff } from './schema.ts'
import { digestOf, servicesOf, type Service } from './services.ts'
import { siteToDo, type Site } from './site.ts'

/**
 * Giving mail that came in to the app it is for: `POST
 * <app>/api/v1alpha1/incomingmessages`, with the message, signed with the key
 * this service signs in to the id service with. An app that has no such route
 * has no use for mail, and what was for it stays with whoever looks after
 * deliveries. One that was away is tried again; and each can ask for its own at
 * any time.
 *
 * Who wrote it is said by their account, where that is known, and by what they
 * call themselves: never by their address, which is the id service's to tell. An
 * app that answers names the message instead.
 */

export const TOKEN_TYPE = 'fg-incoming-message+jwt'
const PATIENCE_MS = 10_000
const AGAIN_AFTER_MS = [30_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000, 6 * 60 * 60_000, 12 * 60 * 60_000, 24 * 60 * 60_000]
const GIVEN_UP_AFTER_MS = 60_000

const named = (app: Pick<Service, 'name'>) => (each: Service) => each.name === app.name

/** What somebody calls themselves, where that is no address: some mail programs put one there, whole or in part of it. */
const nameIn = (name: string | null): string | undefined => (name && !/\S[@＠]\S|[@＠]\s*\S+\.\S/u.test(name) ? name : undefined)

/** A message as an app has it. In a list it is without what it says. */
export const asMessage = (site: Site, message: Incoming | ListedIncoming, answers?: { idempotencyKey: string | null; mailingId: string | null }) => ({
  apiVersion: API_VERSION,
  kind: 'IncomingMessage',
  metadata: { name: message.id, creationTimestamp: message.receivedAt.toISOString() },
  spec: {
    from: { ...(message.account ? { account: message.account } : {}), ...(nameIn(message.fromName) ? { name: message.fromName } : {}) },
    // Which of the app's own it is for, as the app named it when it wrote: the same whatever the organization's addresses look like.
    ...(message.mailbox ? { mailbox: message.mailbox } : {}),
    ...(message.subject ? { subject: message.subject } : {}),
    ...('html' in message ? { ...(message.html ? { html: message.html } : {}), ...(message.text ? { text: message.text } : {}) } : {}),
    files: message.files.map(({ name, type, size }, place) => ({ ...(name ? { name } : {}), contentType: type, size, url: `${site.url}/api/v1alpha1/incomingmessages/${message.id}/files/${place}` })),
    ...(message.deliveryId ? { inReplyTo: { delivery: message.deliveryId, ...(answers?.idempotencyKey ? { idempotencyKey: answers.idempotencyKey } : {}), ...(answers?.mailingId ? { mailing: answers.mailingId } : {}) } } : {}),
    // Its own mail server says it is not from whom it says; and nobody wrote it, but a program.
    forged: message.forged,
    automatic: message.automatic,
  },
})

/** The app's own name for what a message answers, or the mailing that was one of. */
const answersOf = async ({ tenant, deliveryId }: Pick<Incoming, 'tenant' | 'deliveryId'>) => {
  if (!deliveryId) return undefined
  const [found] = await (await db()).select({ idempotencyKey: deliveries.idempotencyKey, mailingId: deliveries.mailingId }).from(deliveries).where(and(eq(deliveries.tenant, tenant), eq(deliveries.id, deliveryId)))
  return found
}

/** What came of giving it to an app: whether that has it, has no use for it, or was not there. */
const give = async (site: Site, service: Service, message: Incoming): Promise<Exclude<Handoff, 'Failed'>> => {
  const body = JSON.stringify(asMessage(site, message, await answersOf(message)))
  const jwk = await signingKey(site.tenant)
  const token = await new SignJWT({ digest: digestOf(body) })
    .setProtectedHeader({ alg: jwk.alg, kid: jwk.kid, typ: TOKEN_TYPE })
    .setIssuer(site.url)
    .setAudience(service.url)
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime('60s')
    .sign(await importJWK(jwk, jwk.alg))
  const response = await fetch(`${service.url}/api/v1alpha1/incomingmessages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${token}` },
    body,
    signal: AbortSignal.timeout(PATIENCE_MS),
    redirect: 'error',
  })
  if (response.ok) return 'Taken'
  // It is not there, takes none, or wants nothing with this one. Anything else may pass.
  return [404, 405, 410, 422, 501].includes(response.status) ? 'NotTaken' : 'Waiting'
}

/** The same on every site this deployment serves that has any due. */
export const passOnAll = async (site: Site | undefined): Promise<void> => {
  const waiting = await (await db())
    .selectDistinct({ tenant: incoming.tenant })
    .from(incoming)
    .where(and(eq(incoming.handoff, 'Waiting'), lte(incoming.nextTryAt, new Date())))
  for (const { tenant } of waiting) {
    const at = siteToDo(site, tenant)
    if (!at) continue
    // A full hand may have left some.
    while ((await passOn(at)) === AT_ONCE);
  }
}

const AT_ONCE = 20

/** Give whatever is due on a site to the app it is for: each is seen to by one process. */
export const passOn = async (site: Site): Promise<number> => {
  const { tenant } = site
  const database = await db()
  const due = database
    .select({ id: incoming.id })
    .from(incoming)
    .where(and(eq(incoming.tenant, tenant), eq(incoming.handoff, 'Waiting'), lte(incoming.nextTryAt, new Date())))
    .orderBy(asc(incoming.nextTryAt))
    .limit(AT_ONCE)
    .for('update', { skipLocked: true })
  const taken = await database
    .update(incoming)
    .set({ nextTryAt: new Date(Date.now() + GIVEN_UP_AFTER_MS), tries: sql`${incoming.tries} + 1` })
    .where(and(eq(incoming.tenant, tenant), inArray(incoming.id, due)))
    .returning()
  const services = servicesOf(site)
  await Promise.all(
    taken.map(async (message) => {
      const which = and(eq(incoming.tenant, tenant), eq(incoming.id, message.id))
      const service = services.find((each) => !each.isId && named({ name: message.service ?? '' })(each))
      // The id service has no use for mail, and an address may be before no app's name: it is for whoever looks after deliveries.
      if (!service) return void (await database.update(incoming).set({ service: null, handoff: null, nextTryAt: null }).where(which))
      const came = await give(site, service, message).catch((error: unknown): Handoff => {
        logError(`[delivery] ${service.name} was not given a message`, error)
        return 'Waiting'
      })
      const wait = AGAIN_AFTER_MS[message.tries - 1]
      const handoff = came === 'Waiting' && wait === undefined ? 'Failed' : came
      await database
        .update(incoming)
        .set({ handoff, nextTryAt: handoff === 'Waiting' ? new Date(Date.now() + wait) : null })
        .where(which)
    })
  )
  return taken.length
}

/** Whoever looks after deliveries says which app a message is for. Not one with a virus, of which there is nothing to give. */
export const passTo = async (site: Site, id: string, name: string): Promise<boolean> => {
  if (!servicesOf(site).some((each) => !each.isId && each.name === name)) return false
  const done = await (await db())
    .update(incoming)
    .set({ service: name, handoff: 'Waiting', tries: 0, nextTryAt: new Date() })
    .where(and(eq(incoming.tenant, site.tenant), eq(incoming.id, id), eq(incoming.infected, false)))
    .returning({ id: incoming.id })
  return done.length > 0
}

/*
 * The same, for an app that asks.
 */

const PAGE = 50

/** What is for an app, the latest first, and where the next page of it starts. */
export const messagesFor = async (site: Site, service: string, after?: string) => {
  const database = await db()
  const own = and(eq(incoming.tenant, site.tenant), eq(incoming.service, service))
  const [from] = after ? await database.select({ at: incoming.receivedAt, id: incoming.id }).from(incoming).where(and(own, eq(incoming.id, after))) : []
  const found = await database
    .select()
    .from(incoming)
    .where(and(own, ...(from ? [or(lt(incoming.receivedAt, from.at), and(eq(incoming.receivedAt, from.at), lt(incoming.id, from.id)))] : [])))
    .orderBy(desc(incoming.receivedAt), desc(incoming.id))
    .limit(PAGE + 1)
  const items = found.slice(0, PAGE)
  return {
    apiVersion: API_VERSION,
    kind: 'IncomingMessageList',
    metadata: found.length > PAGE ? { continue: items[PAGE - 1].id } : {},
    items: items.map(({ html: _html, text: _text, ...message }) => asMessage(site, message)),
  }
}

/** One that is for an app; having asked for it, it has it. */
export const messageFor = async (site: Site, service: string, id: string) => {
  const database = await db()
  const which = and(eq(incoming.tenant, site.tenant), eq(incoming.service, service), eq(incoming.id, id))
  const [message] = await database.select().from(incoming).where(which)
  if (!message) return undefined
  if (message.handoff !== 'Taken') await database.update(incoming).set({ handoff: 'Taken', nextTryAt: null }).where(which)
  return asMessage(site, message, await answersOf(message))
}
