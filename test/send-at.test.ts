import { describe, expect, it, vi } from 'vitest'
import { MailingSpec, wrongWith } from '@fairgarden/delivery/lib/api'
import { neededUntil } from '@fairgarden/delivery/lib/proofs'
import { dayAt, isDueToday, isTimeZone, mailBy } from '@fairgarden/delivery/lib/send-at'

const NEW_YORK = 'America/New_York'
const at = (text: string) => new Date(text)

describe('the last day to mail a letter', () => {
  it('is five days before it is to be read, by the calendar where they are', () => {
    // Late in the evening there, and the next day in UTC.
    const readBy = at('2027-01-11T04:30:00Z')
    expect(mailBy({ readBy, sendAt: null, timeZone: NEW_YORK })).toBe('2027-01-05')
    expect(mailBy({ readBy, sendAt: null, timeZone: null })).toBe('2027-01-06')
  })

  it('is the day the emails go, where that is sooner: a notice is given by then', () => {
    // A meeting on January 12, whose notice is due ten days before.
    const readBy = at('2027-01-12T23:30:00Z')
    expect(mailBy({ readBy, sendAt: at('2027-01-02T14:00:00Z'), timeZone: NEW_YORK })).toBe('2027-01-02')
    expect(mailBy({ readBy, sendAt: at('2027-01-07T14:00:00Z'), timeZone: NEW_YORK })).toBe('2027-01-07')
  })

  it('is five days before it is to be read all the same, where the emails go later than that', () => {
    const readBy = at('2027-01-12T23:30:00Z')
    expect(mailBy({ readBy, sendAt: at('2027-01-10T14:00:00Z'), timeZone: NEW_YORK })).toBe('2027-01-07')
    // The day before in New York, and the same day in UTC.
    expect(mailBy({ readBy, sendAt: at('2027-01-08T03:00:00Z'), timeZone: NEW_YORK })).toBe('2027-01-07')
    expect(mailBy({ readBy, sendAt: at('2027-01-08T03:00:00Z'), timeZone: null })).toBe('2027-01-07')
  })

  it('is the day the emails go, where nothing says by when it is to be read', () => {
    expect(mailBy({ readBy: null, sendAt: at('2026-12-31T02:00:00Z'), timeZone: NEW_YORK })).toBe('2026-12-30')
    expect(mailBy({ readBy: null, sendAt: null, timeZone: null })).toBeUndefined()
  })

  it('is no day off where summer time begins in between, or ends', () => {
    // March 14, 2027 has 23 hours in New York, and November 7 has 25.
    expect(mailBy({ readBy: at('2027-03-16T04:15:00Z'), sendAt: null, timeZone: NEW_YORK })).toBe('2027-03-11')
    expect(mailBy({ readBy: at('2027-11-10T04:45:00Z'), sendAt: null, timeZone: NEW_YORK })).toBe('2027-11-04')
  })

  it('has come on that day, wherever this runs', () => {
    vi.useFakeTimers({ now: at('2026-12-31T01:00:00Z') })
    try {
      expect(isDueToday('2026-12-30', { timeZone: NEW_YORK })).toBe(true)
      expect(isDueToday('2026-12-31', { timeZone: NEW_YORK })).toBe(false)
      expect(isDueToday('2026-12-31', { timeZone: null })).toBe(true)
      expect(dayAt(new Date(), 'Pacific/Kiritimati')).toBe('2026-12-31')
    } finally {
      vi.useRealTimers()
    }
  })
})

it('a time zone goes by its name', () => {
  expect(['America/New_York', 'UTC', 'America/Argentina/Buenos_Aires', 'Etc/GMT+5'].map(isTimeZone)).toEqual([true, true, true, true])
  expect(['', '-05:00', '+05:00', 'New York', 'America/Nowhere', '../etc'].map(isTimeZone)).toEqual([false, false, false, false, false, false])
})

describe('what an app may ask for', () => {
  const NOW = Date.parse('2026-12-28T12:00:00Z')
  const inDays = (days: number) => new Date(NOW + days * 86_400_000).toISOString()
  const wrong = (more: object) => {
    vi.useFakeTimers({ now: NOW })
    try {
      const { error } = MailingSpec.safeParse({ recipients: [{ account: 'rosa', proof: 'a.b.c' }], subject: 'Notice', html: '<p>Come.</p>', text: 'Come.', ...more })
      return error && wrongWith(error)
    } finally {
      vi.useRealTimers()
    }
  }
  const digest = { summary: 'The board meets.', url: 'https://meetings.garden.test/m/1' }

  it.each([
    ['a time', { sendAt: inDays(3), timeZone: NEW_YORK }],
    ['one with an offset', { sendAt: '2026-12-30T09:00:00-05:00' }],
    ['one that has passed', { sendAt: inDays(-1) }],
    ['one 40 days ahead', { sendAt: inDays(40) }],
    ['one before both', { sendAt: inDays(3), category: 'Required', digest, readBy: inDays(4), expiresAt: inDays(5) }],
  ])('is %s', (_, more) => expect(wrong(more)).toBeUndefined())

  it.each([
    ['too far ahead', { sendAt: inDays(40.01) }, /spec|sendAt: That is more than 40 days ahead/],
    ['no offset', { sendAt: '2026-12-30T09:00:00' }, /^sendAt: /],
    ['at the time it is to be read by', { sendAt: inDays(3), category: 'Required', digest, readBy: inDays(3) }, /sendAt: It has to be before readBy/],
    ['once it is of no more use', { sendAt: inDays(3), expiresAt: inDays(2) }, /sendAt: It has to be before expiresAt/],
    ['news', { sendAt: inDays(3), category: 'CanWait', digest }, /sendAt: News has no time of its own/],
    ['a time zone there is not', { sendAt: inDays(3), timeZone: 'America/Nowhere' }, /timeZone: A time zone by its name/],
    ['a time zone of nothing', { timeZone: NEW_YORK }, /timeZone: It says whose time sendAt is/],
  ])('is not %s', (_, more, says) => expect(wrong(more)).toMatch(says))
})

it('what an app signs is good until a day after, and no longer than it is of use', () => {
  const NOW = Date.parse('2026-12-28T12:00:00Z')
  const day = (days: number) => NOW + days * 86_400_000
  const by = (days: number) => new Date(day(days)).toISOString()
  expect(neededUntil({ category: 'AtOnce', sendAt: by(10) }, NOW)).toBe(day(11))
  expect(neededUntil({ category: 'AtOnce', sendAt: by(-1) }, NOW)).toBe(NOW)
  expect(neededUntil({ category: 'Required', sendAt: by(10) }, NOW)).toBe(day(11))
  expect(neededUntil({ category: 'Required', sendAt: by(10), readBy: by(12) }, NOW)).toBe(day(12))
  expect(neededUntil({ category: 'Required', sendAt: by(10), readBy: by(90) }, NOW)).toBe(day(40))
  expect(neededUntil({ category: 'Required', sendAt: by(40), readBy: by(90) }, NOW)).toBe(day(41))
  expect(neededUntil({ category: 'AtOnce', sendAt: by(10), expiresAt: by(10.5) }, NOW)).toBe(day(10.5))
})
