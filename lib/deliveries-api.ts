import { after } from 'next/server'
import { TooLargeError } from '@fairgarden/policy/delivery'
import type { z } from 'zod'
import { API_VERSION, DeliveryRequest, failure, MailingChange, MailingRequest, NO_STORE, wrongWith } from './api.ts'
import { NotCensored } from './censor.ts'
import { accept, asObject, findDelivery, letGoOfOver, NoSuchMessage, NotTheSame, sweep } from './deliveries.ts'
import { isPreview } from './config.ts'
import { gatherDue, letGoOfLate } from './digests.ts'
import { messageFor, messagesFor, passOnAll } from './handoff.ts'
import { catchUp, fileOf } from './incoming.ts'
import { logError } from './log.ts'
import { acceptMailing, deliveriesOf, mailingAsObject, NotFilled } from './mailings.ts'
import { hasten } from './preferences.ts'
import { NotProven } from './proofs.ts'
import { sendNow, workThrough, WORKS_FOR_MS } from './queue.ts'
import { changeTime, NotThen, NotTold, NotWaiting, takeBack } from './scheduled.ts'
import { readSigned, type Service } from './services.ts'
import { toKeep } from './shown.ts'
import { brandOf } from './site-brand.ts'
import { resolveSite, type Site } from './site.ts'

/**
 * `POST /api/v1alpha1/deliveries`: an app that has something for somebody.
 * And `GET /api/v1alpha1/deliveries/{name}`: the same app, asking what became
 * of it. The same for many people at once is at `/api/v1alpha1/mailings`, where
 * one can also be given another time, or taken back; and mail that came in for
 * an app at `/api/v1alpha1/incomingmessages`. See `services.ts` for how each
 * proves which it is.
 */

/** What email from a site is signed with: the site's own name. */
const nameOf = async (site: Site): Promise<string> => (await brandOf(site, { tenant: site.segment }))?.name ?? site.tenant

/** Often enough that mail nobody was told of is late by minutes, and seldom enough that the bucket is not read for every page. */
const LOOK_EVERY_MS = 5 * 60_000
let lookedAt = 0
const lookForMail = async (): Promise<void> => {
  if (Date.now() - lookedAt < LOOK_EVERY_MS) return
  lookedAt = Date.now()
  await catchUp()
}

/** What is due, on every site this deployment serves, once whoever asked has their answer: see `queue.ts`. */
export const seeToTheRest = (site: Site | undefined): void =>
  after(async () => {
    // Each by itself: that the bucket cannot be read keeps no letter from going out, nor do many letters keep mail from coming in.
    const each = async (what: () => Promise<unknown>) => what().catch((error: unknown) => logError('[delivery] what was due could not be done', error))
    await Promise.all([
      each(async () => {
        // First what is due to be put together, which then goes with the rest: in the time there is for both.
        const until = Date.now() + WORKS_FOR_MS
        const gather = () => each(() => gatherDue(site, nameOf, { worksFor: Math.min(WORKS_FOR_MS / 3, until - Date.now()) }))
        await gather()
        await each(letGoOfLate)
        await workThrough(site, nameOf, { worksFor: until - Date.now(), whenPutBack: gather })
      }),
      each(letGoOfOver),
      // What comes in is no preview's either: that would take it from under the site, and have it go to apps that are being worked on.
      ...(!isPreview()
        ? [
            each(async () => {
              await each(lookForMail)
              await passOnAll(site)
            }),
          ]
        : []),
      each(sweep),
    ])
  })

/** Every digest there is something for, written and sent before this is done: where email goes no further than the mailbox here. */
export const sendDigestsNow = async (site: Site): Promise<void> => {
  await hasten(site.tenant)
  const gather = () => gatherDue(site, nameOf)
  await gather()
  await workThrough(site, nameOf, { whenPutBack: gather })
}

/**
 * `/api/webhooks/due`: has whatever is due done, on every site there is. It is
 * what a schedule calls every few minutes, so that nothing waits for somebody
 * to come by. Who asks is nothing to it: it is told nothing, nothing is done
 * sooner than its time, and one that is at it already is enough. Nor does it
 * matter which site it is called at, or that it is called at none.
 */
export const doWhatIsDue = (request: Request, segment: unknown): Response => {
  seeToTheRest(resolveSite(segment, request.headers))
  return new Response(null, { status: 202 })
}

const nothing = () => failure(404, 'NotFound', 'This app has nothing by that name here.')

const unknown = () => failure(401, 'Unauthorized', 'This is for the apps this site knows, each of which signs its request with the key it signs in to the id service with.')

/** Something an app has for people, by what it is: read, checked against that, and taken. */
const taking = async <Schema extends z.ZodType>(request: Request, segment: unknown, what: Schema, take: (site: Site, service: Service, asked: z.infer<Schema>) => Promise<Response>): Promise<Response> => {
  const site = resolveSite(segment, request.headers)
  if (!site) return failure(404, 'NotFound', 'There is no such site.')
  try {
    const signed = await readSigned(site, request)
    if (!signed) return unknown()
    let body: unknown
    try {
      body = JSON.parse(signed.body)
    } catch {
      return failure(400, 'BadRequest', 'Send it as JSON.')
    }
    const { data, error } = what.safeParse(body)
    if (error) return failure(422, 'Invalid', wrongWith(error))
    return await take(site, signed.service, data)
  } catch (error) {
    if (error instanceof TooLargeError) return failure(413, 'RequestEntityTooLarge', 'That is more than can be sent.')
    if (error instanceof NotCensored || error instanceof NotFilled || error instanceof NotProven || error instanceof NotThen) return failure(422, 'Invalid', `${error.field}: ${error.message}`)
    if (error instanceof NoSuchMessage) return failure(422, 'Invalid', 'spec.recipient.message: this app was given no such message, or it does not say where an answer goes.')
    if (error instanceof NotTheSame) return failure(409, 'Conflict', 'spec.idempotencyKey: something else was sent with this one.')
    if (error instanceof NotWaiting) return failure(409, 'Conflict', 'spec.sendAt: it waits for its time no more. It went at once, has gone, or was taken back.')
    logError('[delivery] a request could not be taken', error)
    return failure(500, 'InternalError', 'Something went wrong.')
  }
}

/** How it stands now, at the address it can be asked after. */
const taken = (site: Site, path: string, now: unknown, isNew: boolean): Response =>
  Response.json(now, { status: isNew ? 201 : 200, headers: { ...NO_STORE, location: `${site.url}/api/v1alpha1/${path}` } })

export const takeRequest = (request: Request, segment: unknown): Promise<Response> =>
  taking(request, segment, DeliveryRequest, async (site, service, { spec }) => {
    if (spec.recipient.email && !service.isId) return failure(403, 'Forbidden', 'spec.recipient.email: only the id service may name an address. Say whose account it is for.')
    if (!spec.recipient.account && spec.method !== 'Email') return failure(422, 'Invalid', 'spec.recipient.account: anything but an email goes to somebody with an account.')
    const { delivery, isNew } = await accept(site, service, spec)
    // While they wait: a code to sign in with is wanted now, and the app is told whether it went. Not news, of which it is told nothing: how long this took would say who has it at once.
    if (isNew && spec.category !== 'CanWait') await sendNow(site, await nameOf(site), delivery.id)
    const now = (await findDelivery(site.tenant, delivery.id))!
    seeToTheRest(site)
    return taken(site, `deliveries/${delivery.id}`, asObject(now, API_VERSION), isNew)
  })

/** Many at once, which the app is not kept waiting for: it is told that they are kept, and asks what became of them. */
export const takeMailing = (request: Request, segment: unknown): Promise<Response> =>
  taking(request, segment, MailingRequest, async (site, service, { spec }) => {
    const { id, isNew } = await acceptMailing(site, service, spec)
    seeToTheRest(site)
    return taken(site, `mailings/${id}`, await mailingAsObject(site.tenant, id, service.name), isNew)
  })

/** Another time for one that waits for its own, and nothing else. What is signed is what comes, so it says itself which mailing it is. */
export const changeMailing = (request: Request, segment: unknown, name: string): Promise<Response> =>
  taking(request, segment, MailingChange, async (site, service, { metadata, spec }) => {
    if (metadata.name !== name) return failure(422, 'Invalid', 'metadata.name: it is not the mailing in the address.')
    if (!(await changeTime(site.tenant, name, service.name, spec.sendAt))) return nothing()
    seeToTheRest(site)
    return Response.json(await mailingAsObject(site.tenant, name, service.name), { headers: NO_STORE })
  })

/** What an app asks for of its own, by what comes after `/api/v1alpha1/`, which is what it signs. */
const answering = async (request: Request, segment: unknown, about: string, answer: (site: Site, service: string) => Promise<unknown>): Promise<Response> => {
  const site = resolveSite(segment, request.headers)
  if (!site) return failure(404, 'NotFound', 'There is no such site.')
  try {
    const signed = await readSigned(site, request, about)
    if (!signed) return unknown()
    // Its own alone: what other apps send people, and are sent, is nothing to it.
    const found = await answer(site, signed.service.name)
    if (found === undefined) return nothing()
    return found instanceof Response ? found : Response.json(found, { headers: NO_STORE })
  } catch (error) {
    if (error instanceof NotTold) return failure(422, 'Invalid', `${error.field}: ${error.message}`)
    logError('[delivery] a request could not be answered', error)
    return failure(500, 'InternalError', 'Something went wrong.')
  }
}

export const describeRequest = (request: Request, segment: unknown, name: string): Promise<Response> =>
  answering(request, segment, `deliveries/${name}`, async (site, service) => {
    const found = await findDelivery(site.tenant, name, service)
    return found && asObject(found, API_VERSION)
  })

export const describeMailing = (request: Request, segment: unknown, name: string): Promise<Response> =>
  answering(request, segment, `mailings/${name}`, (site, service) => mailingAsObject(site.tenant, name, service))

/** What has not gone, taken back. It has no body to sign, so what is signed says what is to be done: a token to read one is no good for this. */
export const takeBackMailing = (request: Request, segment: unknown, name: string): Promise<Response> =>
  answering(request, segment, `DELETE mailings/${name}`, (site, service) => takeBack(site.tenant, name, service))

export const describeMailingDeliveries = (request: Request, segment: unknown, name: string): Promise<Response> => {
  const after = new URL(request.url).searchParams.get('continue') ?? undefined
  return answering(request, segment, `mailings/${name}/deliveries`, (site, service) => deliveriesOf(site.tenant, name, service, after))
}

/*
 * Mail that came in, for the app it is for: see `handoff.ts`.
 */

export const listMessages = (request: Request, segment: unknown): Promise<Response> => {
  const after = new URL(request.url).searchParams.get('continue') ?? undefined
  return answering(request, segment, 'incomingmessages', (site, service) => messagesFor(site, service, after))
}

export const readMessage = (request: Request, segment: unknown, name: string): Promise<Response> => answering(request, segment, `incomingmessages/${name}`, (site, service) => messageFor(site, service, name))

/** What came with one, whatever it says it is: never for a browser to show. */
export const readMessageFile = (request: Request, segment: unknown, name: string, place: string): Promise<Response> =>
  answering(request, segment, `incomingmessages/${name}/files/${place}`, async (site, service) => {
    if (!/^\d{1,3}$/.test(place) || !(await messageFor(site, service, name))) return undefined
    const file = await fileOf(site.tenant, name, Number(place))
    return file && toKeep(file.name ?? place, file.content)
  })
