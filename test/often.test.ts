import { describe, expect, it } from 'vitest'
import { asKept, groupKey, nextDigest, oftenOf, planFor, UNTOLD, type Choices, type Item } from '../lib/often.ts'

const at = (iso: string) => new Date(iso)
const short = { title: 'Spring planting', summary: 'Bring gloves.', url: 'https://garden.example/planting' }
const item = (more: Partial<Item> = {}): Item => ({ category: 'CanWait', fromName: null, tags: [], inShort: short, readBy: null, expiresAt: null, provenUntil: null, censored: false, ...more })
const choices = (more: Partial<Choices> = {}): Choices => ({ ...UNTOLD, ...more })
/** A Wednesday. */
const now = at('2027-01-13T10:00:00Z')
const plan = (what: Item, who: Choices, paper = false) => planFor(what, who, { now, paper })

describe('when a digest goes', () => {
  it.each([
    ['Weekly', '2027-01-13T10:00:00Z', '2027-01-18T13:00:00.000Z'],
    // On the day: before its hour that day's, and from then on the next.
    ['Weekly', '2027-01-18T12:59:59Z', '2027-01-18T13:00:00.000Z'],
    ['Weekly', '2027-01-18T13:00:00Z', '2027-01-25T13:00:00.000Z'],
    ['Weekly', '2027-12-31T00:00:00Z', '2028-01-03T13:00:00.000Z'],
    ['Monthly', '2027-01-13T10:00:00Z', '2027-02-01T13:00:00.000Z'],
    ['Monthly', '2027-02-01T13:00:00Z', '2027-03-01T13:00:00.000Z'],
    // A month whose first Monday is its seventh.
    ['Monthly', '2027-05-15T00:00:00Z', '2027-06-07T13:00:00.000Z'],
  ] as const)('%s, after %s', (often, after, next) => expect(nextDigest(often, at(after)).toISOString()).toBe(next))

  it('is a Monday, in the first week for a monthly one, whenever it is asked', () => {
    for (let day = 0; day < 800; day += 1) {
      const after = new Date(now.getTime() + day * 86_400_000 + day * 977_000)
      const [week, month] = [nextDigest('Weekly', after), nextDigest('Monthly', after)]
      expect([week.getUTCDay(), month.getUTCDay()]).toEqual([1, 1])
      expect(month.getUTCDate()).toBeLessThanOrEqual(7)
      expect(week.getTime()).toBeGreaterThan(after.getTime())
      expect(week.getTime() - after.getTime()).toBeLessThanOrEqual(7 * 86_400_000)
      expect(month.getTime() - after.getTime()).toBeLessThanOrEqual(35 * 86_400_000)
    }
  })
})

describe('who is writing', () => {
  it('is the same however an app spaces it', () => expect(groupKey('  Garden\u00a0 Committee ')).toBe(groupKey('garden committee')))
  it('goes by the choice for them, or else by the one for all', () => {
    const who = choices({ often: 'Monthly', groups: [{ name: 'Garden Committee', often: 'AsItComes' }, { name: '', often: 'Never' }] })
    expect(['garden committee', 'Treasurer', null].map((fromName) => oftenOf(who, item({ fromName })))).toEqual(['AsItComes', 'Monthly', 'Never'])
  })
})

describe('what it is about', () => {
  const who = choices({ often: 'Monthly', groups: [{ name: 'Garden Committee', often: 'Weekly' }, { name: 'Events Committee', often: 'Never' }], tags: [{ name: 'Seed swaps', often: 'AsItComes' }, { name: 'Dues', often: 'Never' }, { name: 'Tools', often: 'Monthly' }] })
  it.each([
    ['nothing they said anything of', null, ['Compost'], 'Monthly'],
    ['one thing, however an app writes it', null, ['  seed  SWAPS'], 'AsItComes'],
    ['one, from a group they hear from less often', 'Garden Committee', ['Seed swaps'], 'AsItComes'],
    ['one they hear of less often, from a group that they hear from sooner', 'Garden Committee', ['Tools'], 'Weekly'],
    ['two things', null, ['Tools', 'Seed swaps'], 'AsItComes'],
    // The button in an email turns off a group, whatever that writes about.
    ['one they want, from a group they turned off', 'Events Committee', ['Seed swaps'], 'Never'],
    ['one they turned off, from a group they want', 'Garden Committee', ['Dues'], 'Never'],
    ['one of each', null, ['Seed swaps', 'Dues'], 'Never'],
  ] as const)('is %s', (_, fromName, tags, often) => expect(oftenOf(who, { fromName, tags })).toBe(often))
})

describe('what becomes of something', () => {
  it('is that a code goes now, whatever anybody chose', () => {
    expect(plan(item({ category: 'AtOnce' }), choices({ often: 'Never' }))).toEqual({ go: 'now' })
    expect(plan(item({ category: 'AtOnce' }), choices({ method: 'Mail' }), true)).toEqual({ go: 'now' })
    expect(plan(item({ category: 'Digest' }), choices({ often: 'Never' }))).toEqual({ go: 'now' })
  })

  it('is what they chose, for news', () => {
    expect(plan(item(), UNTOLD)).toEqual({ go: 'in-digest', at: at('2027-01-18T13:00:00Z') })
    expect(plan(item(), choices({ often: 'Monthly' }))).toEqual({ go: 'in-digest', at: at('2027-02-01T13:00:00Z') })
    expect(plan(item(), choices({ often: 'AsItComes' }))).toEqual({ go: 'now' })
    expect(plan(item(), choices({ often: 'Never' }))).toEqual({ go: 'nowhere' })
    expect(plan(item({ fromName: 'Events Committee' }), choices({ groups: [{ name: 'Events Committee', often: 'Never' }] }))).toEqual({ go: 'nowhere' })
    // The other way around too: nothing but what one group has to say.
    expect(plan(item({ fromName: 'Events Committee' }), choices({ often: 'Never', groups: [{ name: 'Events Committee', often: 'Weekly' }] }))).toMatchObject({ go: 'in-digest' })
  })

  it('is nothing, for news that is over before the digest', () => {
    expect(plan(item({ expiresAt: at('2027-01-16T00:00:00Z') }), UNTOLD)).toEqual({ go: 'nowhere' })
    expect(plan(item({ expiresAt: at('2027-01-19T00:00:00Z') }), UNTOLD)).toMatchObject({ go: 'in-digest' })
  })

  it('is that what every member is to have always goes', () => {
    const required = item({ category: 'Required', readBy: at('2027-01-20T00:00:00Z') })
    expect(plan(required, UNTOLD)).toEqual({ go: 'in-digest', at: at('2027-01-18T13:00:00Z') })
    expect(plan(required, choices({ often: 'Monthly' }))).toEqual({ go: 'now' })
    expect(plan(required, choices({ often: 'Never' }))).toEqual({ go: 'now' })
    expect(plan(item({ category: 'Required' }), UNTOLD)).toEqual({ go: 'now' })
    expect(plan(item({ category: 'Required', inShort: null, readBy: at('2027-06-01T00:00:00Z') }), UNTOLD)).toEqual({ go: 'now' })
    // From somebody they would rather not hear from: with the rest, and not left out.
    expect(plan({ ...required, fromName: 'Board' }, choices({ groups: [{ name: 'Board', often: 'Never' }] }))).toMatchObject({ go: 'in-digest' })
    expect(plan({ ...required, expiresAt: at('2027-01-17T00:00:00Z') }, UNTOLD)).toEqual({ go: 'now' })
  })

  it('is by itself where what its app signed runs out before a digest would be with them', () => {
    const required = (provenUntil: string) => item({ category: 'Required', readBy: at('2027-06-01T00:00:00Z'), provenUntil: at(provenUntil) })
    expect(plan(required('2027-01-18T12:00:00Z'), UNTOLD)).toEqual({ go: 'now' })
    expect(plan(required('2027-01-18T14:00:00Z'), UNTOLD)).toMatchObject({ go: 'in-digest' })
    // A letter is some days on somebody's desk and in the post, and only its envelope asks where they are.
    const who = asKept(choices({ method: 'Mail' }))
    expect(plan(required('2027-02-08T12:00:00Z'), who, true)).toEqual({ go: 'on-paper' })
    expect(plan(required('2027-02-08T14:00:00Z'), who, true)).toEqual({ go: 'in-digest', at: at('2027-02-01T13:00:00Z') })
    // News goes along with whatever else there is.
    expect(plan(item({ provenUntil: at('2027-01-14T00:00:00Z') }), UNTOLD)).toMatchObject({ go: 'in-digest' })
  })

  it('is on paper, for whoever has that, and in time for the post', () => {
    const who = asKept(choices({ method: 'Mail' }))
    expect(plan(item({ category: 'Required', readBy: at('2027-02-03T00:00:00Z') }), who, true)).toEqual({ go: 'on-paper' })
    expect(plan(item({ category: 'Required', readBy: at('2027-02-10T00:00:00Z') }), who, true)).toEqual({ go: 'in-digest', at: at('2027-02-01T13:00:00Z') })
    expect(plan(item({ category: 'Required' }), who, true)).toEqual({ go: 'on-paper' })
    // Never one with a way in: it goes where it was meant to.
    expect(plan(item({ category: 'Required', censored: true }), who, true)).toEqual({ go: 'now' })
    // The organization does not do that any more.
    expect(plan(item({ category: 'Required' }), who, false)).toEqual({ go: 'now' })
  })
})

it('is once a month on paper, whatever else was picked, or not at all', () => {
  const groups = [{ name: 'Board', often: 'AsItComes' as const }, { name: 'Events Committee', often: 'Never' as const }]
  const tags = [{ name: 'Dues', often: 'Weekly' as const }]
  for (const often of ['AsItComes', 'Weekly', 'Monthly'] as const)
    expect(asKept({ often, method: 'Mail', groups, tags })).toEqual({ often: 'Monthly', method: 'Mail', groups: [{ name: 'Board', often: 'Monthly' }, { name: 'Events Committee', often: 'Never' }], tags: [{ name: 'Dues', often: 'Monthly' }] })
  expect(asKept({ often: 'Never', method: 'Mail', groups: [], tags: [] }).often).toBe('Never')
  expect(asKept({ often: 'AsItComes', method: 'Email', groups, tags })).toEqual({ often: 'AsItComes', method: 'Email', groups, tags })
})
