import { DomUtils, parseDocument } from 'htmlparser2'

/**
 * Several letters in one document, to print all at once, each from the top of a
 * page. Each is a whole HTML document of some app's, with styles of its own that
 * say how a paragraph looks, or the page itself: put one after another as they
 * are, each would be drawn by the styles of all of them.
 *
 * So each is in a shadow root of its own, written in the HTML, as nothing runs in
 * what is shown here. The styles in one reach nothing outside it, and `html` and
 * `body`, of which a document has only one, are elements of the letter's own.
 * What works for a whole document alone, fonts and the size of a page, is moved
 * to the one there is. And what a letter puts somewhere else on the page is cut
 * off where the letter ends, and not printed on another's. Each is as wide as the
 * widest thing in it, so that none of a wide table is. A browser prints smaller
 * what is wider than the paper, and with it every other letter there: CSS cannot
 * tell which is too wide, and what has a wide table wrap breaks the words and the
 * amounts in everybody else's.
 */

type Nodes = ReturnType<typeof parseDocument>['children']
type Tag = Extract<Nodes[number], { attribs: unknown }>
const isTag = (node: Nodes[number]): node is Tag => 'attribs' in node

interface Styles {
  /** What is the letter's own. */
  own: string
  fonts: string[]
  /** What it says of the page it is printed on, by the page's name in it, if it has any. */
  pages: { which: string; says: string }[]
}

/** Where a piece of CSS ends that begins at `from`: past any words in quotes, comment, or brackets. */
const endOf = (css: string, from: number, ends: string): number => {
  let deep = 0
  for (let at = from; at < css.length; at++) {
    const letter = css[at]
    if (letter === '\\') at++
    else if (letter === '"' || letter === "'") {
      for (at++; at < css.length && css[at] !== letter; at++) if (css[at] === '\\') at++
    } else if (css.startsWith('/*', at)) {
      const end = css.indexOf('*/', at + 2)
      at = end < 0 ? css.length : end + 1
    } else if (deep === 0 && ends.includes(letter)) return at
    else if ('({['.includes(letter)) deep++
    else if (')}]'.includes(letter)) deep = Math.max(0, deep - 1)
  }
  return css.length
}

/** The document's own elements, wherever a selector names them. */
const inLetter = (selector: string): string => selector.replace(/:root\b/gi, 'fg-html').replace(/(^|[\s>+~,(])(html|body)(?=$|[\s>+~,.:#[)])/gi, (_, before: string, name: string) => `${before}fg-${name.toLowerCase()}`)

/** Rules that hold others, whose selectors are the letter's too. */
const HOLDS_RULES = /^@(?:media|supports|layer|container|scope|starting-style)\b/i

const stylesIn = (css: string): Styles => {
  const found: Styles = { own: '', fonts: [], pages: [] }
  for (let at = 0; at < css.length; ) {
    const opens = endOf(css, at, '{;}')
    const words = css.slice(at, opens)
    if (css[opens] !== '{') {
      // A rule with nothing in it, such as an @import; or a bracket too many.
      if (css[opens] === ';' && words.trim()) found.own += `${words};`
      at = opens + 1
      continue
    }
    const closes = endOf(css, opens + 1, '}')
    const within = css.slice(opens + 1, closes)
    const says = words.replace(/\/\*[\s\S]*?\*\//g, ' ').trim()
    if (/^@font-face\b/i.test(says)) found.fonts.push(`@font-face{${within}}`)
    else if (/^@page\b/i.test(says)) found.pages.push({ which: says.slice('@page'.length).trim(), says: within })
    else if (HOLDS_RULES.test(says)) {
      const inside = stylesIn(within)
      found.own += `${says}{${inside.own}}`
      found.fonts.push(...inside.fonts)
      // Only for paper, or whatever else that asks, which holds there too.
      found.pages.push(...inside.pages)
    } else found.own += says.startsWith('@') ? `${says}{${within}}` : `${inLetter(says)}{${within}}`
    at = closes + 1
  }
  return found
}

/** Nothing of these is there to see. */
const LEFT_OUT = new Set(['title', 'meta', 'base', 'script', 'template'])

interface Letter extends Styles {
  html: Tag | undefined
  body: Tag | undefined
  /** Styles it has elsewhere. */
  links: string
  says: Nodes
}

const read = (html: string): Letter => {
  const letter: Letter = { own: '', fonts: [], pages: [], html: undefined, body: undefined, links: '', says: [] }
  const styled = (style: Tag) => {
    const css = DomUtils.textContent(style.children)
    const { own, fonts, pages } = stylesIn(style.attribs.media ? `@media ${style.attribs.media}{${css}}` : css)
    letter.fonts.push(...fonts)
    letter.pages.push(...pages)
    letter.own += own
  }
  const walk = (nodes: Nodes) => {
    for (const node of nodes) {
      if (!isTag(node)) {
        if (node.type === 'text') letter.says.push(node)
      } else if (node.name === 'html' || node.name === 'body') {
        letter[node.name] ??= node
        walk(node.children)
      } else if (node.name === 'head') walk(node.children)
      else if (node.name === 'style') styled(node)
      else if (node.name === 'link') {
        if (/\bstylesheet\b/i.test(node.attribs.rel ?? '')) letter.links += DomUtils.getOuterHTML(node)
      } else if (!LEFT_OUT.has(node.name)) letter.says.push(node)
    }
  }
  walk(parseDocument(html).children)
  // And wherever else it has them. One that closed a template would end the letter early.
  for (const tag of DomUtils.getElementsByTagName((name) => name === 'style' || LEFT_OUT.has(name), letter.says, true)) {
    if (tag.name === 'style') styled(tag)
    DomUtils.removeElement(tag)
  }
  return letter
}

const quoted = (value: string): string => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
const opening = (name: string, tag: Tag | undefined): string =>
  `<${name}${Object.entries(tag?.attribs ?? {})
    .filter(([name]) => /^[a-z][a-z0-9:-]*$/i.test(name))
    .map(([name, value]) => ` ${name}="${quoted(value)}"`)
    .join('')}>`

/** What a browser gives a document's own two elements, before any style of its author's. */
const AS_A_DOCUMENT = 'fg-html,fg-body{display:block}fg-body{margin:8px}'
/** What would end the element that styles are in. */
const inStyle = (css: string): string => css.replace(/<\//g, '<\\/')

/** One document with every one of them, in the order they are given. Each may say for itself how large its pages are, and with what margins. */
export const oneAfterAnother = (letters: readonly string[], { title, language = 'en' }: { title: string; language?: string }): string => {
  const [fonts, pages] = [new Set<string>(), new Map<string, string>()]
  const drawn = letters.map((html) => {
    const letter = read(html)
    for (const font of letter.fonts) fonts.add(font)
    const key = JSON.stringify(letter.pages)
    if (!pages.has(key)) pages.set(key, `letter-${pages.size + 1}`)
    // Where its app says nothing of the page, no name is needed: it is the printer's own.
    const page = letter.pages.length > 0 ? ` style="page:${pages.get(key)}"` : ''
    const styles = `${letter.links}<style>${AS_A_DOCUMENT}${inStyle(letter.own)}</style>`
    return `<div class="letter"${page}><template shadowrootmode="open">${styles}${opening('fg-html', letter.html)}${opening('fg-body', letter.body)}${DomUtils.getOuterHTML(letter.says)}</fg-body></fg-html></template></div>`
  })
  // A page that has a name already is that one everywhere.
  const sized = [...pages].flatMap(([key, name]) => (JSON.parse(key) as Styles['pages']).map(({ which, says }) => `@page ${which.startsWith(':') ? `${name}${which}` : which || name}{${says}}`))
  const styles = `${[...fonts].join('')}${sized.join('')}html,body{margin:0}.letter{contain:paint;min-inline-size:min-content}.letter+.letter{break-before:page}@media screen{.letter+.letter{border-block-start:2px dashed;margin-block-start:2rem;padding-block-start:2rem}}`
  return `<!doctype html><html lang="${quoted(language)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</title><style>${inStyle(styles)}</style></head><body>${drawn.join('')}</body></html>`
}
