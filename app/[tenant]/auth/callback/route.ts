import { completeSignIn } from '@fairgarden/delivery/lib/auth'
import { href } from '@fairgarden/delivery/lib/href'
import { readsHere, rememberSignIn } from '@fairgarden/delivery/lib/people'
import { logError } from '@fairgarden/delivery/lib/log'
import { rememberPerson } from '@fairgarden/delivery/lib/remember'
import { afterSignIn, startSession, takeFlow } from '@fairgarden/delivery/lib/session'
import { resolveSite } from '@fairgarden/delivery/lib/site'

type Params = { params: Promise<{ tenant: string }> }

// Back from the site's id service: check what it sent, and start a session
// on this site.
export const GET = async (request: Request, { params }: Params) => {
  const { tenant } = await params
  const site = resolveSite(tenant, request.headers)
  if (!site) return new Response('Not found', { status: 404 })
  const { url } = site
  const search = new URL(request.url).search
  const flow = await takeFlow(site)
  if (!flow) return Response.redirect(`${url}/?error=expired`, 303)

  // Home, which says what went wrong, whatever page they were on the way to:
  // some send someone signed out to sign in again, and so round and round.
  const failed = (error: string) => Response.redirect(`${url}/?${new URLSearchParams({ error })}`, 303)

  const query = new URLSearchParams(search)
  // Most often, the person cancelled signing in.
  if (query.has('error')) return failed(query.get('error')!)

  try {
    const { session, member, roles, preferences } = await completeSignIn(site, search, flow)
    await rememberSignIn(site.tenant, { ...session, member, roles })
    await startSession(site, session)
    // Back where they started, in the language they read: the id service may
    // have just asked them.
    const locale = await rememberPerson(site, preferences)
    const { origin } = new URL(url)
    // Somebody who is no member is told so on the front page. The page they came for is kept, for when they are one.
    const { reads } = await readsHere(site.tenant, session.sub)
    const to = await afterSignIn(site, { sub: session.sub, reads, returnTo: flow.returnTo, again: flow.again })
    return Response.redirect(`${origin}${href(to, { tenant, locale })}`, 303)
  } catch (error) {
    logError('[delivery] sign-in failed', error)
    return failed('sign_in_failed')
  }
}
