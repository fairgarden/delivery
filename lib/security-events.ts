import { decodeJwt } from 'jose'
import { atMost } from '@fairgarden/policy/delivery'
import { receiveEvent } from '@fairgarden/policy/signals'
import { failure } from './api.ts'
import { serverMetadata } from './auth.ts'
import { logError } from './log.ts'
import { changeClaims, endSessions, endSessionsOf, endSignIn } from './people.ts'
import { servicesOf } from './services.ts'
import { resolveSite, type Site } from './site.ts'

/**
 * `POST /api/v1alpha1/securityevents`: what is known here of somebody from
 * when they signed in has changed, or that is over. The contract is
 * `@fairgarden/policy`'s: see its `signals.ts`.
 *
 * - The members service says that what somebody is to the organization has
 *   changed. What they may do here is only known from when they signed in, so
 *   they do that again: somebody who is no longer the secretary has no business
 *   with other people's letters from that moment on.
 * - The id service says that every session of somebody is over, or those of one
 *   sign-in; or what they let this service know now. Whoever signed out there,
 *   or in another app, is signed out here.
 */
export const takeEvent = async (request: Request, segment: unknown): Promise<Response> => {
  const site = resolveSite(segment, request.headers)
  if (!site) return failure(404, 'NotFound', 'There is no such site.')
  const { tenant, issuer, url } = site
  try {
    return await receiveEvent(request, {
      audience: url,
      subjects: issuer,
      among: servicesOf(site).flatMap(({ name, url }) => (name === 'members' ? [url] : [])),
      revoke: (sub) => endSessionsOf(tenant, sub),
      id: (await saysItIsFrom(issuer, request))
        ? {
            jwks: await keysOf(site),
            endSessions: (ended) => endSessions(tenant, ended),
            endSignIn: (ended) => endSignIn(tenant, ended),
            changeClaims: (change) => changeClaims(tenant, change),
          }
        : undefined,
    })
  } catch (error) {
    logError('[delivery] an event could not be taken', error)
    return failure(503, 'ServiceUnavailable', 'It could not be taken just now. Send it again.')
  }
}

/** Whether an event says that it is from somebody, which `receiveEvent` is still to check: the id service is only asked for its keys where one is its own. */
const saysItIsFrom = async (issuer: string, request: Request): Promise<boolean> => {
  try {
    return decodeJwt(await atMost(request.clone(), 16 * 1024).text()).iss === issuer
  } catch {
    return false
  }
}

const keysOf = async (site: Site): Promise<string> => {
  const { jwks_uri: keys } = await serverMetadata(site)
  if (!keys) throw new Error('The id service does not say where its keys are')
  return keys
}
