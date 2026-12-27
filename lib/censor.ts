/**
 * Blacking out what is secret in something before it is kept: a code to sign
 * in with, the link that does the same, the word in a letter that proves an
 * address. Whoever looks after deliveries reads what was sent, and none of it
 * may let them in as somebody else.
 *
 * The app that wrote it says what its secrets are, and each has to be found
 * where it is said to be, however it is written there. One that is not would
 * be kept without anybody noticing, so the whole of it is refused instead.
 */

/** What a secret reads as from then on. As long for a short one as for a long one, so that says nothing either. */
export const BLACKED_OUT = '••••••'

/** Shorter than this, blacking it out wherever it is would take other words with it. */
export const SHORTEST_SECRET = 4

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', colon: ':', sol: '/', quest: '?', equals: '=', num: '#', percnt: '%', period: '.', lowbar: '_', hyphen: '-', dash: '-', plus: '+' }

const ENTITY = /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]{2,8}));?/y

/** Text as a browser reads it, and where in the source each letter of it starts and ends. */
interface Read {
  text: string
  starts: number[]
  ends: number[]
}

const readHtml = (html: string): Read => {
  const read: Read = { text: '', starts: [], ends: [] }
  let at = 0
  while (at < html.length) {
    let letters = html[at]
    let end = at + 1
    if (letters === '&') {
      ENTITY.lastIndex = at
      const found = ENTITY.exec(html)
      const [, decimal, hex, name] = found ?? []
      const code = decimal ? Number(decimal) : hex ? parseInt(hex, 16) : undefined
      const meant = code !== undefined ? (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : undefined) : name ? NAMED[name] : undefined
      if (found && meant !== undefined) {
        letters = meant
        end = at + found[0].length
      }
    }
    for (const letter of letters.split('')) {
      read.text += letter
      read.starts.push(at)
      read.ends.push(end)
    }
    at = end
  }
  return read
}

/** Plain text is its own source, letter for letter. */
const readPlain = (text: string): Read => ({ text, starts: [], ends: [] })

/** Where each secret is, by the letters a reader sees, as pieces of the source. */
const findIn = ({ text, starts, ends }: Read, secret: string): [number, number][] => {
  const found: [number, number][] = []
  for (let from = text.indexOf(secret); from !== -1; from = text.indexOf(secret, from + secret.length)) {
    const last = from + secret.length - 1
    found.push([starts[from] ?? from, ends[last] ?? last + 1])
  }
  return found
}

/** A link's own secret may be written with its reserved letters escaped, or not. */
const waysToWrite = (secret: string): string[] => {
  const ways = new Set([secret, encodeURIComponent(secret), encodeURI(secret)])
  try {
    ways.add(decodeURIComponent(secret))
  } catch {
    // not one that was escaped
  }
  return [...ways].filter((way) => way.length >= SHORTEST_SECRET)
}

const blackOut = (source: string, read: Read, secrets: readonly string[]): { text: string; missing: string[] } => {
  const missing: string[] = []
  const pieces: [number, number][] = []
  for (const secret of secrets) {
    const found = waysToWrite(secret).flatMap((way) => findIn(read, way))
    if (found.length === 0) missing.push(secret)
    pieces.push(...found)
  }
  // One secret can be inside another, as a code in the link that has it: what overlaps goes as one.
  pieces.sort(([a], [b]) => a - b)
  let text = ''
  let at = 0
  for (let index = 0; index < pieces.length; index++) {
    const [start] = pieces[index]
    let [, end] = pieces[index]
    while (index + 1 < pieces.length && pieces[index + 1][0] < end) end = Math.max(end, pieces[++index][1])
    text += source.slice(at, start) + BLACKED_OUT
    at = end
  }
  return { text: text + source.slice(at), missing }
}

/** An address with whatever of these is in it blacked out: it need not have any. */
export const blackedOut = (address: string, secrets: readonly string[]): string => blackOut(address, readPlain(address), secrets).text

/** Whether some words have a secret in them, however it is written there. */
export const has = (words: string, secret: string): boolean => waysToWrite(secret).some((way) => words.includes(way))

export interface Words {
  subject: string
  html: string
  text: string | null
}

/** A secret that is not where it is said to be, or could not be told from other words. */
export class NotCensored extends Error {
  readonly field: string
  constructor(field: string, message: string) {
    super(message)
    this.name = 'NotCensored'
    this.field = field
  }
}

/** The same words with every secret in them blacked out. Throws where one is not in the HTML, or in the plain text there is beside it. */
export const censor = ({ subject, html, text }: Words, secrets: readonly string[]): Words => {
  if (secrets.length === 0) return { subject, html, text }
  if (secrets.some((secret) => secret.trim().length < SHORTEST_SECRET)) throw new NotCensored('spec.secrets', `A secret is ${SHORTEST_SECRET} characters or more: any shorter, and it is in other words too.`)
  const inHtml = blackOut(html, readHtml(html), secrets)
  // Never which: it would be in whoever's log reads this.
  if (inHtml.missing.length > 0) throw new NotCensored('spec.html', `${inHtml.missing.length} of the secrets ${inHtml.missing.length === 1 ? 'is' : 'are'} not in the HTML as written, so could not be blacked out. A tag in the middle of one keeps it from being found.`)
  const inText = text === null ? undefined : blackOut(text, readPlain(text), secrets)
  if (inText && inText.missing.length > 0) throw new NotCensored('spec.text', `${inText.missing.length} of the secrets ${inText.missing.length === 1 ? 'is' : 'are'} not in the text as written, so could not be blacked out.`)
  return { subject: blackOut(subject, readPlain(subject), secrets).text, html: inHtml.text, text: inText?.text ?? null }
}
