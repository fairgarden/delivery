import pg from 'pg'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { declaredMigrations, migrate, rollback } from '@fairgarden/distribution/migrations'
import { nextDigest, type Choices } from '@fairgarden/delivery/lib/often'
import { forgetWhatWasLeft, whatWasLeft } from './helpers/after'
import { isServer, ROOT, useDatabase } from './helpers/database'
import { fresh, type Service } from './helpers/fresh'
import { TENANT, useWorld } from './helpers/world'

vi.mock('next/server', async (original) => (await import('./helpers/after')).nextServer(original))

const database = useDatabase()
const world = useWorld()
const segment = `host~${TENANT}`
const MOCKED = { FG_DELIVERY_MOCK_EMAIL: 'true', FG_DELIVERY_EMAIL_ADDRESS: '{app}@11th.garden', FG_DELIVERY_SECRET: 'a test secret' }
let service: Service

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()
const NEW_YORK = 'America/New_York'
/** The notice of a meeting, as an app has it: Rosa and Sam by email, and May, who has no email, as she likes. */
const notice = {
  recipients: ['rosa', 'sam', 'may'].map((account) => ({ account, values: { firstName: account } })),
  from: { name: 'Secretary' },
  subject: 'Notice of the annual meeting, {{firstName}}',
  html: '<!doctype html><html><head><title>Notice</title></head><body><p>Dear {{firstName}}, come.</p></body></html>',
  text: 'Dear {{firstName}}, come.',
  category: 'Required',
}
const post = async (more: object = {}) => service.takeMailing(await world.signed('POST', 'mailings', { spec: { ...notice, sendAt: inDays(3), timeZone: NEW_YORK, ...more } }), segment)
/** One that is taken, and planned as soon as its app has its answer. */
const schedule = async (more: object = {}): Promise<string> => {
  const response = await post(more)
  expect(response.status, await response.clone().text()).toBe(201)
  const { metadata } = (await response.json()) as { metadata: { name: string } }
  await whatWasLeft()
  return metadata.name
}
const asked = async (name: string) => (await service.describeMailing(await world.signed('GET', `mailings/${name}`), segment, name)).json()
const change = async (name: string, spec: object, { by, about, metadata = { name } }: { by?: 'app' | 'id'; about?: string; metadata?: object } = {}) => {
  const response = await service.changeMailing(await world.signed('PATCH', `mailings/${name}`, { metadata, spec }, { by, about }), segment, name)
  await whatWasLeft()
  return { status: response.status, body: await response.json() }
}
const takeBack = async (name: string, how: { by?: 'app' | 'id'; about?: string } = {}) => {
  const response = await service.takeBackMailing(await world.signed('DELETE', `mailings/${name}`, undefined, how), segment, name)
  return { status: response.status, body: await response.json() }
}
const choose = (account: string, what: Partial<Choices> = { method: 'Mail' }) => service.saveChoices(TENANT, account, account, { often: 'Weekly', method: 'Email', groups: [], tags: [], ...what })

/** As much later as that: whatever has a day is that much nearer to it. */
const passes = (interval: string) =>
  database.pool.query(`
    update delivery_mailings set send_at = send_at - interval '${interval}', read_by = read_by - interval '${interval}';
    update delivery_deliveries set send_at = send_at - interval '${interval}', read_by = read_by - interval '${interval}', expires_at = expires_at - interval '${interval}', held_until = held_until - interval '${interval}';
    update delivery_attempts set next_try_at = next_try_at - interval '${interval}'`)
const work = () => service.work(TENANT)
const mailbox = async () => (await service.mailbox()).map(({ to }: { to: string }) => to).sort()
const letters = async () => (await service.toDo(TENANT)).toMail
/** Each person's, by their account. */
const each = async (name: string): Promise<Record<string, { id: string; phase: string; method: string; reason: string | null; held: Date | null }>> =>
  Object.fromEntries((await database.pool.query('select account, id, phase, method, reason, held_until as held from delivery_deliveries where mailing_id = $1', [name])).rows.map(({ account, ...one }) => [account, one]))
const acts = async (id: string) => (await service.findDelivery(TENANT, id))!.events.map(({ act, by }) => (by ? `${act} by ${by}` : act))
const EVERYBODY = ['rosa@example.org', 'sam@example.org']

beforeAll(async () => {
  service = await fresh(MOCKED)
  world.accounts.set('rosa', { name: 'Rosa Ortiz', email: 'rosa@example.org', address: { street_address: '422 E 11th St', locality: 'New York', region: 'NY', postal_code: '10009' } })
  world.accounts.set('sam', { name: 'Sam Lee', email: 'sam@example.org', address: { street_address: '640 E 12th St' } })
  world.accounts.set('may', { name: 'May Ito', address: { street_address: '1 Main St' } })
})
beforeEach(async () => {
  forgetWhatWasLeft()
  world.idAnswers = undefined
  world.meanwhile = undefined
  await database.pool.query('truncate delivery_mailings, delivery_deliveries, delivery_mock_messages, delivery_gates, delivery_preferences, delivery_settings, delivery_people cascade')
  await service.savePaperDigests(TENANT, 'ana', true)
  await choose('may')
})

describe('what is to go at a time', () => {
  it('waits for it, and says so to its app', async () => {
    const sendAt = inDays(3)
    const name = await schedule({ sendAt })
    expect(await mailbox()).toEqual([])
    const { spec, status } = await asked(name)
    expect(spec).toMatchObject({ sendAt, timeZone: NEW_YORK })
    expect(status).toEqual({ total: 3, waiting: 3, sent: 0, delivered: 0, failed: 0, cancelled: 0, letters: { toMail: 1, mailed: 0 } })
    await passes('2 days 23 hours')
    expect([await work(), await mailbox()]).toEqual([0, []])
  })

  it('goes then, once, and never before', async () => {
    const { metadata } = await (await post({ sendAt: new Date(Date.now() + 3_000).toISOString() })).json()
    const name = metadata.name as string
    // Each is planned, and the address of May's letter looked up.
    expect([await work(), await mailbox()]).toEqual([4, []])
    // Several come by at once, a little early, and wait for it.
    await Promise.all([1, 2, 3].map(() => service.work(TENANT, { waitsFor: 10_000 })))
    expect(await mailbox()).toEqual(EVERYBODY)
    const { rows } = await database.pool.query('select bool_and(created_at >= (select send_at from delivery_mailings)) as after from delivery_mock_messages')
    expect(rows).toEqual([{ after: true }])
    expect((await asked(name)).status).toMatchObject({ waiting: 1, sent: 2, letters: { toMail: 1, mailed: 0 } })
    // May's was printed in the meantime, or not: there is no email of it.
    expect(await each(name)).toMatchObject({ may: { phase: 'Waiting', method: 'Mail' } })
  })

  it('goes at once where that has passed', async () => {
    const name = await schedule({ sendAt: inDays(-1) })
    expect(await mailbox()).toEqual(EVERYBODY)
    expect((await asked(name)).status).toMatchObject({ sent: 2, letters: { toMail: 1, mailed: 0 } })
  })

  it('goes when a schedule calls, whichever process planned it', async () => {
    await schedule()
    await passes('3 days')
    service = await fresh(MOCKED)
    service.doWhatIsDue(new Request('https://elsewhere.test/api/webhooks/due', { method: 'POST', headers: { host: 'elsewhere.test' } }), 'host~elsewhere.test')
    await whatWasLeft()
    expect(await mailbox()).toEqual(EVERYBODY)
  })

  it('is one thing more to tell two by, that go by the same name', async () => {
    const sendAt = inDays(3)
    const name = await schedule({ sendAt, idempotencyKey: 'notice-7' })
    const again = async (more: object) => (await post({ idempotencyKey: 'notice-7', ...more })).status
    // However that moment is written.
    expect(await again({ sendAt: sendAt.replace('Z', '+00:00') })).toBe(200)
    expect(await Promise.all([again({ sendAt: inDays(4) }), again({ sendAt: undefined, timeZone: undefined }), again({ sendAt, timeZone: 'UTC' })])).toEqual([409, 409, 409])
    // Given another time, it is still what was asked for by that name.
    await change(name, { sendAt: inDays(5) })
    expect(await again({ sendAt })).toBe(200)
  })

  it('is refused where what its app signed is not good for that long', async () => {
    world.provesFor = 3.5
    try {
      const refused = await post()
      expect(refused.status).toBe(422)
      expect((await refused.json()).message).toMatch(/^spec\.recipients\.\d\.proof: This has to be good until/)
      expect((await post({ sendAt: inDays(2.4) })).status).toBe(201)
    } finally {
      world.provesFor = 60
    }
  })

  it('is refused with a day it cannot be, and goes to nobody', async () => {
    for (const more of [{ sendAt: inDays(41) }, { sendAt: inDays(3), expiresAt: inDays(2) }, { sendAt: 'tomorrow' }]) expect((await post(more)).status).toBe(422)
    expect(await service.countMailings(TENANT)).toBe(0)
  })
})

describe('before its time', () => {
  it('a letter is there to print and mail at once, and has no email after it', async () => {
    const name = await schedule({ category: 'Required', digest: { summary: 'Vote for the board.', url: 'https://meetings.garden.test/m/1' }, readBy: inDays(6) })
    const [letter, ...more] = await letters()
    expect(more).toEqual([])
    expect(letter).toMatchObject({ recipientName: 'May Ito', hasFiles: false })
    expect(await service.letterOf(TENANT, letter.id, 'ana')).toMatchObject({ html: expect.stringContaining('Dear may, come.') })
    await service.mailed(TENANT, letter.id, 'ana', { on: '2026-12-28', tracking: null })
    expect((await asked(name)).status.letters).toEqual({ toMail: 0, mailed: 1, lastMailedOn: '2026-12-28' })
    // One that comes back was mailed all the same.
    await service.cameBack(TENANT, letter.id, 'ana')
    expect((await asked(name)).status).toMatchObject({ failed: 1, letters: { toMail: 0, mailed: 1 } })
    await passes('3 days')
    await work()
    expect(await mailbox()).not.toContain('may@example.org')
  })

  it('what can reach nobody is found out, while there is time', async () => {
    world.accounts.set('kim', { name: 'Kim Park' })
    const name = await schedule({ recipients: [...notice.recipients, { account: 'kim', values: { firstName: 'kim' } }, { account: 'gone', values: { firstName: 'gone' } }] })
    expect(await each(name)).toMatchObject({ rosa: { phase: 'Waiting' }, may: { phase: 'Waiting', method: 'Mail' }, kim: { phase: 'Failed', reason: 'NoAddress' }, gone: { phase: 'Failed', reason: 'NoAccount' } })
    expect(await service.mailingsToDo(TENANT)).toMatchObject([{ id: name, failed: 2 }])
    // Tried again, it is no sooner for that.
    world.accounts.set('kim', { name: 'Kim Park', email: 'kim@example.org' })
    await service.sendRest(TENANT, name, 'ana', 'Email')
    await work()
    expect([await mailbox(), (await each(name)).kim.phase]).toEqual([[], 'Waiting'])
    await passes('3 days')
    await work()
    expect(await mailbox()).toEqual(['kim@example.org', ...EVERYBODY])
  })

  it('whom the organization’s documents do not let that app write to is found out too', async () => {
    world.allows = false
    try {
      const name = await schedule()
      expect(await each(name)).toMatchObject({ rosa: { phase: 'Failed', reason: 'NotAllowed' }, may: { phase: 'Failed', reason: 'NotAllowed' } })
    } finally {
      world.allows = true
    }
  })

  it('nobody is given up on where the id service is away: it is asked again', async () => {
    world.idAnswers = 503
    const name = (await (await post()).json()).metadata.name as string
    // Longer than anything is tried for that does not go.
    for (let time = 0; time < 12; time++) {
      await work()
      await database.pool.query("update delivery_gates set held_until = now() - interval '1 second'; update delivery_attempts set next_try_at = least(next_try_at, now())")
    }
    expect(await each(name)).toMatchObject({ rosa: { phase: 'Waiting', method: 'Email' }, may: { phase: 'Waiting', method: 'Email' } })
    expect(await letters()).toEqual([])
    // None of that counts: all the tries there are are left for when it is due.
    expect((await database.pool.query('select max(tries)::int as tries from delivery_attempts')).rows).toEqual([{ tries: 0 }])
    world.idAnswers = undefined
    await work()
    expect([(await letters()).length, await mailbox()]).toEqual([1, []])
    await passes('3 days')
    await work()
    expect(await mailbox()).toEqual(EVERYBODY)
  })

  it('whoever changes to paper has a letter from then on, with time to mail it', async () => {
    const name = await schedule()
    await choose('sam')
    await work()
    expect((await letters()).map(({ recipientName }) => recipientName).sort()).toEqual(['May Ito', 'Sam Lee'])
    await passes('3 days')
    await work()
    expect([await mailbox(), (await asked(name)).status.letters]).toEqual([['rosa@example.org'], { toMail: 2, mailed: 0 }])
  })

  it('it is asked once more as it is due, how each would have it', async () => {
    await service.savePaperDigests(TENANT, 'ana', false)
    const name = await schedule({ recipients: notice.recipients.slice(0, 2) })
    await choose('sam')
    expect(await letters()).toEqual([])
    // The organization prints for people from now on.
    await service.savePaperDigests(TENANT, 'ana', true)
    await passes('3 days')
    await work()
    expect([await mailbox(), await each(name)]).toMatchObject([['rosa@example.org'], { sam: { method: 'Mail', phase: 'Waiting' } }])
  })

  it('somebody’s can be mailed to them by hand, and be an email again', async () => {
    const name = await schedule({ expiresAt: inDays(9) })
    const { rosa, sam } = await each(name)
    for (const { id } of [rosa, sam]) await service.sendAgain(TENANT, id, 'ana', 'Mail')
    await work()
    expect(await letters()).toHaveLength(3)
    await service.sendAgain(TENANT, sam.id, 'ana', 'Email')
    await work()
    expect([(await letters()).length, await mailbox(), (await each(name)).sam]).toMatchObject([2, [], { phase: 'Waiting', method: 'Email' }])
    // It is over when it was to be, whoever had it go another way.
    expect((await service.findDelivery(TENANT, sam.id))!.delivery.expiresAt).not.toBeNull()
    // Nor does what they choose move it: somebody here said how.
    await choose('sam')
    await passes('3 days')
    await work()
    expect(await mailbox()).toEqual(['sam@example.org'])
    expect(await acts(rosa.id)).toEqual(['received', 'another_way by ana'])
  })

  it('it is planned though no email goes out at all, and is none of what waits for that', async () => {
    const { hold } = service.gates
    await hold('mock', 'Quota', 600_000)
    await schedule()
    expect(await letters()).toHaveLength(1)
    expect(await service.heldUp(service.siteOf(TENANT))).toBeUndefined()
    await passes('3 days')
    expect(await service.heldUp(service.siteOf(TENANT))).toMatchObject({ why: 'Quota', waiting: 2 })
    expect([await work(), await mailbox()]).toEqual([0, []])
  })
})

describe('with a digest', () => {
  const withDigest = { digest: { summary: 'Vote for the board.', url: 'https://meetings.garden.test/m/1' } }
  const digests = async () => (await database.pool.query("select account, method from delivery_deliveries where category = 'Digest' order by account")).rows
  const digestDay = async () => {
    await database.pool.query("update delivery_deliveries set held_until = now() where phase = 'Held' and digest_id is null")
    await service.gather(TENANT)
    await work()
  }

  it('is in none before its time, and in one after that which is in time', async () => {
    const name = await schedule({ ...withDigest, readBy: inDays(55) })
    await digestDay()
    expect([await digests(), await mailbox()]).toEqual([[], []])
    expect(await each(name)).toMatchObject({ rosa: { phase: 'Waiting', held: null } })
    await passes('3 days')
    await work()
    expect([await mailbox(), await each(name)]).toMatchObject([[], { rosa: { phase: 'Held', held: expect.any(Date) } }])
    expect((await asked(name)).status.waiting).toBe(3)
    await digestDay()
    expect([await digests(), await mailbox()]).toEqual([[{ account: 'may', method: 'Mail' }, { account: 'rosa', method: 'Email' }, { account: 'sam', method: 'Email' }], EVERYBODY])
    expect((await asked(name)).status).toMatchObject({ waiting: 1, sent: 2 })
    // May's is a letter, once a month: no email address is no reason that it could not reach May.
    expect([await each(name), (await letters()).length]).toMatchObject([{ may: { phase: 'Held' } }, 1])
  })

  it('is left alone in one that is written, whoever takes it back', async () => {
    const name = await schedule({ ...withDigest, readBy: inDays(55) })
    await passes('3 days')
    await work()
    await digestDay()
    const before = await each(name)
    expect(before).toMatchObject({ may: { phase: 'Held' }, rosa: { phase: 'Sent' }, sam: { phase: 'Sent' } })
    expect(await takeBack(name)).toMatchObject({ status: 200, body: { status: { takenBack: 0, gone: 3 } } })
    expect(await service.stop(TENANT, name, 'ana')).toBe(0)
    expect(await each(name)).toEqual(before)
    expect((await letters()).map(({ recipientName }) => recipientName)).toEqual(['May Ito'])
  })

  it('goes by itself at its time where the next one is too late', async () => {
    const name = await schedule({ ...withDigest, readBy: inDays(3.01) })
    expect((await letters()).map(({ recipientName }) => recipientName)).toEqual(['May Ito'])
    await passes('3 days')
    await work()
    expect([await mailbox(), (await asked(name)).status]).toMatchObject([EVERYBODY, { waiting: 1, sent: 2 }])
  })

  it('goes by itself on paper where what its app signed runs out before the next one is mailed', async () => {
    world.accounts.set('eli', { name: 'Eli Stone', email: 'eli@example.org', address: { street_address: '3 Main St' } })
    await choose('eli')
    const recipients = ['may', 'eli'].map((account) => ({ account, values: { firstName: account } }))
    const name = await schedule({ ...withDigest, recipients, readBy: inDays(80) })
    await passes('3 days')
    await database.pool.query("update delivery_deliveries set proof_expires_at = $1::timestamptz + case account when 'may' then interval '3 hours' else interval '8 days' end", [nextDigest('Monthly', new Date())])
    await work()
    expect(await each(name)).toMatchObject({ may: { phase: 'Waiting', method: 'Mail' }, eli: { phase: 'Held' } })
  })

  it('goes by itself where what its app signed runs out before the next one', async () => {
    const name = await schedule({ ...withDigest, readBy: inDays(80), sendAt: inDays(3) })
    await passes('3 days')
    await database.pool.query("update delivery_deliveries set proof_expires_at = now() + interval '1 hour' where account = 'rosa'")
    await work()
    expect(await each(name)).toMatchObject({ rosa: { phase: 'Sent' }, sam: { phase: 'Held' } })
  })
})

describe('another time', () => {
  it('is when it goes, and the letters stay', async () => {
    const name = await schedule()
    const [letter] = await letters()
    const sendAt = inDays(9)
    const { status, body } = await change(name, { sendAt })
    expect([status, body]).toMatchObject([200, { kind: 'Mailing', spec: { sendAt, timeZone: NEW_YORK }, status: { waiting: 3, letters: { toMail: 1, mailed: 0 } } }])
    await passes('3 days')
    expect([await work(), await mailbox()]).toEqual([0, []])
    await passes('6 days')
    await work()
    expect([await mailbox(), (await letters()).map(({ id }) => id)]).toEqual([EVERYBODY, [letter.id]])
    expect(await acts(letter.id)).toEqual(['received', 'on_paper', 'another_time'])
  })

  it('can be sooner, and is now where it has passed', async () => {
    const name = await schedule({ sendAt: inDays(9) })
    await change(name, { sendAt: inDays(1) })
    await passes('1 day')
    await work()
    expect(await mailbox()).toEqual(EVERYBODY)
    const other = await schedule()
    await change(other, { sendAt: inDays(-1) })
    expect(await mailbox()).toHaveLength(4)
  })

  it('is given while somebody’s is being looked up, and counts', async () => {
    const response = await post({ recipients: notice.recipients.slice(0, 1), sendAt: inDays(30) })
    const { metadata } = await response.json()
    world.meanwhile = async () => void (await service.changeTime(TENANT, metadata.name, 'members', inDays(1)))
    await whatWasLeft()
    await passes('1 day')
    await work()
    expect(await mailbox()).toEqual(['rosa@example.org'])
  })

  it('is given while somebody’s is being looked up, and stays where another has taken it up since', async () => {
    const { metadata } = await (await post({ recipients: notice.recipients.slice(0, 1), sendAt: inDays(30) })).json()
    world.meanwhile = async () => {
      await service.changeTime(TENANT, metadata.name, 'members', inDays(1))
      await database.pool.query("update delivery_attempts set phase = 'Sending', next_try_at = now() + interval '3 minutes'")
    }
    await whatWasLeft()
    // The first still had the other time, and has nothing to say about this one.
    const { rows } = await database.pool.query("select phase, next_try_at < now() + interval '1 hour' as soon from delivery_attempts")
    expect(rows).toEqual([{ phase: 'Sending', soon: true }])
  })

  it('is refused where it could not be, and changes nothing', async () => {
    const sendAt = inDays(3)
    const name = await schedule({ sendAt, category: 'Required', digest: { summary: 'Vote.', url: 'https://meetings.garden.test/m/1' }, readBy: inDays(12) })
    const says = async (spec: object, how?: Parameters<typeof change>[2]) => {
      const { status, body } = await change(name, spec, how)
      return [status, body.message]
    }
    expect(await says({ sendAt: inDays(12) })).toEqual([422, 'spec.sendAt: It has to be before readBy.'])
    expect(await says({ sendAt: inDays(41) })).toEqual([422, 'spec.sendAt: That is more than 40 days ahead.'])
    expect(await says({ sendAt: inDays(4), subject: 'Another' })).toEqual([422, expect.stringMatching(/^spec: /)])
    expect(await says({})).toEqual([422, expect.stringMatching(/^spec\.sendAt: /)])
    expect(await says({ sendAt: inDays(4) }, { metadata: { name: 'another' } })).toEqual([422, 'metadata.name: it is not the mailing in the address.'])
    expect(await says({ sendAt: inDays(4) }, { metadata: {} })).toEqual([422, expect.stringMatching(/^metadata\.name: /)])
    // What another app has is nothing to this one; and what was signed for reading it is no good for this.
    expect(await says({ sendAt: inDays(4) }, { by: 'id' })).toEqual([404, 'This app has nothing by that name here.'])
    expect((await change(name, { sendAt: inDays(4) }, { about: `mailings/${name}` })).status).toBe(401)
    await database.pool.query("update delivery_deliveries set proof_expires_at = now() + interval '5 days' where account = 'sam'")
    expect(await says({ sendAt: inDays(5) })).toEqual([422, expect.stringMatching(/^spec\.sendAt: What you signed for each of them would have to be good until .* take it back and ask for it again\.$/)])
    expect((await asked(name)).spec.sendAt).toBe(sendAt)
    expect((await change(name, { sendAt: inDays(3.9) })).status).toBe(200)
  })

  it('is for what waits, and nothing else', async () => {
    const conflict = { status: 409, body: { reason: 'Conflict', message: 'spec.sendAt: it waits for its time no more. It went at once, has gone, or was taken back.' } }
    expect(await change(await schedule({ sendAt: undefined, timeZone: undefined }), { sendAt: inDays(4) })).toMatchObject(conflict)
    const name = await schedule()
    await passes('3 days')
    // It is due, though nothing has come by yet.
    expect(await change(name, { sendAt: inDays(4) })).toMatchObject(conflict)
    const other = await schedule()
    await takeBack(other)
    expect(await change(other, { sendAt: inDays(4) })).toMatchObject(conflict)
    expect((await change('nowhere', { sendAt: inDays(4) })).status).toBe(404)
  })
})

describe('taken back', () => {
  it('goes to nobody, where nothing of it had gone', async () => {
    const name = await schedule()
    const { status, body } = await takeBack(name)
    expect([status, body.status]).toEqual([200, { total: 3, waiting: 0, sent: 0, delivered: 0, failed: 0, cancelled: 3, letters: { toMail: 0, mailed: 0 }, takenBack: 3, gone: 0 }])
    expect(await letters()).toEqual([])
    await passes('3 days')
    expect([await work(), await mailbox()]).toEqual([0, []])
    const { rosa } = await each(name)
    expect([rosa, await acts(rosa.id)]).toMatchObject([{ phase: 'Cancelled', reason: 'TakenBack' }, ['received', 'taken_back']])
    // Nor is there anything left to look them up with.
    expect((await database.pool.query('select count(proof)::int as proofs from delivery_deliveries')).rows).toEqual([{ proofs: 0 }])
    expect((await takeBack(name)).body.status).toMatchObject({ takenBack: 3, gone: 0 })
  })

  it('says that a letter was printed, to whoever may still have it, until they put it away', async () => {
    const name = await schedule()
    const [{ id }] = await letters()
    await service.letterOf(TENANT, id, 'ana')
    await takeBack(name)
    expect(await service.letterOf(TENANT, id, 'ana')).toBeUndefined()
    expect(await service.lettersInVain(TENANT)).toMatchObject([{ id: name, count: 1, subject: 'Notice of the annual meeting, [firstName]' }])
    expect(await service.countInVain(TENANT, name)).toBe(1)
    expect(await service.putAway(TENANT, 'ana')).toBe(1)
    expect([await service.lettersInVain(TENANT), await service.putAway(TENANT, 'ana')]).toEqual([[], 0])
    expect(await acts(id)).toEqual(['received', 'on_paper', 'printed by ana', 'taken_back', 'cancelled by ana'])
  })

  it('says nothing of whose is a letter, before it has gone or after it was taken back', async () => {
    const name = await schedule()
    const told = async () => (await (await service.describeMailingDeliveries(await world.signed('GET', `mailings/${name}/deliveries`), segment, name)).json()).items.map(({ status }: { status: object }) => status)
    expect(await told()).toEqual(Array.from({ length: 3 }, () => ({ phase: 'Waiting', mailing: name })))
    await takeBack(name)
    expect(await told()).toEqual(Array.from({ length: 3 }, () => ({ phase: 'Cancelled', reason: 'TakenBack', mailing: name })))
  })

  it('says how many had gone, where a letter was mailed', async () => {
    const name = await schedule()
    const [{ id }] = await letters()
    await service.mailed(TENANT, id, 'ana', { on: '2026-12-28', tracking: null })
    expect((await takeBack(name)).body.status).toMatchObject({ takenBack: 2, gone: 1, sent: 1, letters: { toMail: 0, mailed: 1 } })
    expect((await each(name)).may).toMatchObject({ phase: 'Sent' })
  })

  it('can still be said to have been mailed before that', async () => {
    const name = await schedule()
    const [{ id }] = await letters()
    await takeBack(name)
    await service.mailed(TENANT, id, 'ana', { on: '2026-12-28', tracking: null })
    expect((await takeBack(name)).body.status).toMatchObject({ takenBack: 2, gone: 1, letters: { toMail: 0, mailed: 1 } })
  })

  it('is what has not gone by then, of one that is on its way', async () => {
    const name = await schedule()
    await passes('3 days')
    await work()
    // One more is still to be tried again, and one goes out this very moment.
    await database.pool.query("update delivery_attempts set phase = 'Waiting', sent_on = null, next_try_at = now() + interval '1 hour' where delivery_id = $1", [(await each(name)).rosa.id])
    await database.pool.query("update delivery_attempts set phase = 'Sending', sent_on = null, next_try_at = now() + interval '1 minute' where delivery_id = $1", [(await each(name)).sam.id])
    await database.pool.query("update delivery_deliveries set phase = 'Waiting' where phase = 'Sent'")
    expect((await takeBack(name)).body.status).toMatchObject({ takenBack: 2, gone: 1, waiting: 1, letters: { toMail: 0, mailed: 0 } })
    expect(await each(name)).toMatchObject({ rosa: { phase: 'Cancelled' }, sam: { phase: 'Waiting' }, may: { phase: 'Cancelled' } })
  })

  it('is taken back while somebody’s is being looked up, by email or on paper', async () => {
    for (const account of ['rosa', 'may']) {
      const { metadata } = await (await post({ recipients: [{ account, values: { firstName: account } }] })).json()
      world.meanwhile = () => takeBack(metadata.name)
      await whatWasLeft()
      expect(await each(metadata.name)).toMatchObject({ [account]: { phase: 'Cancelled', reason: 'TakenBack' } })
    }
    await passes('3 days')
    expect([await work(), await mailbox(), await letters()]).toEqual([0, [], []])
  })

  it('leaves nothing to see to, of those it could not have reached', async () => {
    const name = await schedule({ recipients: [...notice.recipients, { account: 'gone', values: { firstName: 'gone' } }] })
    expect(await service.mailingsToDo(TENANT)).toHaveLength(1)
    expect((await takeBack(name)).body.status).toMatchObject({ takenBack: 4, gone: 0, failed: 0 })
    expect(await service.mailingsToDo(TENANT)).toEqual([])
  })

  it('is so of one with no time too, that its app wants back in time', async () => {
    const { metadata } = await (await post({ sendAt: undefined, timeZone: undefined })).json()
    expect(await takeBack(metadata.name)).toMatchObject({ status: 200, body: { status: { takenBack: 3, gone: 0 } } })
    await whatWasLeft()
    expect(await mailbox()).toEqual([])
  })

  it('is for the app that sent it, which signs that very thing', async () => {
    const name = await schedule()
    expect((await takeBack(name, { about: `mailings/${name}` })).status).toBe(401)
    expect((await takeBack(name, { by: 'id' })).status).toBe(404)
    expect((await takeBack('nowhere')).status).toBe(404)
    expect((await asked(name)).status.waiting).toBe(3)
  })

  it('is not news: how much of that has gone says who hears from the organization often', async () => {
    const name = await schedule({ category: 'CanWait', sendAt: undefined, timeZone: undefined, digest: { summary: 'Seeds are in.', url: 'https://members.garden.test/n/1' } })
    const { status, body } = await takeBack(name)
    expect([status, body.message]).toEqual([422, expect.stringMatching(/^spec\.category: What can wait is not taken back by its app/)])
    expect((await asked(name)).status).toEqual({ total: 3, handled: 3 })
  })
})

describe('whoever looks after deliveries', () => {
  it('has it go now, and the letters are still to be mailed', async () => {
    const name = await schedule()
    expect(await service.wereItNow(TENANT, name)).toEqual({ byItself: 2, onPaper: 0, inDigest: 0, until: null })
    expect(await service.sendAtOnce(TENANT, name, 'ana')).toEqual({ byItself: 2, onPaper: 0, inDigest: 0, until: null })
    await work()
    expect([await mailbox(), (await letters()).length]).toEqual([EVERYBODY, 1])
    expect(await service.sendAtOnce(TENANT, name, 'ana')).toBeUndefined()
    expect(await acts((await each(name)).rosa.id)).toEqual(['received', 'at_once by ana', 'sent'])
    // And its app hears that it went.
    expect(Date.parse((await asked(name)).spec.sendAt)).toBeLessThanOrEqual(Date.now())
  })

  it('is told how many of them wait for a digest, and until when, before that and after', async () => {
    // As it comes for one of them, and for the others by the week, and by the month.
    world.accounts.set('kim', { name: 'Kim Park', email: 'kim@example.org' })
    await choose('rosa', { often: 'AsItComes' })
    await choose('kim', { often: 'Monthly' })
    const name = await schedule({ recipients: ['rosa', 'sam', 'kim', 'may'].map((account) => ({ account, values: { firstName: account } })), sendAt: inDays(30), digest: { summary: 'Vote.', url: 'https://meetings.garden.test/m/1' }, readBy: inDays(80) })
    const [weekly, monthly] = [nextDigest('Weekly', new Date()), nextDigest('Monthly', new Date())]
    const goes = { byItself: 1, onPaper: 0, inDigest: 3, until: new Date(Math.max(weekly.getTime(), monthly.getTime())) }
    expect(await service.wereItNow(TENANT, name)).toEqual(goes)
    expect(await service.sendAtOnce(TENANT, name, 'ana')).toEqual(goes)
    await work()
    expect([await mailbox(), await service.wereItNow(TENANT, name)]).toEqual([['rosa@example.org'], { ...goes, byItself: 0 }])
  })

  it('changes nothing where nothing waits any more, and no letter is due any sooner', async () => {
    const name = await schedule({ recipients: [notice.recipients[2]] })
    const before = await asked(name)
    expect(await service.sendAtOnce(TENANT, name, 'ana')).toBeUndefined()
    expect(await asked(name)).toEqual(before)
    const back = await schedule()
    await takeBack(back)
    const { spec } = await asked(back)
    expect(await service.sendAtOnce(TENANT, back, 'ana')).toBeUndefined()
    expect((await asked(back)).spec).toEqual(spec)
  })

  it('has it go while somebody’s is being looked up, once', async () => {
    const { metadata } = await (await post({ recipients: notice.recipients.slice(0, 1) })).json()
    world.meanwhile = () => service.sendAtOnce(TENANT, metadata.name, 'ana')
    await whatWasLeft()
    await work()
    expect(await mailbox()).toEqual(['rosa@example.org'])
  })

  it('stops it, with the letters nobody has mailed', async () => {
    const name = await schedule()
    expect(await service.stopEarly(TENANT, name, 'ana')).toBe(3)
    expect(await letters()).toEqual([])
    expect((await asked(name)).status).toMatchObject({ cancelled: 3, waiting: 0 })
    expect(await acts((await each(name)).may.id)).toEqual(['received', 'on_paper', 'taken_back by ana'])
    // Once its time has come, it is as for any other.
    const other = await schedule()
    await passes('3 days')
    expect(await service.stopEarly(TENANT, other, 'ana')).toBe(0)
    expect(await service.stop(TENANT, other, 'ana')).toBe(2)
    expect(await letters()).toHaveLength(1)
  })

  it('finds who still waits for an email, by name', async () => {
    const name = await schedule()
    expect(await service.waitingForEmail(TENANT, name, { limit: 10 })).toMatchObject({ count: 2, items: [{ recipientName: 'Rosa Ortiz' }, { recipientName: 'Sam Lee' }] })
    expect(await service.waitingForEmail(TENANT, name, { limit: 10, search: 'lee' })).toMatchObject({ count: 1, items: [{ recipientName: 'Sam Lee' }] })
    expect(await service.waitingForEmail(TENANT, name, { limit: 10, search: '%' })).toMatchObject({ count: 0 })
  })

  it('has the letters by the day each is to be mailed, and prints them in that order', async () => {
    const paper = (account: string, more: object) => schedule({ recipients: [{ account, values: { firstName: account } }], timeZone: 'UTC', ...more })
    await Promise.all(['rosa', 'sam'].map((account) => choose(account)))
    const digest = { summary: 'Vote.', url: 'https://meetings.garden.test/m/1' }
    // In 4 days; in 2, as it is to be read in 7; and in 3, as its emails go then, and not in 4, five days before it is to be read.
    await paper('rosa', { sendAt: inDays(4) })
    await paper('sam', { sendAt: inDays(4), digest, readBy: inDays(7) })
    const name = await paper('may', { sendAt: inDays(3), digest, readBy: inDays(9) })
    const order = (await letters()).map(({ recipientName }) => recipientName)
    expect(order).toEqual(['Sam Lee', 'May Ito', 'Rosa Ortiz'])
    const all = await service.lettersOf(TENANT, 'ana')
    expect(all.map(({ html }) => /Dear (\w+)/.exec(html)![1])).toEqual(['sam', 'may', 'rosa'])
    expect(await service.lettersOf(TENANT, 'ana', { mailing: name })).toHaveLength(1)
    expect(await acts((await each(name)).may.id)).toEqual(['received', 'on_paper', 'printed by ana', 'printed by ana'])
  })

  it('prints what is to be handed over with the rest of its mailing, and not with what there is to mail', async () => {
    const name = await schedule()
    await service.sendAgain(TENANT, (await each(name)).sam.id, 'ana', 'InPerson')
    await work()
    expect(await service.lettersOf(TENANT, 'ana', { mailing: name })).toHaveLength(2)
    expect(await service.lettersOf(TENANT, 'ana')).toHaveLength(1)
  })

  it('prints 200 at a time, the same ones until they are mailed, and none left out for what is to be handed over', async () => {
    const name = await schedule({ recipients: [notice.recipients[2]] })
    const { may } = await each(name)
    // As many more as May's, all of the same moment, and two of them to be handed over: the first there are.
    const as = (table: string, more: string) => `insert into ${table} select (jsonb_populate_record(one, jsonb_build_object(${more}))).* from ${table} one, generate_series(1, 204) as n where `
    await database.pool.query(`
      ${as('delivery_deliveries', "'id', 'more-' || n, 'account', 'more-' || n, 'recipient_name', 'Neighbor ' || lpad(n::text, 3, '0'), 'method', case when n > 202 then 'InPerson' else 'Mail' end, 'created_at', one.created_at - case when n > 202 then interval '1 hour' else interval '0' end")} id = '${may.id}';
      ${as('delivery_attempts', "'id', 'more-' || n, 'delivery_id', 'more-' || n, 'method', case when n > 202 then 'InPerson' else 'Mail' end")} delivery_id = '${may.id}'`)
    const all = await service.toDo(TENANT)
    expect([all.toMail.length, all.toHandOver.length]).toEqual([200, 2])
    expect(await Promise.all([{ how: 'mailed' as const }, { how: 'handed-over' as const }, { mailing: name }].map((which) => service.countToTake(TENANT, which)))).toEqual([203, 2, 205])
    expect(all.toMail.map(({ recipientName }) => recipientName).slice(0, 2)).toEqual(['May Ito', 'Neighbor 001'])
    expect((await letters()).map(({ id }) => id)).toEqual(all.toMail.map(({ id }) => id))
    expect(await service.lettersOf(TENANT, 'ana')).toHaveLength(200)
    const printed = (await database.pool.query("select delivery_id as id from delivery_events where act = 'printed'")).rows.map(({ id }) => id)
    expect(printed.sort()).toEqual(all.toMail.map(({ id }) => id).sort())
    // The rest are there once those are mailed.
    await Promise.all(all.toMail.slice(0, 5).map(({ id }) => service.mailed(TENANT, id, 'ana', { on: service.today(), tracking: null })))
    expect([(await letters()).length, await service.countToTake(TENANT, { how: 'mailed' })]).toEqual([198, 198])
  })
})

describe('letters that are still being addressed', () => {
  it('are none to print yet, and are counted', async () => {
    await Promise.all(['rosa', 'sam'].map((account) => choose(account)))
    const name = await schedule()
    const counts = () => Promise.all([{ how: 'mailed' as const }, { mailing: name }, { how: 'handed-over' as const }].flatMap((which) => [service.countToTake(TENANT, which), service.countBeingAddressed(TENANT, which)]))
    await work()
    expect(await counts()).toEqual([3, 0, 3, 0, 0, 0])
    // One is asked for once more in an hour, as the id service was away; and then it is asked for this moment.
    const again = (interval: string) => database.pool.query(`update delivery_attempts set next_try_at = now() + interval '${interval}' where method = 'Mail' and delivery_id = (select id from delivery_deliveries where account = 'may')`)
    await again('1 hour')
    expect(await counts()).toEqual([2, 1, 2, 1, 0, 0])
    await again('0')
    let meanwhile: number[] = []
    world.meanwhile = async () => void (meanwhile = await counts())
    await work()
    expect(meanwhile).toEqual([2, 1, 2, 1, 0, 0])
    expect(await counts()).toEqual([3, 0, 3, 0, 0, 0])
    await service.stopEarly(TENANT, name, 'ana')
    expect(await counts()).toEqual([0, 0, 0, 0, 0, 0])
  })

  it('are counted whichever of the two says that somebody is at them, as their mailing counts them', async () => {
    const name = await schedule()
    await work()
    for (const phase of ['Waiting', 'Sending']) {
      await database.pool.query("update delivery_attempts set phase = 'Sending', next_try_at = now() + interval '1 minute' where method = 'Mail'")
      await database.pool.query("update delivery_deliveries set phase = $1 where method = 'Mail'", [phase])
      expect([await service.countToTake(TENANT), await service.countBeingAddressed(TENANT), (await service.findMailing(TENANT, name))?.counts.toMail], phase).toEqual([0, 1, 1])
    }
  })
})

describe('one for one person', () => {
  const one = { recipient: { account: 'rosa' }, subject: 'Your plot', html: '<p>It is yours. The code is 481516.</p>', text: 'It is yours. The code is 481516.' }
  const send = async (more: object = {}) => {
    const response = await service.takeRequest(await world.signed('POST', 'deliveries', { spec: { ...one, sendAt: inDays(3), ...more } }), segment)
    expect(response.status, await response.clone().text()).toBe(201)
    return (await response.json()) as { metadata: { name: string }; spec: object; status: object }
  }

  it('waits too, and goes whole, codes and all', async () => {
    const sendAt = inDays(3)
    const { metadata, spec, status } = await send({ sendAt, timeZone: NEW_YORK, secrets: ['481516'] })
    expect([spec, status]).toMatchObject([{ sendAt, timeZone: NEW_YORK }, { phase: 'Waiting', method: 'Email' }])
    await whatWasLeft()
    expect(await mailbox()).toEqual([])
    await passes('3 days')
    await work()
    expect((await service.mailbox())[0]).toMatchObject({ to: 'rosa@example.org', text: expect.stringContaining('481516') })
    expect(await acts(metadata.name)).toEqual(['received', 'sent'])
  })

  it('says at once that it can reach nobody, while its app waits', async () => {
    expect((await send({ recipient: { account: 'gone' } })).status).toMatchObject({ phase: 'Failed', reason: 'NoAccount' })
  })

  it('says so at once of what has a code in it, for somebody who has theirs on paper and has no email', async () => {
    // It goes the way it was asked to, or not at all: no letter ever brings it.
    const secret = { recipient: { account: 'may' }, category: 'Required', secrets: ['481516'] }
    expect((await send(secret)).status).toMatchObject({ phase: 'Failed', reason: 'NoAddress' })
    const recipients = [{ account: 'may', values: { firstName: 'may', code: '481516' } }]
    const name = await schedule({ recipients, text: 'Dear {{firstName}}, it is {{code}}.', secretValues: ['code'] })
    expect((await asked(name)).status).toMatchObject({ waiting: 0, failed: 1 })
  })

  it('says so at once of what somebody here has go by email again, for the same', async () => {
    const { metadata } = await send({ recipient: { account: 'may' }, category: 'Required', secrets: undefined, digest: { summary: 'Vote.', url: 'https://meetings.garden.test/m/1' }, readBy: inDays(80) })
    expect(await service.findDelivery(TENANT, metadata.name)).toMatchObject({ delivery: { phase: 'Waiting', method: 'Email' } })
    await service.sendAgain(TENANT, metadata.name, 'ana', 'Mail')
    await service.sendAgain(TENANT, metadata.name, 'ana', 'Email')
    await work()
    expect(await service.findDelivery(TENANT, metadata.name)).toMatchObject({ delivery: { phase: 'Failed', reason: 'NoAddress' } })
  })

  it('is a letter from the start where its app has it mailed', async () => {
    await send({ method: 'Mail' })
    expect(await letters()).toHaveLength(1)
  })

  it('goes now where somebody here has it do that', async () => {
    const { metadata } = await send()
    await service.sendOneAtOnce(TENANT, metadata.name, 'ana')
    await work()
    expect([await mailbox(), await acts(metadata.name)]).toEqual([['rosa@example.org'], ['received', 'at_once by ana', 'sent']])
    await expect(service.sendOneAtOnce(TENANT, metadata.name, 'ana')).rejects.toThrow(service.MovedOn)
  })
})

/** Of two that are at the same mailing, one waits for the other, and both get done what they came for. Only on a server: see `useDatabase`. */
describe.runIf(isServer)('by two at once', () => {
  const waiting = async () => (await database.pool.query("select count(*)::int as count from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")).rows[0].count as number
  const until = (count: number) => vi.waitFor(async () => expect(await waiting()).toBe(count), { timeout: 5_000, interval: 10 })
  /** While somebody else is at what `said` takes hold of. */
  const during = async <T>(said: string, act: () => Promise<T>): Promise<T> => {
    const other = new pg.Client({ connectionString: database.url })
    await other.connect()
    try {
      await other.query('begin')
      await other.query(said)
      const done = act()
      done.catch(() => undefined)
      return await done
    } finally {
      await other.end()
    }
  }
  /** The first is stopped halfway, by what the third has hold of; the second comes, and waits; and then the third lets go. */
  const meet = async (said: string, first: () => Promise<unknown>, second: () => Promise<unknown>): Promise<unknown[]> => {
    const both: Promise<unknown>[] = []
    await during(said, async () => {
      both.push(first())
      await until(1)
      both.push(second())
      await until(2)
      both.forEach((one) => one.catch(() => undefined))
    })
    return Promise.all(both)
  }
  const failed = vi.spyOn(console, 'error')
  beforeEach(() => void failed.mockClear())

  it.each([
    ['given another time', (name: string) => change(name, { sendAt: inDays(4) }), { status: 200 }, { phase: 'Waiting', method: 'Mail' }],
    ['taken back', (name: string) => takeBack(name), { status: 200, body: { status: { takenBack: 1, gone: 0 } } }, { phase: 'Cancelled', reason: 'TakenBack' }],
    ['stopped', (name: string) => service.stopEarly(TENANT, name, 'ana'), 1, { phase: 'Cancelled', reason: 'TakenBack' }],
    ['to go now', (name: string) => service.sendAtOnce(TENANT, name, 'ana'), undefined, { phase: 'Waiting', method: 'Mail' }],
  ] as const)('is %s while a letter of it is planned', async (_what, act, came, may) => {
    const { metadata } = await (await post({ recipients: [notice.recipients[2]] })).json()
    forgetWhatWasLeft()
    // It has the delivery by then, and asks what May has chosen.
    const [, answer] = await meet('lock table delivery_preferences in access exclusive mode', work, () => act(metadata.name))
    if (typeof came !== 'object') expect(answer).toBe(came)
    else expect(answer).toMatchObject(came)
    expect((await each(metadata.name)).may).toMatchObject(may)
    expect(failed).not.toHaveBeenCalled()
  })

  it('is stopped while all of its letters are printed, whichever of them comes first', async () => {
    await choose('rosa')
    const name = await schedule({ recipients: [notice.recipients[0], notice.recipients[2]] })
    const [one, other] = Object.values(await each(name)).map(({ id }) => id).sort()
    // Printed by name, and taken by what they go by here: the other way around.
    await database.pool.query("update delivery_deliveries set recipient_name = case id when $1 then 'B' else 'A' end", [one])
    expect((await letters()).map(({ id }) => id)).toEqual([other, one])
    const [stopped, printed] = await meet(`select 1 from delivery_deliveries where id = '${one}' for update`, () => service.stopEarly(TENANT, name, 'ana'), () => service.lettersOf(TENANT, 'ana'))
    expect([stopped, printed]).toMatchObject([2, [{}, {}]])
  })

  it('has nobody wait for what is let go of in passing, nor that for anybody', async () => {
    const name = await schedule()
    const { rosa } = await each(name)
    await takeBack(name)
    await database.pool.query("update delivery_deliveries set proof = 'signed', proof_expires_at = now() + interval '9 days'")
    const proofs = async () => (await database.pool.query('select account from delivery_deliveries where proof is not null order by account')).rows.map(({ account }) => account)
    await during(`select 1 from delivery_deliveries where id = '${rosa.id}' for update`, async () => service.forgetProofs(await service.db()))
    expect(await proofs()).toEqual(['rosa'])
    await service.forgetProofs(await service.db())
    expect(await proofs()).toEqual([])
  })

  it('is kept with its files while somebody is at it, however old it is', async () => {
    const files = [{ name: 'Rules.pdf', contentType: 'application/pdf', content: 'JVBERi0=' }]
    const spec = { recipient: { account: 'rosa' }, subject: 'The rules', html: '<p>Here they are.</p>', text: 'Here they are.', files }
    const { metadata } = await (await service.takeRequest(await world.signed('POST', 'deliveries', { spec }), segment)).json()
    await whatWasLeft()
    await database.pool.query("update delivery_deliveries set updated_at = now() - interval '2 years'")
    const { fileKey, keptAt } = service.files
    const isThere = async () => [
      (await service.findDelivery(TENANT, metadata.name)) !== undefined,
      await keptAt(fileKey(TENANT, metadata.name, 0)).then(
        () => true,
        () => false
      ),
    ]
    // Each process does it once a day: this is another's first, every time.
    const sweep = async () => (await fresh(MOCKED)).sweep()
    await during(`select 1 from delivery_deliveries where id = '${metadata.name}' for update`, sweep)
    expect(await isThere()).toEqual([true, true])
    await sweep()
    expect(await isThere()).toEqual([false, false])
  })

  it('is too late for that where its time came while it waited for the other', async () => {
    const name = await schedule()
    const { rosa } = await each(name)
    forgetWhatWasLeft()
    await database.pool.query(`
      update delivery_mailings set send_at = now() + interval '1 second';
      update delivery_deliveries set send_at = now() + interval '1 second';
      update delivery_attempts set next_try_at = now() + interval '1 second' where next_try_at is not null`)
    const answers = await during(`select 1 from delivery_deliveries where id = '${rosa.id}' for update`, async () => {
      const all = [change(name, { sendAt: inDays(4) }), service.sendAtOnce(TENANT, name, 'ana'), service.stopEarly(TENANT, name, 'ana')]
      await until(all.length)
      const isDue = async () => (await database.pool.query('select send_at < now() as due from delivery_mailings')).rows
      expect(await isDue()).toEqual([{ due: false }])
      await vi.waitFor(async () => expect(await isDue()).toEqual([{ due: true }]), { timeout: 5_000 })
      return all
    }).then((all) => Promise.all(all))
    expect(answers).toMatchObject([{ status: 409 }, undefined, 0])
    await work()
    expect(await mailbox()).toEqual(EVERYBODY)
  })
})

it('of a preview goes to nobody, and a preview does nothing with the site’s', async () => {
  const name = await schedule()
  try {
    service = await fresh({ ...MOCKED, FG_DELIVERY_MOCK_EMAIL: undefined, RESEND_API_KEY: 're_key', VERCEL_ENV: 'preview', VERCEL_URL: 'delivery-abc.vercel.app' })
    expect((await change(name, { sendAt: inDays(4) })).status).toBe(404)
    expect((await takeBack(name)).status).toBe(404)
    expect(await service.stopEarly(TENANT, name, 'ana')).toBe(0)
    await schedule({ subject: 'From a preview' })
    await passes('3 days')
    await work()
    // In its own mailbox, and nowhere else; and the site's is still there.
    expect((await service.mailbox()).map(({ subject }: { subject: string }) => subject)).toEqual(['From a preview', 'From a preview'])
    expect(await each(name)).toMatchObject({ rosa: { phase: 'Waiting' } })
  } finally {
    service = await fresh({ ...MOCKED, RESEND_API_KEY: undefined, VERCEL_ENV: undefined, VERCEL_URL: undefined })
  }
})

// Last: it takes the columns away for a while.
it('still goes at its time after going back, and not before', async () => {
  const name = await schedule({ recipients: notice.recipients.slice(0, 2) })
  const other = await schedule({ recipients: notice.recipients.slice(0, 1) })
  await takeBack(other)
  // And one nobody has planned yet.
  await database.pool.query('update delivery_attempts set next_try_at = now() where delivery_id = $1', [(await each(name)).rosa.id])
  const migrations = declaredMigrations(ROOT)!
  await rollback(database.pool, migrations.directory, migrations, { to: '0006_proofs' })
  try {
    const { rows } = await database.pool.query("select d.phase, d.reason, a.next_try_at > now() + interval '2 days' as waits from delivery_deliveries d join delivery_attempts a on a.delivery_id = d.id order by d.phase desc")
    expect(rows).toEqual([{ phase: 'Waiting', reason: null, waits: true }, { phase: 'Waiting', reason: null, waits: true }, { phase: 'Cancelled', reason: null, waits: null }])
    expect((await database.pool.query("select count(*)::int as count from delivery_events where act = 'cancelled'")).rows).toEqual([{ count: 1 }])
  } finally {
    await migrate(database.pool, migrations.directory, migrations)
  }
})
