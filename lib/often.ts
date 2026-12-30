import type { Category, Choice, InShort, Often } from './schema.ts'
import { BY_POST_DAYS, TO_MAIL_DAYS } from './send-at.ts'

/**
 * When something goes, by what it is and how often whoever gets it likes to
 * hear from the organization.
 *
 * News that can wait goes in a digest: once a week, once a month, or not at
 * all. What every member is to have goes in one too, where that is in time, and
 * by itself where it is not. What is for one person now never waits, and is
 * nobody's to turn off.
 */

/** What somebody has said, or what they are taken to have said until they do. */
export interface Choices {
  often: Often
  /** What brings their digest. `Mail` is a letter for somebody to print, where the organization does that, and comes once a month: see `asKept`. */
  method: 'Email' | 'Mail'
  groups: readonly Choice[]
  /** What it is about, by its tags: whoever writes it. */
  tags: readonly Choice[]
}

/** Once a week: seldom enough for somebody who wants quiet, and often enough to be in time for most things. */
export const UNTOLD: Choices = { often: 'Weekly', method: 'Email', groups: [], tags: [] }

/** Monday, 13:00 UTC: morning in all of the United States, and Monday everywhere in it. */
const DIGEST_DAY = 1
const DIGEST_HOUR = 13

const DAY_MS = 24 * 60 * 60 * 1000

/** From the day a digest is there to print until it is with whoever gets it: longer than the days in the post alone, which `mailBy` counts from the day it is mailed. */
const ON_PAPER_MS = (TO_MAIL_DAYS + BY_POST_DAYS) * DAY_MS

/** The next digest there is after a moment: each Monday's, or the first Monday of a month. */
export const nextDigest = (often: 'Weekly' | 'Monthly', after: Date): Date => {
  const day = new Date(Date.UTC(after.getUTCFullYear(), after.getUTCMonth(), after.getUTCDate(), DIGEST_HOUR))
  while (day.getUTCDay() !== DIGEST_DAY || day.getTime() <= after.getTime() || (often === 'Monthly' && day.getUTCDate() > 7)) day.setUTCDate(day.getUTCDate() + 1)
  return day
}

/** What one of those who write is known by, or what they write about, however an app writes it. Empty for the organization itself. */
export const groupKey = (name: string | null | undefined): string => (name ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()

/** The soonest first. */
const SOONEST: readonly Often[] = ['AsItComes', 'Weekly', 'Monthly']

/**
 * How often somebody would have something, by who writes it and what it is
 * about. What they turned off stays off, whatever else they said of it: the
 * button in an email turns off a group, and that has to be so. Otherwise it is
 * the soonest of what they said, as they asked to hear of that then.
 */
export const oftenOf = ({ often, groups, tags }: Choices, { fromName, tags: about }: Pick<Item, 'fromName' | 'tags'>): Often => {
  const keys = new Set(about.map(groupKey))
  const said = [...groups.filter(({ name }) => groupKey(name) === groupKey(fromName)), ...tags.filter(({ name }) => keys.has(groupKey(name)))].map((choice) => choice.often)
  if (said.includes('Never')) return 'Never'
  return SOONEST.find((each) => said.includes(each)) ?? often
}

/** What there is to go by, of something for somebody. */
export interface Item {
  category: Category
  fromName: string | null
  tags: readonly string[]
  inShort: InShort | null
  readBy: Date | null
  expiresAt: Date | null
  /** Until when there is anything to look up where they are with. Null where that is not asked. */
  provenUntil: Date | null
  /** With a code in it, or a link that lets somebody in: it goes the way it was asked to or not at all. */
  censored: boolean
}

/** Whether what every member is to have may go with somebody's digest, if that is in time: it has something to say there, and a day to be read by. */
export const mayGoWithDigest = ({ category, inShort, readBy }: Pick<Item, 'category' | 'inShort' | 'readBy'>): boolean => category === 'Required' && inShort !== null && readBy !== null

export type Plan =
  | { go: 'now' }
  /** On its own, on paper. */
  | { go: 'on-paper' }
  /** With everything else, on that day. */
  | { go: 'in-digest'; at: Date }
  /** They would rather not have it. */
  | { go: 'nowhere' }

/** What becomes of something for somebody. `paper` is whether the organization has anybody print digests at all: where it does not, theirs is an email. */
export const planFor = ({ category, fromName, tags, inShort, readBy, expiresAt, provenUntil, censored }: Item, choices: Choices, { now, paper }: { now: Date; paper: boolean }): Plan => {
  if (category === 'AtOnce' || category === 'Digest') return { go: 'now' }
  const byMail = paper && choices.method === 'Mail'
  const from = oftenOf(choices, { fromName, tags })

  if (category === 'CanWait') {
    if (from === 'Never' || !inShort) return { go: 'nowhere' }
    if (from === 'AsItComes') return { go: 'now' }
    const at = nextDigest(from, now)
    return expiresAt && expiresAt <= at ? { go: 'nowhere' } : { go: 'in-digest', at }
  }

  // Whom they would rather not hear from still has this to tell them: then it goes with the rest.
  const often = from === 'Never' ? choices.often : from
  const itself: Plan = byMail && !censored ? { go: 'on-paper' } : { go: 'now' }
  if (!inShort || !readBy || often === 'Never' || often === 'AsItComes') return itself
  const at = nextDigest(often, now)
  // An email is there the same day. A letter is not, and its envelope is what asks where they are.
  const there = at.getTime() + (byMail ? ON_PAPER_MS : 0)
  const isInTime = readBy.getTime() >= there && !(expiresAt && expiresAt <= at) && !(provenUntil && provenUntil.getTime() <= there)
  return isInTime ? { go: 'in-digest', at } : itself
}

const onPaper = (often: Often): Often => (often === 'Never' ? 'Never' : 'Monthly')

/** What somebody chose, as it is kept. On paper everything comes once a month: each is a letter for somebody to print and mail. */
export const asKept = ({ often, method, groups, tags }: Choices): Choices => {
  const kept = (choice: Choice): Choice => ({ name: choice.name, often: method === 'Mail' ? onPaper(choice.often) : choice.often })
  return { often: method === 'Mail' ? onPaper(often) : often, method, groups: groups.map(kept), tags: tags.map(kept) }
}
