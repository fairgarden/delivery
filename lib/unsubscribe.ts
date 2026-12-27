import { logError } from './log.ts'
import { stopFrom, stopsWhat } from './preferences.ts'
import type { Category } from './schema.ts'
import { resolveSite, type Site } from './site.ts'

/**
 * Wanting no more, from the email itself: a digest, or news that came by
 * itself and whose app has nowhere of its own for that. A mail program shows a
 * button for it, and sends a `POST` when somebody presses it: nobody has to
 * sign in, or to be sure which page it is on. See `preferences.ts`.
 */

/** Where a mail program says so. Null for what nobody can choose not to have, and for what is for one person now. */
export const stopUrl = (site: Pick<Site, 'url'>, { category }: { category: Category }, attemptId: string): string | null =>
  category === 'CanWait' || category === 'Digest' ? `${site.url}/api/unsubscribe/${attemptId}` : null

const NOT_FOUND = () => new Response('Not found', { status: 404 })

/** `POST /api/unsubscribe/{attempt}`: RFC 8058. Answered the same however often it is sent. */
export const stop = async (request: Request, segment: unknown, attemptId: string): Promise<Response> => {
  const site = resolveSite(segment, request.headers)
  if (!site) return NOT_FOUND()
  // What a mail program sends, and nothing that only came by.
  const said = await request.formData().catch(() => undefined)
  if (said?.get('List-Unsubscribe') !== 'One-Click') return new Response('Bad request', { status: 400 })
  try {
    return (await stopFrom(site.tenant, attemptId)) ? new Response(null, { status: 200 }) : NOT_FOUND()
  } catch (error) {
    // Said once more by most of them.
    logError('[delivery] somebody wants no more, and that could not be written down', error)
    return new Response('Try again later', { status: 503 })
  }
}

/** `GET` of the same, for somebody whose mail program opens it: a page that says what it stops, and has a button. Nothing is stopped by opening it, as a program may open whatever is in an email. */
export const askToStop = async (request: Request, segment: unknown, attemptId: string, pageAt: (site: Site) => string): Promise<Response> => {
  const site = resolveSite(segment, request.headers)
  return site && (await stopsWhat(site.tenant, attemptId)) ? new Response(null, { status: 303, headers: { location: pageAt(site), 'cache-control': 'no-store' } }) : NOT_FOUND()
}
