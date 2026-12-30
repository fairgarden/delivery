import { importJWK } from 'jose'
import * as client from 'openid-client'
import { signingKey } from './client-keys.ts'
import { getConfig } from './config.ts'
import { stateFor } from './flow-state.ts'
import { logError } from './log.ts'
import type { Flow } from './session.ts'
import type { Site } from './site.ts'

/**
 * Signing in with the id service, as FAPI 2.0 has every client do it: what is
 * asked for goes ahead of the browser (PAR), signed for with a key only
 * this service has; and the code that comes back is exchanged with proof of holding
 * another (DPoP), PKCE as ever besides. Nothing the browser carries is of use
 * to anyone else, and this service shares no secret with the id service.
 *
 * It asks who someone is, so others see who sent what, and whether they are a
 * member and with which roles, by which the policy says who may. Each
 * site signs in with the id service's issuer for its own tenant, with that
 * site's keys.
 */

const discovered = new Map<string, Promise<client.ServerMetadata>>()

/** An http issuer is only ever local development. */
const locally = (issuer: string) => (issuer.startsWith('http:') ? [client.allowInsecureRequests] : [])

/** What a site's id service says of itself. */
export const serverMetadata = ({ issuer }: Pick<Site, 'issuer'>): Promise<client.ServerMetadata> => {
  const known = discovered.get(issuer)
  if (known) return known
  // A preview can be asked for any number of tenants.
  if (discovered.size > 200) discovered.clear()
  const found = client
    .discovery(new URL(issuer), getConfig().clientId, undefined, undefined, { execute: locally(issuer) })
    .then((configuration) => configuration.serverMetadata())
    .catch((error: unknown) => {
      discovered.delete(issuer)
      throw error
    })
  discovered.set(issuer, found)
  return found
}

/** This service as a client of a site's id service; `key` for asking it for anything. */
const configurationFor = async (site: Site, key?: client.ClientAuth): Promise<client.Configuration> => {
  const configuration = new client.Configuration(await serverMetadata(site), getConfig().clientId, undefined, key)
  for (const allow of locally(site.issuer)) allow(configuration)
  return configuration
}

const signed = async (site: Site): Promise<client.Configuration> => {
  // First, so that a key is only ever made for a site its id service answers for.
  await serverMetadata(site)
  const jwk = await signingKey(site.tenant)
  const key = (await importJWK(jwk, jwk.alg)) as CryptoKey
  return configurationFor(site, client.PrivateKeyJwt({ key, kid: jwk.kid }))
}

/**
 * Who they are and what to call them; and where the site has a members
 * service, which the id service asks on their behalf, whether they are one.
 */
const scopesOf = (metadata: client.ServerMetadata) => ['openid', 'email', 'profile', ...(saysWhoIsMember(metadata) ? ['membership'] : [])].join(' ')
const saysWhoIsMember = ({ scopes_supported: supported = [] }: client.ServerMetadata) => supported.includes('membership')

/** Whether there is anything here that says who the members are: until there is, nobody can come in. */
export const hasMembers = async (site: Pick<Site, 'issuer'>): Promise<boolean> => {
  try {
    return saysWhoIsMember(await serverMetadata(site))
  } catch {
    // It cannot be reached now, which says nothing of what there is.
    return true
  }
}

const callbackUrl = (site: Site) => `${site.url}/auth/callback`

/** How long somebody waits to be sent to the id service. */
const LONGEST_WAIT_MS = 10_000

/** What the id service says, or that it took longer than anybody waits. */
const within = async <T>(ms: number, asked: Promise<T>): Promise<T> => {
  let stop = () => {}
  const late = new Promise<never>((_, reject) => {
    const timer = setTimeout(() => reject(new Error(`The id service said nothing for ${ms / 1000} seconds`)), ms)
    stop = () => clearTimeout(timer)
  })
  try {
    return await Promise.race([asked, late])
  } finally {
    stop()
  }
}

/**
 * Where to send the browser to sign in for a page, and what to remember until
 * it is back. `consent` asks the person again what to share, for when they
 * declined something joining needs. It throws where the id service cannot be
 * reached.
 */
export const beginSignIn = (site: Site, page: string, { consent = false } = {}): Promise<{ url: URL; flow: Omit<Flow, 'tenant'> }> =>
  within(
    LONGEST_WAIT_MS,
    (async () => {
      const configuration = await signed(site)
      const verifier = client.randomPKCECodeVerifier()
      const flow: Omit<Flow, 'tenant'> = {
        verifier,
        state: stateFor(page, client.randomState()),
        nonce: client.randomNonce(),
        ...(consent ? { again: true } : {}),
      }
      const url = await client.buildAuthorizationUrlWithPAR(configuration, {
        redirect_uri: callbackUrl(site),
        scope: scopesOf(configuration.serverMetadata()),
        ...(consent ? { prompt: 'consent' } : {}),
        code_challenge: await client.calculatePKCECodeChallenge(verifier),
        code_challenge_method: 'S256',
        state: flow.state,
        nonce: flow.nonce,
      })
      return { url, flow }
    })()
  )

/**
 * Exchange the code the id service sent back for who signed in, and the
 * language they read, which is for the browser to go by rather than for the
 * session.
 */
export const completeSignIn = async (site: Site, search: string, flow: Flow) => {
  const configuration = await signed(site)
  // Rebuilt from the site's URL, so the redirect URI matches exactly
  // whatever proxy the request came through.
  const current = new URL(`${callbackUrl(site)}${search}`)
  const tokens = await client.authorizationCodeGrant(
    configuration,
    current,
    { pkceCodeVerifier: flow.verifier, expectedState: flow.state, expectedNonce: flow.nonce, idTokenExpected: true },
    undefined,
    // It only wants to know who it is, which the ID token says: the
    // access token is let go, and with it the key it was issued to.
    { DPoP: client.getDPoPHandle(configuration, await client.randomDPoPKeyPair('ES256')) }
  )
  const claims = tokens.claims()!
  const textIn = (value: unknown) => (typeof value === 'string' && value ? value : undefined)
  const emailVerified = claims.email_verified === true
  const membership = claims.membership as { status?: string; roles?: unknown } | undefined
  const member = ['active', 'probationary', 'organizer'].includes(membership?.status ?? '')
  return {
    session: {
      sub: claims.sub,
      // Only ever one they have proven is theirs, whatever the service sends.
      ...('email' in claims ? { email: (emailVerified && textIn(claims.email)) || null } : {}),
      emailVerified,
      name: textIn(claims.name) ?? null,
      idToken: tokens.id_token!,
    },
    /** One of the membership: not one who has lapsed, or is suspended. */
    member,
    /** What they have been assigned, in the words of whichever service does: positions and groups. */
    roles: member && Array.isArray(membership?.roles) ? membership.roles.filter((role): role is string => typeof role === 'string').slice(0, 50) : [],
    preferences: { locale: textIn(claims.locale) },
  }
}

/**
 * Where somebody is signed out of the id service as well, which is where they
 * stay: it says so, and nothing sends them from there to sign in again.
 * Undefined where nobody knows where that is just now.
 */
export const signOutUrl = async (site: Site, idToken: string | undefined): Promise<string | undefined> => {
  try {
    const configuration = await within(LONGEST_WAIT_MS, configurationFor(site))
    return client.buildEndSessionUrl(configuration, idToken ? { id_token_hint: idToken } : {}).href
  } catch (error) {
    logError('[delivery] somebody is signed out here, and not of the id service', error)
    return undefined
  }
}
