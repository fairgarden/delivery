import { BLACKED_OUT, type Words } from './censor.ts'

/**
 * One letter for many people: `{{name}}` in it is what is somebody's own, which
 * the app gives for each of them. Nothing more than that: no conditions, and no
 * loops. What is to differ by more, the app writes out itself.
 */

/** What one may be called. */
export const VALUE_NAME = /^[a-z][a-zA-Z0-9]{0,39}$/
const HOLE = /\{\{\s*([a-z][a-zA-Z0-9]{0,39})\s*\}\}/g

export type Values = Readonly<Record<string, string>>

/** Every name in some words that somebody's own goes in the place of. */
export const holesIn = (...words: readonly (string | null | undefined)[]): Set<string> => new Set(words.flatMap((each) => [...(each ?? '').matchAll(HOLE)].map(([, name]) => name)))

const inHtml = (value: string): string => value.replace(/[&<>"']/g, (letter) => `&#${letter.charCodeAt(0)};`)

const filling = (words: string, values: Values, as: (value: string) => string = (value) => value): string => words.replace(HOLE, (hole, name: string) => (Object.hasOwn(values, name) ? as(values[name]) : hole))

/** The letter with somebody's own in it: read as the words it is, wherever in the HTML it goes. */
export const fill = ({ subject, html, text }: Words, values: Values): Words => ({
  subject: filling(subject, values),
  html: filling(html, values, inHtml),
  text: text === null ? null : filling(text, values),
})

/** The same for an address, where a value is a part of it. */
export const fillAddress = (address: string, values: Values): string => filling(address, values)

/** What is kept of somebody's own: nothing of what would let somebody else in. */
export const withoutSecrets = (values: Values, secret: readonly string[]): { kept: Values; secrets: Values } => ({
  kept: Object.fromEntries(Object.entries(values).map(([name, value]) => [name, secret.includes(name) ? BLACKED_OUT : value])),
  secrets: Object.fromEntries(Object.entries(values).filter(([name]) => secret.includes(name))),
})
