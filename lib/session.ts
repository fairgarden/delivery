import { EncryptJWT, jwtDecrypt, type JWTPayload } from 'jose'
import { cookies } from 'next/headers'
import { getConfig } from './config.ts'
import { FLOW_MINUTES, isOwnPath, WHEN } from './flow-state.ts'
import { asOfNow, SESSION_HOURS } from './people.ts'
import type { Site } from './site.ts'

/**
 * This service's session, and the state of a sign-in in progress, each kept in
 * an encrypted cookie: nothing about a session is stored server side, but that
 * it is over before its time (see `people.ts`). Each names the tenant it was
 * made on, and is scoped to that site's path, so a session on one site is never
 * taken for one on another — on a preview, where every tenant shares an origin,
 * least of all.
 */

const SESSION_COOKIE = 'fg_delivery_session'
const WANTED_COOKIE = 'fg_delivery_wanted'
/** Each tab that signs in has a cookie of its own, by the start of the `state` it is sent out with. */
const FLOW = 'fg_delivery_flow_'
/** That somebody came back signed in, a moment ago. It is no secret, and says nothing else. */
const CAME = 'fg_delivery_came'

/** What `knownSession` hands on has the name and the address as they are now; the cookie, as they were at the sign-in. */
export interface Session {
  /** The site it was made on: a tenant's hostname. */
  tenant: string
  sub: string
  /** Null when they have not verified it yet, and missing when they did not share it. */
  email?: string | null
  emailVerified: boolean
  name: string | null
  /** Sent back to the id service when signing out, to say who. It says as well which sign-in there this is from, and when that was. */
  idToken: string
  /** When it began, by this database's clock, in milliseconds: from before the code it came from was exchanged. */
  at?: number
}

/** A sign-in under way in one tab. The page it is for is in its `state`: see `stateFor`. */
export interface Flow {
  tenant: string
  verifier: string
  state: string
  nonce: string
  /** Somebody who was told they are no member, having that looked at again. */
  again?: boolean
}

/** The page somebody came for who turned out to be no member, or whose sign-in came to nothing: where to take them once they are let in. */
export interface Wanted {
  tenant: string
  /** Whose it is: another account in the same browser came for nothing. Missing where signing in did not work, and nobody knows who that was. */
  sub?: string
  page: string
  /** When they last had it looked at again, and were still not one, in milliseconds. */
  checkedAt?: number
}

const seal = (payload: JWTPayload, expires: string) =>
  new EncryptJWT(payload)
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setIssuedAt()
    .setExpirationTime(expires)
    .encrypt(getConfig().sessionKeys[0])

// Sealed with the newest key; opened with whichever still works, so a cookie
// sealed before a rotation outlives it.
const open = async <T>(value: string | undefined): Promise<T | undefined> => {
  if (!value) return undefined
  for (const key of getConfig().sessionKeys) {
    try {
      const { payload } = await jwtDecrypt(value, key)
      return payload as T
    } catch {
      // not this key, or not a cookie of ours
    }
  }
  return undefined
}

// Only this site's own paths: inside a monolith the other apps share the
// origin, and on a preview every tenant does.
const cookiePath = (site: Site) => site.basePath || '/'

const cookieOptions = (site: Site) => ({
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: site.url.startsWith('https:'),
  path: cookiePath(site),
})

/**
 * Who signed in on this site, whether or not they are a member and it still
 * counts: for signing them out. A session made on another site is none.
 */
export const signedIn = async (site: Site): Promise<Session | undefined> => {
  const session = await open<Session>((await cookies()).get(SESSION_COOKIE)?.value)
  return session?.tenant === site.tenant ? session : undefined
}

export interface Known {
  /** The session of somebody who may use this. */
  session?: Session
  /** Somebody who signed in and may not, to be told so. */
  outsider?: Session
  /** There is one, and it is over: whoever has it is nobody until they sign in again. */
  over?: true
}

/**
 * Who signed in, and whether this is for them. It is asked each time, so one
 * who is no longer a member as they sign in again is out everywhere; and one
 * whose session was ended meanwhile is nobody until they do.
 */
export const knownSession = async (site: Site): Promise<Known> => {
  const session = await signedIn(site)
  if (!session) return {}
  const { over, reads, ...now } = await asOfNow(session)
  if (over) return { over }
  return reads ? { session: { ...session, ...now } } : { outsider: { ...session, ...now } }
}

/**
 * The session on this site of a member. Everything here goes by this one, and
 * so is closed to anybody else: anyone at all can have an account with the id
 * service. Which members it is open to is the policy's to say: see
 * `policy.ts`.
 */
export const currentSession = async (site: Site): Promise<Session | undefined> => (await knownSession(site)).session

export const startSession = async (site: Site, session: Omit<Session, 'tenant'>) => {
  ;(await cookies()).set(
    SESSION_COOKIE,
    await seal({ ...session, tenant: site.tenant }, `${SESSION_HOURS}h`),
    { ...cookieOptions(site), maxAge: SESSION_HOURS * 60 * 60 }
  )
}

export const endSession = async (site: Site) => {
  ;(await cookies()).delete({ name: SESSION_COOKIE, path: cookiePath(site) })
}

/** How many tabs can be signing in at once. A browser keeps only so much for a site, and opens all of them again in the morning. */
const MOST_FLOWS = 5
const flowCookie = (state: string) => `${FLOW}${state.slice(0, WHEN + 4)}`

export const saveFlow = async (site: Site, flow: Omit<Flow, 'tenant'>) => {
  const store = await cookies()
  const others = store.getAll().map(({ name }) => name).filter((name) => name.startsWith(FLOW)).sort()
  for (const name of others.slice(0, Math.max(0, others.length + 1 - MOST_FLOWS))) store.delete({ name, path: cookiePath(site) })
  store.set(flowCookie(flow.state), await seal({ ...flow, tenant: site.tenant }, `${FLOW_MINUTES}m`), { ...cookieOptions(site), maxAge: FLOW_MINUTES * 60 })
}

/** The sign-in that somebody is back from, by the `state` they came with: no other tab's. */
export const takeFlow = async (site: Site, state: string): Promise<Flow | undefined> => {
  if (!/^[\w-]+(?:\.[\w-]*)?$/.test(state)) return undefined
  const name = flowCookie(state)
  const store = await cookies()
  const flow = await open<Flow>(store.get(name)?.value)
  store.delete({ name, path: cookiePath(site) })
  return flow?.tenant === site.tenant && flow.state === state ? flow : undefined
}

/*
 * Whoever is not signed in is sent to the id service at once, which sends
 * whoever is signed in there back at once. With a session that a browser does
 * not keep, or that is over as it begins, that would go round for ever. So for
 * a minute there is a cookie that says they came back: whoever is here again by
 * then without a session is told so, and not sent.
 */
const CAME_SECONDS = 60
export const saveCame = async (site: Site) => {
  ;(await cookies()).set(CAME, '1', { ...cookieOptions(site), maxAge: CAME_SECONDS })
}
export const hasJustCome = async (): Promise<boolean> => (await cookies()).get(CAME) !== undefined
export const forgetCame = async (site: Site) => {
  ;(await cookies()).delete({ name: CAME, path: cookiePath(site) })
}

const WANTED_MINUTES = 60
/** How long after somebody had it looked at again they are told that nothing came of it. */
const JUST_NOW = 2 * 60 * 1000

export const saveWanted = async (site: Site, wanted: Omit<Wanted, 'tenant'>) => {
  ;(await cookies()).set(WANTED_COOKIE, await seal({ ...wanted, tenant: site.tenant }, `${WANTED_MINUTES}m`), {
    ...cookieOptions(site),
    maxAge: WANTED_MINUTES * 60,
  })
}

/** What is kept on this site, and only a page of this site. */
const keptPage = async (site: Site): Promise<Wanted | undefined> => {
  const wanted = await open<Wanted>((await cookies()).get(WANTED_COOKIE)?.value)
  return wanted?.tenant === site.tenant && isOwnPath(wanted.page) ? wanted : undefined
}

/** What `sub` came for on this site: nobody else's. */
export const wantedPage = async (site: Site, sub: string): Promise<Wanted | undefined> => {
  const wanted = await keptPage(site)
  return wanted?.sub === sub ? wanted : undefined
}

/** Signing in for a page did not work: it is kept, for them to try again. What is kept of somebody who is known stays theirs. */
export const keepForAgain = async (site: Site, page: string) => {
  const wanted = await keptPage(site)
  if (wanted?.page === page) return
  if (page !== '/') await saveWanted(site, { page })
  else if (wanted?.sub === undefined) await forgetWanted(site)
}

/** The page to try again, once signing in did not work: whoever that was in this browser, it is only where they were going. */
export const pageToTryAgain = async (site: Site): Promise<string> => (await keptPage(site))?.page ?? '/'

export const forgetWanted = async (site: Site) => {
  ;(await cookies()).delete({ name: WANTED_COOKIE, path: cookiePath(site) })
}

/** Whether they had it looked at again only just now: after that, that they are still no member is nothing new to tell them. */
export const justChecked = (wanted: Wanted | undefined, now = Date.now()): boolean => wanted?.checkedAt !== undefined && now - wanted.checkedAt < JUST_NOW

/**
 * Where somebody goes once they have signed in, by whether this is for them.
 * A member goes where they were going: or, back through the front door, to
 * the page they came for before they were one. Somebody who is no member goes
 * to the front page, which says so, and what they came for is kept for them.
 */
export const afterSignIn = async (site: Site, { sub, reads, returnTo, again = false }: { sub: string; reads: boolean; returnTo: string; /** They asked to have it looked at again. */ again?: boolean }, now = Date.now()): Promise<string> => {
  const wanted = await wantedPage(site, sub)
  if (reads) {
    await forgetWanted(site)
    return returnTo === '/' && wanted ? wanted.page : returnTo
  }
  const page = returnTo === '/' ? (wanted?.page ?? '/') : returnTo
  // Nothing to keep for somebody who came for no page and asked nothing: and what another account left is not theirs.
  if (page === '/' && !again) await forgetWanted(site)
  else await saveWanted(site, { sub, page, ...(again ? { checkedAt: now } : {}) })
  return '/'
}

/**
 * Whether somebody opened a page, which is all that a sign-in begins with: not
 * a script that fetches one, nor a browser that has one ready in case. A
 * browser says so itself, and one that says nothing of it is taken at its
 * request.
 */
export const isOpened = ({ method, headers }: Request): boolean => {
  const isOr = (name: string, value: string) => (headers.get(name) ?? value) === value
  const isAhead = /prefetch|prerender/.test(`${headers.get('sec-purpose')} ${headers.get('purpose')}`)
  return method === 'GET' && isOr('sec-fetch-mode', 'navigate') && isOr('sec-fetch-dest', 'document') && !headers.has('rsc') && !isAhead
}
