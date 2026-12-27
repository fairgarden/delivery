import { describe, expect, it } from 'vitest'
import { addressFrom, readAddress, readPattern, saysNoReply } from '@fairgarden/delivery/lib/address-pattern'

const parts = { app: 'members', mailbox: 'reminders', tenant: '11th.garden' }

describe('the three ways an organization has its addresses', () => {
  it.each([
    ['team@11th.garden', 'name', 'team@11th.garden'],
    ['{app}@11th.garden', 'app', 'members@11th.garden'],
    ['{mailbox}@{app}.11th.garden', 'domain', 'reminders@members.11th.garden'],
    ['mail@{app}.11th.garden', 'domain', 'mail@members.11th.garden'],
    ['{app}@{tenant}', 'app', 'members@11th.garden'],
    ['{mailbox}@{app}.{tenant}', 'domain', 'reminders@members.11th.garden'],
    ['Team@11th.Garden', 'name', 'team@11th.garden'],
  ])('%s', (written, form, address) => {
    const pattern = readPattern(written)
    expect(pattern.form).toBe(form)
    expect(addressFrom(pattern, parts)).toBe(address)
    // An answer comes back with its delivery after a plus sign, and says the same.
    expect(addressFrom(pattern, parts, 'abc')).toBe(address.replace('@', '+abc@'))
  })

  it.each([
    ['{app}@11th.garden', 'members+abc@11th.garden', { app: 'members', mailbox: null }],
    ['{mailbox}@{app}.11th.garden', 'reminders+abc@members.11th.garden', { app: 'members', mailbox: 'reminders' }],
    // One address for everything says nothing of which app; another at the same domain may.
    ['team@11th.garden', 'team@11th.garden', { app: null, mailbox: null }],
    ['team@11th.garden', 'Members@11th.garden', { app: 'members', mailbox: null }],
    // Beside the domains of the apps is the one they are all under.
    ['{mailbox}@{app}.11th.garden', 'members@11th.garden', { app: 'members', mailbox: null }],
  ])('%s reads %s', (written, address, found) => {
    expect(readAddress(readPattern(written), address)).toEqual({ tenant: undefined, ...found })
  })

  it('says whose site it is, where each has a domain', () => {
    expect(readAddress(readPattern('{app}@{tenant}'), 'members@carver.garden')).toEqual({ tenant: 'carver.garden', app: 'members', mailbox: null })
    expect(readAddress(readPattern('{mailbox}@{app}.{tenant}'), 'reminders@members.carver.garden')).toEqual({ tenant: 'carver.garden', app: 'members', mailbox: 'reminders' })
  })

  it('knows nothing of an address at another domain', () => {
    for (const written of ['team@11th.garden', '{app}@11th.garden', '{mailbox}@{app}.11th.garden']) {
      for (const address of ['members@example.org', 'members@11th.garden.example.org', 'members@not11th.garden', 'members']) expect(readAddress(readPattern(written), address)).toBeUndefined()
    }
  })

  it('is quick with a long one', () => {
    const began = performance.now()
    readAddress(readPattern('{mailbox}@{app}.{tenant}'), `a@${'a-'.repeat(50_000)}`)
    expect(performance.now() - began).toBeLessThan(500)
  })
})

describe('an address that somebody reads', () => {
  it.each(['no-reply', 'noreply', 'no.reply', 'members-no-reply', 'do-not-reply', 'donotreply', 'do_not_reply', 'dont-reply', 'never-answer', 'unmonitored'])('refuses %s', (local) => {
    expect(saysNoReply(local)).toBe(true)
    expect(() => readPattern(`${local}@11th.garden`)).toThrow('somebody reads')
  })

  it.each(['reply', 'replies', 'reminders', 'notices', 'nora', 'north', 'casino-reply-team'])('takes %s', (local) => {
    expect(saysNoReply(local)).toBe(false)
  })

  it.each(['"Members" <members@11th.garden>', 'team', 'team@', 'team+x@11th.garden', '{mailbox}@11th.garden', '{app}@{app}.11th.garden', '{app}-x@11th.garden', 'team@{app}', 'team@localhost', '{tenant}@11th.garden', 'team@{thing}.garden'])('refuses %s', (written) => {
    expect(() => readPattern(written)).toThrow()
  })
})
