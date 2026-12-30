import { cache } from 'react'
import { redirect } from 'next/navigation'
import { href, signInHref, withQuery, type Place, type Query } from '@fairgarden/delivery/lib/href'
import { standingOf, type Standing } from '@fairgarden/delivery/lib/people'
import { looksAfter } from '@fairgarden/delivery/lib/policy'
import { currentSession, keepForAgain, knownSession, type Session } from '@fairgarden/delivery/lib/session'
import { resolveSite, type Site } from '@fairgarden/delivery/lib/site'
import { siteOf } from '@fairgarden/delivery/lib/site-request'
import { STAYS, type Unsent } from '@fairgarden/delivery/lib/unsent'

export interface PageProps {
  params: Promise<{ tenant: string; locale: string; prefs: string; flags: string }>
}

export interface Viewer {
  site: Site
  session: Session | undefined
  /** Whether they look after what is sent, whom every page here is for. */
  overseer: boolean
  /** Somebody who signed in and is no member, to be told so: nothing else here is for them. */
  outsider: Session | undefined
}

/** Who is looking, by a route's tenant segment: worked out once for the frame and the page in it. */
export const viewerOf = cache(async (segment: string): Promise<Viewer> => {
  const site = await siteOf(segment)
  const { session, outsider } = await knownSession(site)
  if (!session) return { site, session, overseer: false, outsider }
  return { site, session, overseer: await looksAfter(site, await standingOf(site.tenant, session.sub), 'Show'), outsider: undefined }
})

export interface Overseer {
  site: Site
  place: Place
  /** Their account. */
  sub: string
}

/**
 * Who a page is for that every member has, about themselves. Somebody not
 * signed in is sent to sign in, and comes back to it, with what they asked it
 * for: `query`, for a page that has one.
 */
export const memberOf = async (params: Promise<{ tenant: string; locale: string }>, path: string, query?: Promise<Query>): Promise<Overseer & { overseer: boolean }> => {
  const { tenant, locale } = await params
  const place: Place = { tenant, locale }
  const { site, session, overseer, outsider } = await viewerOf(tenant)
  const page = withQuery(path, (await query) ?? {})
  if (outsider) redirect(href(`/auth/outside?${new URLSearchParams({ returnTo: page })}`, place))
  if (!session) redirect(signInHref(place, page))
  return { site, place, sub: session.sub, overseer }
}

/** Who a page is for. Somebody not signed in is sent the same way; and somebody it is not for goes to the front page, which says so. */
export const overseerOf = async (params: Promise<{ tenant: string; locale: string }>, path: string, query?: Promise<Query>): Promise<Overseer> => {
  const { tenant, locale } = await params
  const place: Place = { tenant, locale }
  const { site, session, overseer, outsider } = await viewerOf(tenant)
  const page = withQuery(path, (await query) ?? {})
  if (outsider) redirect(href(`/auth/outside?${new URLSearchParams({ returnTo: page })}`, place))
  if (!session) redirect(signInHref(place, page))
  if (!overseer) redirect(href('/', place))
  return { site, place, sub: session.sub }
}

/** The same for something they do, which is asked again as they do it, and written down. Undefined for anybody else. */
export const overseerActing = async (site: Site): Promise<Standing | undefined> => {
  const session = await currentSession(site)
  if (!session) return undefined
  const standing = await standingOf(site.tenant, session.sub)
  return (await looksAfter(site, standing, 'Act')) ? standing : undefined
}

/** The same for a file or a page to print, which nobody is sent anywhere from: undefined for anybody it is not for. */
export const overseerAsking = async (request: Request, segment: string): Promise<{ site: Site; sub: string } | undefined> => {
  const site = resolveSite(segment, request.headers)
  const standing = site && (await overseerActing(site))
  return site && standing ? { site, sub: standing.sub } : undefined
}

/**
 * Where a form leads that was sent by nobody it is for. It never begins a
 * sign-in, which only opening a page does: whoever is not signed in any more
 * is told that nothing came of it, and can go back to the page it was on.
 */
export const turnedAway = async (site: Site, place: Place, page: string): Promise<never> => {
  const { session, outsider } = await knownSession(site)
  if (session ?? outsider) redirect(href('/', place))
  await keepForAgain(site, page)
  redirect(href('/?error=signed_out', place))
}

/** The same for a form with something to fill in. Where it can stay as it is, it does, and says that they are signed out. */
export const orStays = async (site: Site, place: Place, page: string, form: FormData): Promise<Unsent> => {
  const { session, outsider } = await knownSession(site)
  return form.has(STAYS) && !session && !outsider ? 'signed-out' : turnedAway(site, place, page)
}
