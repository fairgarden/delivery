import { parseDocument } from 'htmlparser2'

/**
 * An app's own words for a digest, where a sentence or two will not do: a few
 * paragraphs, a list, a picture, as HTML. An app's email is sent as it wrote
 * it, but this goes in among what others wrote. So it says what each thing is
 * and never how it looks, and the digest draws it as it does the rest of it.
 *
 * What it can have is all named here. Anything else is refused when it is sent
 * here, for whoever writes the app to see, and not left out for somebody to
 * miss.
 */

export type Piece = string | { kind: 'break' } | { kind: 'strong' | 'em'; of: readonly Piece[] } | { kind: 'link'; url: string; of: readonly Piece[] }
export interface Picture {
  kind: 'picture'
  src: string
  alt: string
  width: number
  height: number
}
export type Block = { kind: 'words'; of: readonly Piece[] } | { kind: 'bullet' | 'number'; items: readonly (readonly Piece[])[] } | Picture

interface Read {
  blocks: Block[]
  /** What is in it that cannot be, in words for whoever writes the app. */
  wrong: string[]
}

type Nodes = ReturnType<typeof parseDocument>['children']
type Tag = Extract<Nodes[number], { attribs: unknown }>

/** As long as one may be, as it is sent here: it is one thing of many, and a mail program cuts off a long email. */
export const MOST_DIGEST_HTML = 5_000
/** As wide as a picture may be, and as tall: more than twice what an email shows. */
const MOST_PIXELS = 2_000
/** As many as are inside one another: a link in bold in italics is two. */
const MOST_DEEP = 5

const CAN_HAVE = '<p>, <br>, <strong>, <em>, <a>, <ul>, <ol>, <li> and <img>'
const ATTRIBUTES = new Map([
  ['a', ['href']],
  ['img', ['src', 'alt', 'width', 'height']],
])
const LISTS = new Map([
  ['ul', 'bullet'],
  ['ol', 'number'],
] as const)
const STRESS = new Map([
  ['strong', 'strong'],
  ['b', 'strong'],
  ['em', 'em'],
  ['i', 'em'],
] as const)
type Listing = 'ul' | 'ol'
type Stress = 'strong' | 'b' | 'em' | 'i'

/** As it can be told to whoever sent it, and put in a log: nothing long, and nothing it says. */
const nameOf = (tag: string): string => (/^[a-z][a-z0-9-]{0,19}$/.test(tag) ? `<${tag}>` : 'a tag by that name')

const isTag = (node: Nodes[number]): node is Tag => 'attribs' in node
const isWords = (node: Nodes[number]): node is Extract<Nodes[number], { data: string }> => node.type === 'text'

/** Whether there is anything there to read. */
const says = (pieces: readonly Piece[]): boolean => pieces.some((piece) => (typeof piece === 'string' ? piece.trim() !== '' : 'of' in piece && says(piece.of)))

const pixels = (said: string | undefined): number | undefined => {
  const count = /^\d{1,4}$/.test(said ?? '') ? Number(said) : 0
  return count > 0 && count <= MOST_PIXELS ? count : undefined
}

export const readDigestHtml = (html: string): Read => {
  const wrong = new Set<string>()
  const blocks: Block[] = []

  const attributesOf = ({ name, attribs }: Tag) => {
    const own = ATTRIBUTES.get(name)
    if (Object.keys(attribs).some((each) => !own?.includes(each))) wrong.add(`${nameOf(name)} has ${own ? `more than its ${own.join(', ')}` : 'something in it'}: the digest says how each thing looks, so there is no class or style.`)
    return attribs as Readonly<Record<string, string | undefined>>
  }

  /** What goes in a line. A paragraph in an item of a list is a line of it. */
  const piecesOf = (nodes: Nodes, { item = false, link = false, deep = 0 } = {}): Piece[] => {
    const pieces: Piece[] = []
    if (deep > MOST_DEEP) {
      wrong.add('It has too many things inside one another.')
      return pieces
    }
    for (const node of nodes) {
      if (isWords(node)) pieces.push(node.data.replace(/[ \t\r\n\f]+/g, ' '))
      if (!isTag(node)) continue
      const { name, children } = node
      const attributes = attributesOf(node)
      const stress = STRESS.get(name as Stress)
      if (name === 'br') pieces.push({ kind: 'break' })
      else if (stress) pieces.push({ kind: stress, of: piecesOf(children, { link, deep: deep + 1 }) })
      else if (name === 'a' && !link) {
        if (!attributes.href) wrong.add('<a> goes nowhere: it has no href.')
        pieces.push({ kind: 'link', url: attributes.href ?? '', of: piecesOf(children, { link: true, deep: deep + 1 }) })
      } else if (name === 'p' && item) {
        if (says(pieces)) pieces.push({ kind: 'break' })
        pieces.push(...piecesOf(children))
      } else wrong.add(['p', 'a', 'img', 'ul', 'ol', 'li'].includes(name) ? `${nameOf(name)} cannot be inside what it is in.` : `${nameOf(name)} is not among what a digest has: ${CAN_HAVE}.`)
    }
    return pieces
  }

  /** Words between blocks are a paragraph, as anybody would read them. */
  let loose: Nodes = []
  const close = () => {
    const pieces = piecesOf(loose)
    if (says(pieces)) blocks.push({ kind: 'words', of: pieces })
    loose = []
  }

  for (const node of parseDocument(html).children) {
    if (node.type === 'directive') wrong.add('It is a part of a page, and not a whole one.')
    if (!isTag(node) || !(node.name === 'p' || node.name === 'img' || LISTS.has(node.name as Listing))) {
      loose.push(node)
      continue
    }
    close()
    const attributes = attributesOf(node)
    if (node.name === 'p') {
      const pieces = piecesOf(node.children)
      if (says(pieces)) blocks.push({ kind: 'words', of: pieces })
    } else if (node.name === 'img') {
      const { src = '', alt } = attributes
      const [width, height] = [pixels(attributes.width), pixels(attributes.height)]
      if (alt === undefined) wrong.add('<img> has no alt: say what it shows, or leave it empty where it shows nothing.')
      if (!width || !height) wrong.add(`<img> says its width and its height, each a number up to ${MOST_PIXELS}.`)
      blocks.push({ kind: 'picture', src, alt: alt ?? '', width: width ?? 1, height: height ?? 1 })
    } else {
      const items = node.children.flatMap((item) => {
        if (isTag(item) && item.name === 'li') {
          attributesOf(item)
          return [piecesOf(item.children, { item: true })]
        }
        if (isTag(item) || (isWords(item) && item.data.trim() !== '')) wrong.add(`${nameOf(node.name)} has nothing in it but <li>.`)
        return []
      })
      const said = items.filter(says)
      if (said.length > 0) blocks.push({ kind: LISTS.get(node.name as Listing)!, items: said })
    }
  }
  close()
  if (!blocks.some(({ kind }) => kind !== 'picture')) wrong.add('It says nothing in words: many people see no pictures.')
  return { blocks, wrong: [...wrong] }
}

const linksIn = (pieces: readonly Piece[]): string[] => pieces.flatMap((piece) => (typeof piece === 'string' || !('of' in piece) ? [] : [...(piece.kind === 'link' ? [piece.url] : []), ...linksIn(piece.of)]))

/** Where everything in it goes, and where its pictures are. */
export const addressesIn = (blocks: readonly Block[]): { links: string[]; pictures: string[] } => ({
  links: blocks.flatMap((block) => (block.kind === 'picture' ? [] : block.kind === 'words' ? linksIn(block.of) : block.items.flatMap(linksIn))),
  pictures: blocks.flatMap((block) => (block.kind === 'picture' ? [block.src] : [])),
})
