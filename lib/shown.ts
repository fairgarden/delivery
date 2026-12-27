import { servicesOf } from './services.ts'
import type { Site } from './site.ts'

/**
 * Showing what somebody else wrote: an app's letter, and email from anybody at
 * all. It is their HTML, so it is shown where nothing in it can run, go
 * anywhere, or be seen to have been opened: no script, no form, and no picture
 * but those in it and, for an app's, those the apps keep.
 */

const originOf = (url: string): string => new URL(url).origin

/** What an app's own letter may show: what is in it, and what the apps of this site have. */
export const letterPolicy = (site: Site): string => {
  const own = [...new Set([site.url, ...servicesOf(site).map(({ url }) => url)].map(originOf))].join(' ')
  return `default-src 'none'; img-src data: ${own}; style-src 'unsafe-inline' ${own}; font-src data: ${own}`
}

/** What email from outside may show: only what is in it. */
export const MAIL_POLICY = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:"

/** A document for a frame that has no address, and so no headers to say this in. What it says of itself after this counts for nothing more. */
export const framed = (html: string, policy: string): string => `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy.replaceAll('"', '&quot;')}">${html}`

/** A whole document of its own, to print. */
export const letterPage = (html: string, policy: string): Response =>
  new Response(html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': `${policy}; frame-ancestors 'none'; form-action 'none'; base-uri 'none'; sandbox allow-modals`,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cache-control': 'no-store',
    },
  })

/** A name as a header has it, in any language. */
const dispositionOf = (kind: 'inline' | 'attachment', name: string) =>
  `${kind}; filename="${name.replace(/[^\x20-\x7e]|["\\/]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name.replace(/[\r\n]/g, ' ')).replace(/['()*]/g, (letter) => `%${letter.charCodeAt(0).toString(16)}`)}`

const fileHeaders = { 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' }

/** A file to be saved: whatever it says it is, no browser opens it here. */
export const toKeep = (name: string, content: Uint8Array): Response =>
  new Response(new Uint8Array(content), { headers: { ...fileHeaders, 'content-type': 'application/octet-stream', 'content-disposition': dispositionOf('attachment', name) } })

/** What a browser can print by itself, and that has nothing in it that runs here. */
const PRINTS = new Set(['application/pdf', 'image/png', 'image/jpeg'])

/** A file that an app sent, to print where a browser can. */
export const toPrint = (name: string, type: string, content: Uint8Array): Response =>
  PRINTS.has(type.toLowerCase())
    ? new Response(new Uint8Array(content), { headers: { ...fileHeaders, 'content-type': type.toLowerCase(), 'content-disposition': dispositionOf('inline', name) } })
    : toKeep(name, content)
