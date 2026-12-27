import type { PostalAddress } from './schema.ts'
import { linesOf, type ReturnTo } from './settings.ts'

/**
 * A business envelope (No. 10: 9½ by 4⅛ inches), as the post office reads one:
 * who it is from in the corner, who it is to a little right of the middle, and
 * nothing else on it. Black, and large enough for a machine.
 */

const written = (words: string) => words.replace(/[&<>"]/g, (letter) => `&#${letter.charCodeAt(0)};`)

const block = (name: string | null, address: PostalAddress) =>
  [...(name ? [name] : []), ...linesOf(address)].map((line) => `<div dir="auto">${written(line)}</div>`).join('')

export const envelopeFor = (to: { name: string | null; address: PostalAddress }, from: ReturnTo): string => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Envelope</title>
<style>
@page { size: 9.5in 4.125in; margin: 0 }
body { position: relative; box-sizing: border-box; margin: 0; inline-size: 9.5in; block-size: 4.1in; overflow: hidden; color: black; background: white; font-family: Arial, Helvetica, sans-serif; print-color-adjust: exact }
address { position: absolute; font-style: normal; line-height: 1.3 }
/* Where each is on an envelope is the post office's, whichever way its words run. */
.from { left: 0.375in; top: 0.375in; max-width: 3.5in; font-size: 10pt }
.to { left: 4.25in; top: 1.9in; max-width: 4.75in; font-size: 13pt }
@media screen { html { background: #ddd } body { margin: 1rem auto } }
</style>
<body>
${from.address ? `<address class="from">${block(from.name, from.address)}</address>` : ''}
<address class="to">${block(to.name, to.address)}</address>
</body>
</html>
`
