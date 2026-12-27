import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { after } from 'next/server'
import { atEndOf } from './at-its-foot.ts'
import { db } from './db.ts'
import { cameOfAttempt } from './deliveries.ts'
import { logError } from './log.ts'
import { attempts } from './schema.ts'
import { resolveSite, type Site } from './site.ts'

/**
 * Whether an email was opened, for an app that asks to know: a picture of one
 * dot that nobody sees, which a mail program fetches from here as it shows the
 * email. It is put in as the email leaves, and is in nothing that is kept: so
 * whoever looks after deliveries opens a letter here without it counting.
 *
 * What it says is not certain either way. Some mail programs show no pictures
 * until they are told to, and some fetch every one before anybody looks. Links
 * are the app's own, and are left as it wrote them.
 */

/** The smallest GIF there is: one dot, seen through. */
const DOT = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')

/** An attempt's own ID, which only whoever got the email has. */
const ATTEMPT = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

export const withDot = (html: string, site: Pick<Site, 'url'>, attemptId: string): string =>
  atEndOf(html, `<img src="${site.url}/api/opened/${attemptId}" width="1" height="1" alt="" style="display:block;border:0;width:1px;height:1px">`)

const wasOpened = async (tenant: string, id: string): Promise<void> => {
  const database = await db()
  const [attempt] = await database
    .update(attempts)
    .set({ openedAt: sql`now()` })
    .where(and(eq(attempts.tenant, tenant), eq(attempts.id, id), isNull(attempts.openedAt), inArray(attempts.phase, ['Sent', 'Delivered'])))
    .returning({ phase: attempts.phase })
  // It is there, whether or not anything else ever says so: a mail server does not.
  if (attempt?.phase === 'Sent') await cameOfAttempt(tenant, id, 'delivered')
}

/** `GET /api/opened/{attempt}`: the dot, whoever asks and whatever for, as it says nothing of what is here. */
export const giveDot = (request: Request, segment: unknown, id: string): Response => {
  const site = ATTEMPT.test(id) ? resolveSite(segment, request.headers) : undefined
  if (site) after(() => wasOpened(site.tenant, id).catch((error: unknown) => logError('[delivery] that something was opened could not be written down', error)))
  return new Response(DOT, {
    headers: {
      'content-type': 'image/gif',
      // Asked for each time it is shown, and from any site: a mailbox on the web is one.
      'cache-control': 'no-store',
      'cross-origin-resource-policy': 'cross-origin',
    },
  })
}
