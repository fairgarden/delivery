import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose'
import { createHash } from 'node:crypto'
import { atMost, claimedIssuer } from '@fairgarden/policy/delivery'
import { serverMetadata } from './auth.ts'
import { env, ID_PACKAGE, mountedApps, publicUrl, trimSlash } from './config.ts'
import { db } from './db.ts'
import { replays } from './schema.ts'
import { appUrl, type Site } from './site.ts'

/**
 * The apps that have something sent here, and how each proves which it is.
 *
 * An app signs every request with the key it signs in to the id service with,
 * whose other half it publishes at `/auth/jwks`: none shares a secret with
 * this one. The token is for this site and this body alone, and good once.
 *
 * Which apps there are is for whoever deploys this to say: those a monolith
 * mounts beside it that sign in with the id service, and any that
 * `FG_DELIVERY_SERVICE_<NAME>_URL` names. The id service is always one, and is
 * the only one that may name an email address: it keeps them, and any other
 * says whose account it is.
 */

export interface Service {
  /** `members`: what it is called to the id service. */
  name: string
  /** Its URL for this site, which is who signs. */
  url: string
  /** Whether it is the id service. */
  isId: boolean
}

const NAMED = /^FG_DELIVERY_SERVICE_([A-Z0-9_]+)_URL$/

const variableOf = (name: string) => name.toUpperCase().replaceAll('-', '_')

export const servicesOf = (site: Site, source: Record<string, string | undefined> = process.env): Service[] => {
  const found = new Map<string, Service>()
  for (const [pkg, app] of Object.entries(mountedApps())) {
    const client = app.fairgarden?.idClient
    if (!client || pkg === '@fairgarden/delivery') continue
    const name = client.clientId ?? app.mount.replace(/^\//, '')
    if (!name || pkg === ID_PACKAGE) continue
    const url = site.single ? `${trimSlash(env(`FG_${variableOf(name)}_URL`) ?? publicUrl())}${app.mount}` : appUrl(site, app.mount, app.tenant === true)
    found.set(name, { name, url, isId: false })
  }
  for (const [variable, value] of Object.entries(source)) {
    const name = NAMED.exec(variable)?.[1]?.toLowerCase().replaceAll('_', '-')
    // The id service is where people sign in from here, and no variable says another is it.
    if (!name || name === 'id' || !value?.trim()) continue
    const url = trimSlash(value.trim().replaceAll('{tenant}', site.tenant))
    if (URL.canParse(url)) found.set(name, { name, url, isId: false })
    else console.warn(`[delivery] ${variable} is not a whole URL: nothing ${name} sends is taken.`)
  }
  return [{ name: 'id', url: site.issuer, isId: true }, ...found.values()]
}

/** What the header of its token says, so that one for anything else is of no use here. */
export const REQUEST_TOKEN_TYPE = 'fg-delivery+jwt'

const keys = new Map<string, ReturnType<typeof createRemoteJWKSet>>()
export const keysOf = async (site: Site, { url, isId }: Service) => {
  const at = isId ? (await serverMetadata(site)).jwks_uri! : `${url}/auth/jwks`
  if (!keys.has(at)) {
    if (keys.size > 200) keys.clear()
    keys.set(at, createRemoteJWKSet(new URL(at), { cacheMaxAge: 60_000 }))
  }
  return keys.get(at)!
}

export const digestOf = (body: string | Uint8Array): string => createHash('sha256').update(body).digest('base64url')

/** How many seconds an app's clock may be ahead of this one's, or behind it. */
const CLOCKS_APART = 5

/** What goes with a letter, in base64, and the letter itself, twice: more than `DeliverySpec` takes. */
const MOST_BYTES = 24 * 1024 * 1024

/**
 * Which app a request is from, and its body as that app signed it; or, for one
 * that has none, what it is `about`, which the app signs in its place: what
 * comes after `/api/v1alpha1/` in the address, with `DELETE` before it for one
 * that takes something back.
 * Undefined for anybody else, and for a request that was made before. Throws
 * `TooLargeError`.
 */
export const readSigned = async (site: Site, request: Request, about?: string): Promise<{ service: Service; body: string } | undefined> => {
  const token = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]
  const issuer = claimedIssuer(request)
  const service = servicesOf(site).find(({ url }) => url === issuer)
  if (!token || !service) return undefined
  const body = about ?? (await atMost(request, MOST_BYTES).text())
  let payload: JWTPayload
  try {
    ;({ payload } = await jwtVerify(token, await keysOf(site, service), { issuer: service.url, audience: site.url, typ: REQUEST_TOKEN_TYPE, maxTokenAge: '2m', clockTolerance: CLOCKS_APART, requiredClaims: ['jti', 'exp', 'digest'] }))
  } catch {
    return undefined
  }
  // What it signed is what came: a token for one delivery says nothing of another.
  if (payload.digest !== digestOf(body)) return undefined
  // For as long as it would be taken, which is that much longer than it says.
  const [first] = await (await db())
    .insert(replays)
    .values({ tenant: site.tenant, id: `${service.url} ${payload.jti}`, expiresAt: new Date((payload.exp! + CLOCKS_APART) * 1000) })
    .onConflictDoNothing()
    .returning({ id: replays.id })
  return first ? { service, body } : undefined
}
