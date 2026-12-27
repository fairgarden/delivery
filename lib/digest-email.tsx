import { Fragment, type ReactElement, type ReactNode } from 'react'
import { render } from 'react-email'
import { Email, plainTextOptions } from '@fairgarden/design/email/email'
import { Footer } from '@fairgarden/design/email/footer'
import { Image } from '@fairgarden/design/email/image'
import { IndexRow, IndexRowDek, IndexRowMeta, IndexRows, IndexRowsHeader, IndexRowsList, IndexRowTitle, IndexRowTitleLink } from '@fairgarden/design/email/index-rows'
import { Link } from '@fairgarden/design/email/link'
import { List } from '@fairgarden/design/email/list'
import { Section } from '@fairgarden/design/email/section'
import { Stack } from '@fairgarden/design/email/stack'
import { Text } from '@fairgarden/design/email/text'
import { Locale } from '@fairgarden/delivery/app/_locales'
import { PageUrl } from './api.ts'
import type { Words } from './censor.ts'
import { readDigestHtml, type Block, type Piece } from './digest-html.ts'
import { GROUND, SCALES } from './ground.ts'

/**
 * What a digest says: as an email, the digest version of each thing and where
 * the rest is; on paper, the whole of each, as nobody can follow a link there.
 */

export interface Entry {
  /** Whether every member is to have it. */
  required: boolean
  title: string
  /** A sentence or two; or else its app's own HTML, as `digest-html.ts` reads it. */
  summary?: string
  html?: string
  url: string
  /** The whole of it, in plain text. */
  text: string
  /** Who wrote it. */
  from: string
  on: Date
  readBy: Date | null
}

export interface Digest {
  /** What the organization is called. */
  name: string
  /** Where a letter to it goes, a line at a time: an email to many has to say. Empty where nobody has written that down. */
  address: readonly string[]
  entries: readonly Entry[]
  /** How often it comes, where that is the same of all that is in it. */
  often: 'Weekly' | 'Monthly' | undefined
  on: Date
  locale: string
  paper: boolean
  /** Where they choose how often, and where they stop it with one press. */
  chooseUrl: string
  stopUrl: string
}

/** Gmail cuts off what is longer than about 102 KB, with where to stop it at the end. */
const MOST_BYTES = 96 * 1024

const drawnPieces = (pieces: readonly Piece[]): ReactNode =>
  pieces.map((piece, place) => {
    // By itself, as design's List takes what has words in it for one item.
    if (typeof piece === 'string') return piece
    if (piece.kind === 'break') return <br key={place} />
    const of = drawnPieces(piece.of)
    if (piece.kind !== 'link') return piece.kind === 'strong' ? <strong key={place}>{of}</strong> : <em key={place}>{of}</em>
    // Looked at when it was sent here, and once more with what is somebody's own in it.
    return PageUrl.safeParse(piece.url).success ? (
      <Link key={place} href={piece.url}>
        {of}
      </Link>
    ) : (
      <Fragment key={place}>{of}</Fragment>
    )
  })

/** What an app wrote for it, as everything else in the digest looks. */
const drawn = (blocks: readonly Block[]): ReactNode[] =>
  blocks.map((block, place) =>
    block.kind === 'picture' ? (
      <Image key={place} fill radius="frame" src={block.src} alt={block.alt} width={block.width} height={block.height} />
    ) : block.kind === 'words' && place === 0 ? (
      // As far under the line that says who wrote it as a summary is.
      <IndexRowDek key={place}>{drawnPieces(block.of)}</IndexRowDek>
    ) : block.kind === 'words' ? (
      <Text key={place} type="bodyUi">
        {drawnPieces(block.of)}
      </Text>
    ) : (
      <List key={place} kind={block.kind} type="bodyUi">
        {block.items.map((item, index) => (
          <Fragment key={index}>{drawnPieces(item)}</Fragment>
        ))}
      </List>
    )
  )

const paragraphs = (text: string): string[] => text.replace(/\r\n?/g, '\n').trim().split(/\n{2,}/)

export const writeDigest = async ({ name, address, entries, often, on, locale, paper, chooseUrl, stopUrl }: Digest): Promise<Words> => {
  const at = { locale }
  const [title, day, subject, required, news, how, answers, onPaper, links, change, stop] = await Promise.all([
    Locale.DigestTitle.text({ name }, at),
    Locale.DigestDay.text({ on }, at),
    Locale.DigestSubject.text({ name, on }, at),
    Locale.DigestRequired.text(undefined, at),
    Locale.DigestNews.text(undefined, at),
    (often === 'Weekly' ? Locale.DigestWeekly : often === 'Monthly' ? Locale.DigestMonthly : Locale.DigestOther).text(undefined, at),
    Locale.DigestAnswers.text({ name }, at),
    Locale.DigestPaper.text({ name, url: chooseUrl.replace(/^https?:\/\//, '') }, at),
    Locale.DigestLinks.text(undefined, at),
    Locale.DigestChange.text(undefined, at),
    Locale.DigestStop.text(undefined, at),
  ])
  /** Who wrote each, and when: or by when to read it, where that is said. */
  const whole = await Promise.all(
    entries.map(async (entry) => ({
      ...entry,
      under: await (entry.readBy ? Locale.DigestReadBy.text({ from: entry.from, by: entry.readBy }, at) : Locale.DigestFrom.text({ from: entry.from, on: entry.on }, at)),
    }))
  )
  const parts = [
    { heading: required, items: whole.filter((entry) => entry.required) },
    { heading: news, items: whole.filter((entry) => !entry.required) },
  ].filter(({ items }) => items.length > 0)
  // A heading over the only part there is would say what the title has.
  const headed = parts.length > 1 || parts[0]?.heading === required

  const foot = { kind: 'minimal' as const, preset: GROUND, ...(address.length > 0 ? { address } : {}) } as const

  /** The digest version of one: with `brief`, no more than how its app's own begins. */
  const inShort = ({ summary, html }: Entry, brief: boolean) => {
    const blocks = html === undefined ? [] : readDigestHtml(html).blocks
    const begins = blocks.find((block) => block.kind === 'words')
    if (blocks.length > (begins ? 1 : 0) && !(brief && begins)) return <Stack gap="2-5">{drawn(blocks)}</Stack>
    return <IndexRowDek>{begins ? drawnPieces(begins.of) : summary}</IndexRowDek>
  }

  const drawnWith = (brief: boolean): ReactElement => (
    <Email preview={parts.flatMap(({ items }) => items.map((entry) => entry.title)).join(' · ').slice(0, 200)} title={title} lang={locale} ground={GROUND} {...SCALES}>
      <Section density="compact" padding="top">
        <Stack gap={1}>
          <Text type="h2" as="h1">
            {title}
          </Text>
          <Text type="lead">{day}</Text>
        </Stack>
      </Section>
      {paper ? (
        parts.map(({ heading, items }) => (
          <Section key={heading} density="compact" gap={5}>
            {headed ? (
              <Text type="eyebrow" as="h2">
                {heading}
              </Text>
            ) : null}
            {items.map((entry, place) => (
              <Stack key={place} gap="2-5">
                <Stack gap={1}>
                  <Text type="itemhead" as={headed ? 'h3' : 'h2'}>
                    {entry.title}
                  </Text>
                  <Text type="caption">{entry.under}</Text>
                </Stack>
                {paragraphs(entry.text).map((paragraph, index) => (
                  <Text key={index} style={{ whiteSpace: 'pre-line' }}>
                    {paragraph}
                  </Text>
                ))}
              </Stack>
            ))}
          </Section>
        ))
      ) : (
        <Section density="compact" gap={7}>
          {parts.map(({ heading, items }) => (
            <IndexRows key={heading} kind="article">
              {headed ? (
                <IndexRowsHeader>
                  <Text type="eyebrow" as="h2">
                    {heading}
                  </Text>
                </IndexRowsHeader>
              ) : null}
              <IndexRowsList>
                {items.map((entry, place) => (
                  <IndexRow key={place}>
                    <IndexRowTitle as={headed ? 'h3' : 'h2'}>
                      <IndexRowTitleLink href={entry.url}>{entry.title}</IndexRowTitleLink>
                    </IndexRowTitle>
                    <IndexRowMeta>{entry.under}</IndexRowMeta>
                    {inShort(entry, brief)}
                  </IndexRow>
                ))}
              </IndexRowsList>
            </IndexRows>
          ))}
        </Section>
      )}
      {paper ? <Footer {...foot} colophon={`${how} ${onPaper}`} /> : <Footer {...foot} colophon={`${how} ${answers}`} legal={[{ label: change, href: chooseUrl }, { label: stop, href: stopUrl }]} legalLabel={links} />}
    </Email>
  )
  let email = drawnWith(false)
  let html = await render(email)
  if (!paper && Buffer.byteLength(html) > MOST_BYTES) {
    email = drawnWith(true)
    html = await render(email)
  }
  return { subject, html, text: await render(email, { plainText: true, htmlToTextOptions: plainTextOptions }) }
}
