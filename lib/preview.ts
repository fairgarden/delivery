import { getConfig, isPreview, publicUrl } from './config.ts'

/**
 * The mailbox of a preview, which has every email whole: with a code from it
 * anybody could sign in as whoever that was for. Vercel has previews closed to
 * all but the people of the project, unless somebody turned that off, and tells
 * a deployment nothing of it. So it is asked, as somebody who is nobody.
 */

const PATIENCE_MS = 5_000
const KNOWN_FOR_MS = 5 * 60_000
let known: { isClosed: Promise<boolean>; at: number } | undefined

/** Whether somebody who is nobody is turned away before they are here. Not known is no. */
const isClosed = async (): Promise<boolean> => {
  try {
    const { status, headers } = await fetch(publicUrl(), { redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(PATIENCE_MS) })
    const to = headers.get('location')
    return status === 401 || status === 403 || (to !== null && URL.canParse(to) && new URL(to).hostname === 'vercel.com')
  } catch {
    return false
  }
}

/** Whether what is in the mailbox may be shown, where there is one. */
export const mayShowMailbox = async (): Promise<boolean> => {
  if (!isPreview() || getConfig().email.forceMock) return true
  if (!known || Date.now() - known.at > KNOWN_FOR_MS) known = { isClosed: isClosed(), at: Date.now() }
  return known.isClosed
}
