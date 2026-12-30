import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { latestDay, notedIn } from '@fairgarden/delivery/lib/noted'

const form = (said: Record<string, string>) => {
  const form = new FormData()
  for (const [name, value] of Object.entries(said)) form.set(name, value)
  return form
}
const NUMBER = '7020 0000 0000 0000 0002'

describe('what somebody writes down of a letter', () => {
  beforeEach(() => void vi.useFakeTimers({ now: new Date('2027-03-10T09:00:00Z') }))
  afterEach(() => void vi.useRealTimers())

  it('is the day, the number as the post office has it, and who took it', () => {
    expect(notedIn(form({ on: '2027-03-09', number: NUMBER }), { certified: true })).toEqual({ on: '2027-03-09', number: '70200000000000000002', who: null })
    expect(notedIn(form({ on: '2027-03-09', who: ' L. Ortiz ' }))).toEqual({ on: '2027-03-09', number: null, who: 'L. Ortiz' })
  })

  it('takes the day that it is anywhere, and none to come, no more than a year ago, and no other', () => {
    expect(latestDay()).toBe('2027-03-10')
    for (const on of ['2027-03-10', '2026-03-11']) expect(notedIn(form({ on })), on).toMatchObject({ on })
    for (const on of ['2027-03-11', '2026-03-08', '2027-02-30', '03/09/2027', '']) expect(notedIn(form({ on })), on).toMatchObject({ wrong: ['on'] })
    // It is tomorrow already on some islands.
    vi.setSystemTime(new Date('2027-03-10T11:00:00Z'))
    expect(latestDay()).toBe('2027-03-11')
    expect(notedIn(form({ on: '2027-03-11' }))).toMatchObject({ on: '2027-03-11' })
  })

  it('comes back as it was typed, with all of what will not do', () => {
    expect(notedIn(form({ on: '2027-04-09', number: NUMBER }), { certified: true })).toEqual({ wrong: ['on'], typed: { on: '2027-04-09', number: NUMBER, who: '' } })
    expect(notedIn(form({ on: '2027-04-09', number: '7020 0000' }), { certified: true })).toEqual({ wrong: ['on', 'number'], typed: { on: '2027-04-09', number: '7020 0000', who: '' } })
    expect(notedIn(form({ on: '2027-04-09', who: 'L. Ortiz' }))).toEqual({ wrong: ['on'], typed: { on: '2027-04-09', number: '', who: 'L. Ortiz' } })
  })
})
