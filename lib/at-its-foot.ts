import { Locale } from '@fairgarden/delivery/app/_locales'
import type { Words } from './censor.ts'
import type { Site } from './site.ts'

/**
 * What this service puts at the end of an email as it leaves, and in nothing
 * that is kept. An app's letter is its own, and is not touched but for this:
 * news says how to get it less often, or not at all. How often is chosen here,
 * for everything there is, so no app writes that, or learns what was chosen.
 */

/** The end of what somebody reads, whichever way the HTML was written. */
export const atEndOf = (html: string, last: string): string => {
  // Looked for in what was written, and not in the same in small letters: some letters are longer that way.
  const end = [...html.matchAll(/<\/body\s*>/gi)].at(-1)?.index
  return end === undefined ? html + last : html.slice(0, end) + last + html.slice(end)
}

const inHtml = (words: string): string => words.replace(/[&<>"]/g, (letter) => `&#${letter.charCodeAt(0)};`)

/** News that goes by itself, with the two links a digest has at its foot. In the letter's own color, as nothing here knows what ground it is on. */
export const withChoices = async <Email extends Pick<Words, 'html' | 'text'>>(email: Email, site: Pick<Site, 'url'>, attemptId: string, locale: string): Promise<Email> => {
  const at = { locale }
  const [why, change, stop] = await Promise.all([Locale.NewsWhy.text(undefined, at), Locale.DigestChange.text(undefined, at), Locale.NewsStop.text(undefined, at)])
  const [changeUrl, stopUrl] = [`${site.url}/preferences`, `${site.url}/preferences/stop/${attemptId}`]
  const link = (url: string, words: string) => `<a href="${inHtml(url)}" style="color:inherit;text-decoration:underline">${inHtml(words)}</a>`
  const foot = `<div lang="${locale}" style="max-width:552px;margin:0 auto;padding:24px;font:13px/20px system-ui,sans-serif;color:inherit">${inHtml(why)}<br>${link(changeUrl, change)} &#183; ${link(stopUrl, stop)}</div>`
  return { ...email, html: atEndOf(email.html, foot), text: email.text && `${email.text.trimEnd()}\n\n${why}\n${change}: ${changeUrl}\n${stop}: ${stopUrl}\n` }
}
