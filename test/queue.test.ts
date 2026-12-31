import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetWhatWasLeft, whatWasLeft } from './helpers/after'
import { useDatabase } from './helpers/database'
import { fresh, type Service } from './helpers/fresh'
import { TENANT, useWorld } from './helpers/world'

vi.mock('next/server', async (original) => (await import('./helpers/after')).nextServer(original))

const database = useDatabase()
const world = useWorld()
const segment = `host~${TENANT}`
const OTHER = 'pleasant-village.garden'
let service: Service

/** Resend, as it answers a test. */
type Answer = { status: number; body: object; headers?: Record<string, string> }
let answer: () => Answer | Promise<Answer>
const got: { to: string; key: string; at: number; headers: Record<string, string> }[] = []
const GOES = () => ({ status: 200, body: { id: `re_${got.length}` } })
const says = (status: number, name: string, message = '', headers = {}) => () => ({ status, body: { statusCode: status, name, message }, headers })
const provider = http.createServer(async (request, response) => {
  let body = ''
  for await (const piece of request) body += piece
  const { to, headers } = JSON.parse(body)
  const said = await answer()
  if (said.status === 200) got.push({ to, headers, key: String(request.headers['idempotency-key']), at: performance.now() })
  response.writeHead(said.status, { 'content-type': 'application/json', ...said.headers }).end(JSON.stringify(said.body))
})

const letter = { subject: 'Your dues', html: '<p>They are due.</p>', text: 'They are due.' }
const send = async (more: object = {}) => {
  const { metadata, status } = await (await service.takeRequest(await world.signed('POST', 'deliveries', { spec: { recipient: { account: 'rosa' }, ...letter, ...more } }), segment)).json()
  return { id: metadata.name as string, status }
}
const mailing = async (many: number, more: object = {}) =>
  (await (await service.takeMailing(await world.signed('POST', 'mailings', { spec: { recipients: Array.from({ length: many }, (_, place) => ({ account: `m${place}` })), ...letter, ...more } }), segment)).json()).metadata.name as string
const attemptOf = async (id: string) => (await database.pool.query('select phase, reason, tries::int, extract(epoch from next_try_at - now())::float as seconds from delivery_attempts where delivery_id = $1 order by created_at desc', [id])).rows[0]
const gates = async () => (await database.pool.query('select name, held_for from delivery_gates where held_for is not null order by name')).rows
/** As much later as that. */
const later = async (interval = '1 day') => {
  await database.pool.query(`update delivery_attempts set next_try_at = next_try_at - $1::interval where next_try_at is not null`, [interval])
  await database.pool.query(`update delivery_gates set held_until = held_until - $1::interval, next_at = next_at - $1::interval, held_since = held_since - $1::interval`, [interval])
}

const through = async (told: Record<string, string | undefined> = {}) => {
  service = await fresh({ FG_DELIVERY_MOCK_EMAIL: undefined, FG_TENANT: undefined, FG_DELIVERY_URL: undefined, RESEND_API_KEY: 're_key', FG_DELIVERY_EMAIL_ADDRESS: '{app}@{tenant}', FG_DELIVERY_SECRET: 'a test secret', FG_DELIVERY_EMAIL_RATE: '1000', ...told })
}
beforeAll(async () => {
  await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve))
  process.env.RESEND_BASE_URL = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`
  await through()
  world.accounts.set('rosa', { name: 'Rosa Ortiz', email: 'rosa@example.org', address: { street_address: '422 E 11th St' } })
  for (let place = 0; place < 40; place++) world.accounts.set(`m${place}`, { name: `Member ${place}`, email: `m${place}@example.org` })
})
afterAll(() => provider.close())
beforeEach(async () => {
  forgetWhatWasLeft()
  world.idAnswers = undefined
  answer = GOES
  got.length = 0
  await database.pool.query('truncate delivery_mailings, delivery_deliveries, delivery_gates cascade')
})

describe('what every member is to have', () => {
  const status = async (name: string) => (await (await service.describeMailing(await world.signed('GET', `mailings/${name}`), segment, name)).json()).status
  const required = { category: 'Required' }

  it('waits for as long as nothing gets through, and is then a letter to whoever has an address', async () => {
    world.accounts.set('m0', { name: 'Member 0', email: 'm0@example.org', address: { street_address: '422 E 11th St' } })
    const name = await mailing(2, required)
    answer = says(500, 'application_error')
    await service.work(TENANT)
    expect(await status(name)).toMatchObject({ waiting: 2, sent: 0, failed: 0, letters: { toMail: 0 } })
    for (let day = 0; day < 12; day++) {
      await later()
      await service.work(TENANT)
    }
    expect(await status(name)).toMatchObject({ waiting: 1, sent: 0, failed: 1, letters: { toMail: 1, mailed: 0 } })
  })

  it('is a letter after a day where only their address does not take it', async () => {
    world.accounts.set('m0', { name: 'Member 0', email: 'm0@example.org', address: { street_address: '422 E 11th St' } })
    const [theirs, news] = [await mailing(1, required), await mailing(1)]
    answer = says(409, 'concurrent_idempotent_requests')
    // As long as that takes: some seconds, a minute, and so on up to twelve hours.
    for (const wait of ['0 seconds', '5 seconds', '1 minute', '5 minutes', '30 minutes', '2 hours', '6 hours']) {
      await later(wait)
      await service.work(TENANT)
      expect(await status(theirs)).toMatchObject({ waiting: 1, letters: { toMail: 0 } })
    }
    await later('12 hours')
    await service.work(TENANT)
    expect(await status(theirs)).toMatchObject({ waiting: 1, letters: { toMail: 1 } })
    // What is not to be had by everybody is tried for as long as anything is.
    expect((await database.pool.query('select a.method, a.phase from delivery_attempts a join delivery_deliveries d on d.id = a.delivery_id where d.mailing_id = $1', [news])).rows).toEqual([{ method: 'Email', phase: 'Waiting' }])
  })

  it('is no letter where the provider turns the email itself away, which it does for everybody', async () => {
    world.accounts.set('m0', { name: 'Member 0', email: 'm0@example.org', address: { street_address: '422 E 11th St' } })
    const name = await mailing(2, required)
    answer = says(422, 'validation_error', 'The html is too long')
    await service.work(TENANT)
    expect(await status(name)).toMatchObject({ waiting: 0, failed: 2, letters: { toMail: 0 } })
    // Once that is seen to, it goes again by the one button that there is for all of them.
    answer = GOES
    expect(await service.sendRest(TENANT, name, 'secretary', 'Email')).toBe(2)
    await service.work(TENANT)
    expect(await status(name)).toMatchObject({ waiting: 0, sent: 2, lastSentAt: expect.any(String) })
  })
})

describe('what is due', () => {
  it('goes from the database alone, whoever took it and whichever site it is of', async () => {
    const { id } = await send()
    // As if whatever took this had stopped before it said what came of it.
    await database.pool.query(`update delivery_attempts set phase = 'Sending', next_try_at = now() + interval '1 minute'`)
    await database.pool.query(`update delivery_deliveries set phase = 'Waiting'`)
    got.length = 0
    expect(await service.work(TENANT)).toBe(0)
    await later('2 minutes')
    // A schedule calls one address, which may be any site's.
    expect(await service.work(OTHER)).toBe(1)
    expect(got).toHaveLength(1)
    // The first time, the one nobody finished, and this one.
    expect(await attemptOf(id)).toMatchObject({ phase: 'Sent', tries: 3 })
  })

  it('goes when a schedule calls, at an address that is no site’s', async () => {
    world.idAnswers = 503
    const { id } = await send()
    world.idAnswers = undefined
    await later('1 minute')
    // As Vercel calls it, and as it is rewritten there.
    expect(service.doWhatIsDue(new Request('https://delivery-x.vercel.app/api/webhooks/due', { method: 'POST', headers: { host: 'delivery-x.vercel.app' } }), '-').status).toBe(202)
    await whatWasLeft()
    expect(await attemptOf(id)).toMatchObject({ phase: 'Sent' })
  })

  it('goes by the same name at the provider each time it is tried', async () => {
    const keys = new Set<string>()
    for (let time = 0; time < 2; time++) {
      if (time === 0) await send()
      else await database.pool.query(`update delivery_attempts set phase = 'Waiting', next_try_at = now()`)
      await service.work(TENANT)
      keys.add(got.at(-1)!.key)
    }
    expect([got.length, keys.size]).toEqual([2, 1])
  })

  it('is taken by one, however many come for it', async () => {
    await mailing(30)
    // Whoever has the turn has it alone, so it is let go of for each: as when one was thought to have stopped, and had not.
    const letGo = setInterval(() => void database.pool.query("update delivery_gates set held_until = null where name = 'queue'"), 5)
    const done = await Promise.all(Array.from({ length: 5 }, async (_, place) => {
      await new Promise((resolve) => setTimeout(resolve, 20 * place))
      return service.work(TENANT)
    })).finally(() => clearInterval(letGo))
    expect(done.filter((many) => many > 0).length).toBeGreaterThan(1)
    expect(new Set(got.map(({ to }) => to)).size).toBe(30)
    expect(got).toHaveLength(30)
  })

  it('takes no place in a line that is too long to wait in, so that the line gets shorter', async () => {
    await through({ FG_DELIVERY_EMAIL_RATE: '2' })
    // As a provider's own wait has it, or as many asking at once.
    await service.gates.slowDown('resend', 25_000)
    const line = async () => (await database.pool.query("select extract(epoch from next_at - now())::float as seconds from delivery_gates where name = 'resend'")).rows[0].seconds as number
    const sent = [await send(), await send(), await send(), await send()]
    expect(sent.map(({ status }) => status.phase)).toEqual(['Waiting', 'Waiting', 'Waiting', 'Waiting'])
    expect(await line()).toBeLessThanOrEqual(25)
    for (const { id } of sent) expect(await attemptOf(id)).toMatchObject({ tries: 0, seconds: expect.closeTo(25, -1) })
    await later('25 seconds')
    await service.work(TENANT)
    expect(got).toHaveLength(4)
    // One within reach is waited for in its place, and the next is behind it.
    await database.pool.query("update delivery_gates set next_at = now() + interval '300 milliseconds' where name = 'resend'")
    expect((await send()).status.phase).toBe('Sent')
    await through()
  })

  it('is there still for a site that was not served for a while, however often anybody looked', async () => {
    world.idAnswers = 503
    const { id } = await send()
    await mailing(3)
    world.idAnswers = undefined
    const { tries } = await attemptOf(id)
    await later('1 hour')
    const before = await attemptOf(id)
    await through({ FG_TENANT: OTHER })
    for (let time = 0; time < 12; time++) expect(await service.work(OTHER)).toBe(0)
    // Not put off either: another deployment may serve it, from the same database.
    const { seconds, ...rest } = await attemptOf(id)
    expect(rest).toMatchObject({ phase: 'Waiting', tries })
    expect(seconds).toBeLessThanOrEqual(before.seconds)
    await through()
    await service.work(TENANT)
    expect(await attemptOf(id)).toMatchObject({ phase: 'Sent' })
    expect(got).toHaveLength(4)
  })

  it('waits for no other deployment’s turn, where each serves one site from the same database', async () => {
    await through({ FG_TENANT: OTHER, FG_DELIVERY_URL: `https://${OTHER}` })
    const { DeliverySpec } = await import('@fairgarden/delivery/lib/api')
    const { delivery } = await service.accept(service.siteOf(OTHER), { name: 'members', url: world.app.url, isId: false }, DeliverySpec.parse({ recipient: { account: 'rosa', proof: await world.proofFor('rosa') }, ...letter }))
    expect(await service.gates.takeTurn()).toBe(true)
    await through({ FG_TENANT: TENANT, FG_DELIVERY_URL: `https://${TENANT}` })
    await mailing(2)
    expect(await service.work(TENANT)).toBe(2)
    expect(got).toHaveLength(2)
    expect(await service.delivery(OTHER, delivery.id)).toMatchObject({ phase: 'Waiting' })
    await through()
  })

  it('is not a preview’s to send, nor a preview’s the site’s, though they have one database', async () => {
    const preview = { VERCEL_ENV: 'preview', VERCEL_URL: 'delivery-abc.vercel.app' }
    const mocked = async () => (await service.mailbox()).map(({ subject }) => subject)
    await database.pool.query('truncate delivery_mock_messages')
    // The provider is away, so that both of the site's wait.
    answer = says(500, 'application_error')
    const { id } = await send({ subject: 'From the site' })
    await later()
    answer = GOES
    try {
      await through(preview)
      await service.work(TENANT)
      expect([await mocked(), got]).toEqual([[], []])
      const { id: other } = await send({ subject: 'From the preview' })
      expect([await mocked(), got]).toEqual([['From the preview'], []])
      expect(await service.delivery(TENANT, other)).toMatchObject({ preview: true, phase: 'Sent' })
      await database.pool.query("update delivery_attempts set phase = 'Waiting', next_try_at = now() where delivery_id = $1", [other])
      await through({ VERCEL_ENV: undefined, VERCEL_URL: undefined })
      expect(await service.work(TENANT)).toBe(1)
      expect(got).toHaveLength(1)
      expect(await service.delivery(TENANT, id)).toMatchObject({ preview: false, phase: 'Sent' })
      expect(await attemptOf(other)).toMatchObject({ phase: 'Waiting' })
    } finally {
      await through({ VERCEL_ENV: undefined, VERCEL_URL: undefined })
    }
  })

  it('of the site is not held up by what a preview’s provider says to that', async () => {
    const PREVIEW = { VERCEL_ENV: 'preview', VERCEL_URL: 'delivery-abc.vercel.app', FG_DELIVERY_PREVIEW_EMAIL: 'true' }
    const none = { VERCEL_ENV: undefined, VERCEL_URL: undefined, FG_DELIVERY_PREVIEW_EMAIL: undefined }
    try {
      await through(PREVIEW)
      answer = says(403, 'invalid_api_key', 'API key is invalid')
      await send()
      expect(await gates()).toEqual([{ name: 'preview resend', held_for: 'Account' }])
      await through(none)
      answer = GOES
      await mailing(2)
      expect(await service.heldUp(service.siteOf(TENANT))).toBeUndefined()
      expect(await service.work(TENANT)).toBe(2)
      expect(got).toHaveLength(2)
    } finally {
      await through(none)
    }
  })

  it.each([
    ['as it is', {}],
    ['that sends real email', { FG_DELIVERY_PREVIEW_EMAIL: 'true' }],
  ])('of what came in, or is kept long enough, is none of a preview’s %s', async (_, more) => {
    const none = { VERCEL_ENV: undefined, VERCEL_URL: undefined, FG_DELIVERY_PREVIEW_EMAIL: undefined }
    const { id } = await send()
    await database.pool.query("update delivery_deliveries set updated_at = now() - interval '9 years'")
    await database.pool.query('truncate delivery_incoming')
    await database.pool.query(
      `insert into delivery_incoming (tenant, id, source_id, service, source, handoff, next_try_at, received_at)
       values ($1, 'waits', 'waits', 'members', 'resend', 'Waiting', now() - interval '1 minute', now()),
              ($1, 'long-ago', 'long-ago', 'members', 'resend', 'Taken', null, now() - interval '9 years')`,
      [TENANT]
    )
    const kept = async () => (await database.pool.query('select id, tries::int, handoff from delivery_incoming order by id')).rows
    try {
      await through({ VERCEL_ENV: 'preview', VERCEL_URL: 'delivery-abc.vercel.app', ...more })
      service.seeToTheRest(service.siteOf(TENANT))
      await whatWasLeft()
      expect(await kept()).toEqual([
        { id: 'long-ago', tries: 0, handoff: 'Taken' },
        { id: 'waits', tries: 0, handoff: 'Waiting' },
      ])
      expect(await service.delivery(TENANT, id)).toBeDefined()
      await through(none)
      service.seeToTheRest(service.siteOf(TENANT))
      await whatWasLeft()
      expect(await kept()).toEqual([{ id: 'waits', tries: 1, handoff: expect.stringMatching(/^(Taken|Waiting)$/) }])
      expect(await service.delivery(TENANT, id)).toBeUndefined()
    } finally {
      await through(none)
    }
  })

  it('of the site is not held up by a preview, nor taken for what that was given', async () => {
    const onPreview = () => through({ VERCEL_ENV: 'preview', VERCEL_URL: 'delivery-abc.vercel.app' })
    const onSite = () => through({ VERCEL_ENV: undefined, VERCEL_URL: undefined })
    try {
      await onPreview()
      // Its id service is away, and it is at work still.
      world.idAnswers = 503
      const first = await send({ idempotencyKey: 'dues' })
      const printed = await (await service.takeRequest(await world.signed('POST', 'deliveries', { spec: { recipient: { account: 'rosa' }, ...letter, method: 'InPerson' } }), segment)).json()
      world.idAnswers = undefined
      expect(await service.gates.takeTurn()).toBe(true)
      expect(await attemptOf(first.id)).toMatchObject({ phase: 'Waiting' })
      expect(await gates()).toMatchObject([{ name: `preview contacts ${TENANT}` }])

      await onSite()
      const { id, status } = await send({ idempotencyKey: 'dues' })
      expect(id).not.toBe(first.id)
      expect(status).toMatchObject({ phase: 'Sent' })
      await mailing(2)
      expect(await service.work(TENANT)).toBe(2)
      expect(got).toHaveLength(3)

      // A letter of its own is for nobody at the site to take anywhere.
      await onPreview()
      await later()
      await database.pool.query("update delivery_gates set held_until = null where name like 'queue%'")
      await service.work(TENANT)
      expect((await service.toDo(TENANT)).toHandOver.map((one) => one.id)).toEqual([printed.metadata.name])
      await onSite()
      expect((await service.toDo(TENANT)).toHandOver).toEqual([])
    } finally {
      world.idAnswers = undefined
      await through({ VERCEL_ENV: undefined, VERCEL_URL: undefined })
    }
  })

  it('goes once, where the database is away just as that is to be written down', async () => {
    answer = async () => {
      await database.pool.query('alter table delivery_events rename to delivery_events_away')
      setTimeout(() => void database.pool.query('alter table delivery_events_away rename to delivery_events'), 1_500)
      return GOES()
    }
    const { id, status } = await send()
    expect(status).toMatchObject({ phase: 'Sent' })
    answer = GOES
    await later()
    await service.work(TENANT)
    expect(got).toHaveLength(1)
    expect(await attemptOf(id)).toMatchObject({ phase: 'Sent', tries: 1 })
  })

  it('is left as it is by whoever comes back to it after somebody else took it up', async () => {
    const { metadata } = await (await service.takeRequest(await world.signed('POST', 'deliveries', { spec: { recipient: { account: 'rosa' }, ...letter, idempotencyKey: 'slow' } }), segment)).json()
    await database.pool.query(`update delivery_attempts set phase = 'Waiting', next_try_at = now()`)
    // It was given up on, taken by another, and sent, all while the first waited for an answer: which is that nothing went.
    answer = async () => {
      await database.pool.query(`update delivery_attempts set phase = 'Sent', next_try_at = null, tries = tries + 1`)
      return says(500, 'application_error')()
    }
    await service.work(TENANT)
    expect(await attemptOf(metadata.name)).toMatchObject({ phase: 'Sent' })
  })

  it('is left to whoever has it now, too, who may be sending it', async () => {
    const { metadata } = await (await service.takeRequest(await world.signed('POST', 'deliveries', { spec: { recipient: { account: 'rosa' }, ...letter, idempotencyKey: 'slower' } }), segment)).json()
    await database.pool.query(`update delivery_attempts set phase = 'Waiting', next_try_at = now()`)
    // It was given up on, and another has taken it, while the first waited for an answer: which is that nothing went.
    answer = async () => {
      await database.pool.query(`update delivery_attempts set next_try_at = now() + interval '3 minutes', tries = tries + 1`)
      return says(500, 'application_error')()
    }
    await service.work(TENANT)
    expect(await attemptOf(metadata.name)).toMatchObject({ phase: 'Sending', tries: 2 })
  })

  it('goes to one person before it goes to many', async () => {
    await mailing(20)
    world.idAnswers = 503
    const { id } = await send()
    world.idAnswers = undefined
    await later('1 minute')
    await service.work(TENANT)
    expect(got.slice(0, 8).map(({ to }) => to)).toContain('rosa@example.org')
    expect(got).toHaveLength(21)
    expect(await attemptOf(id)).toMatchObject({ phase: 'Sent' })
  })

  it('goes as fast as it is told to, and no faster', async () => {
    await through({ FG_DELIVERY_EMAIL_RATE: '20' })
    await mailing(10)
    await service.work(TENANT)
    const spent = got.at(-1)!.at - got[0].at
    await through()
    expect(got).toHaveLength(10)
    // Nine gaps of 50 ms; each is some milliseconds early or late over a wire.
    expect(spent).toBeGreaterThan(400)
  })

  it('is waited for, where it is due in a moment', async () => {
    world.idAnswers = 503
    const { id } = await send()
    world.idAnswers = undefined
    await database.pool.query(`update delivery_attempts set next_try_at = now() + interval '1 second'`)
    await database.pool.query('update delivery_gates set held_until = now()')
    expect(await service.work(TENANT, { waitsFor: 3_000 })).toBe(1)
    expect(await attemptOf(id)).toMatchObject({ phase: 'Sent' })
  })

  it('is not kept waiting by whoever has the turn and waits for something else', async () => {
    world.idAnswers = 503
    await send()
    world.idAnswers = undefined
    await database.pool.query(`update delivery_attempts set next_try_at = now() + interval '4 seconds'`)
    await database.pool.query('update delivery_gates set held_until = now()')
    const waiting = service.work(TENANT, { worksFor: 8_000, waitsFor: 60_000 })
    await new Promise((resolve) => setTimeout(resolve, 300))
    await mailing(3)
    expect(await service.work(TENANT)).toBe(0)
    await vi.waitFor(() => expect(got).toHaveLength(3), 2_000)
    await waiting
  })

  it('is not kept waiting by one before it that takes long to go', async () => {
    let letGo = () => {}
    const slow = new Promise<void>((resolve) => (letGo = resolve))
    const asked = vi.fn()
    answer = async () => {
      asked()
      await slow
      return GOES()
    }
    await mailing(1)
    const working = service.work(TENANT)
    try {
      await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(1), 2_000)
      answer = GOES
      await mailing(3)
      // It is left to whoever has the turn.
      expect(await service.work(TENANT)).toBe(0)
      await vi.waitFor(() => expect(got).toHaveLength(3), 3_000)
    } finally {
      letGo()
    }
    expect(await working).toBe(4)
  })

  it('is waited for, where it came just as whoever had the turn was done', async () => {
    await mailing(1)
    await mailing(1)
    // The second comes just as the first turn ends, and is due in a moment: whoever brought it found the turn taken.
    await database.pool.query(`update delivery_attempts set next_try_at = null where id = (select id from delivery_attempts order by created_at desc limit 1)`)
    await database.pool.query(`
      create function comes_now() returns trigger language plpgsql as $$ begin
        update delivery_attempts set next_try_at = now() + interval '1 second' where phase = 'Waiting' and next_try_at is null;
        return new;
      end $$;
      create trigger comes_now after update on delivery_gates for each row when (old.held_until is not null and new.held_until is null) execute function comes_now()`)
    try {
      expect(await service.work(TENANT, { waitsFor: 3_000 })).toBe(2)
    } finally {
      await database.pool.query('drop trigger comes_now on delivery_gates; drop function comes_now()')
    }
    expect(got).toHaveLength(2)
  })

  it('is given up on where it stops whatever takes it, every time', async () => {
    const { id } = await send()
    await database.pool.query(`update delivery_attempts set phase = 'Sending', tries = 9, next_try_at = now()`)
    await service.work(TENANT)
    expect(await attemptOf(id)).toMatchObject({ phase: 'Failed', reason: 'NotReached' })
  })
})

describe('what does not go', () => {
  it.each([
    ['too many at once', says(429, 'rate_limit_exceeded', '', { 'retry-after': '3' }), [], 3],
    ['too many in a day', says(429, 'daily_quota_exceeded'), [{ name: 'resend', held_for: 'Quota' }], 600],
    ['a key that is not known', says(403, 'invalid_api_key', 'API key is invalid'), [{ name: 'resend', held_for: 'Account' }], 300],
    ['a key that is not one', says(400, 'validation_error', 'API key is invalid'), [{ name: 'resend', held_for: 'Account' }], 300],
    ['a domain that is not verified', says(403, 'validation_error', 'The 11th.garden domain is not verified'), [{ name: 'resend 11th.garden', held_for: 'Domain' }], 300],
  ])('for %s waits, however often it takes, and is no fault of the email', async (_, why, held, seconds) => {
    answer = why
    const { id, status } = await send()
    expect(status).toEqual({ phase: 'Waiting', method: 'Email' })
    expect(await gates()).toEqual(held)
    const attempt = await attemptOf(id)
    expect(attempt.tries).toBe(0)
    expect(attempt.seconds).toBeGreaterThan(seconds - 5)
    expect(attempt.seconds).toBeLessThanOrEqual(seconds)
    for (let day = 0; day < 12; day++) {
      await later()
      await service.work(TENANT)
    }
    expect(await attemptOf(id)).toMatchObject({ phase: 'Waiting', tries: 0 })
    answer = GOES
    await later()
    await service.work(TENANT)
    expect(await attemptOf(id)).toMatchObject({ phase: 'Sent' })
    expect(await gates()).toEqual([])
  })

  describe('and is a code that somebody is waiting for', () => {
    const code = { subject: '481516 is your code', html: '<p>481516</p>', text: '481516', secrets: ['481516'] }

    it.each([
      ['nothing to send it with', { RESEND_API_KEY: undefined }],
      ['no address it could be from', { FG_DELIVERY_EMAIL_ADDRESS: undefined }],
    ])('is said not to have gone where there is %s, and anything else waits for it', async (_, told) => {
      await through(told)
      try {
        const { id, status } = await send(code)
        expect(status).toMatchObject({ phase: 'Failed', reason: 'NotReached' })
        expect(await service.delivery(TENANT, id)).toMatchObject({ sealed: null })
        expect((await send()).status).toMatchObject({ phase: 'Waiting' })
      } finally {
        await through()
      }
    })

    it.each([
      ['turns the account away', says(403, 'invalid_api_key', 'API key is invalid')],
      ['has had enough for the day', says(429, 'daily_quota_exceeded')],
    ])('is said not to have gone where the provider %s, and does not go later', async (_, why) => {
      answer = why
      expect((await send(code)).status).toMatchObject({ phase: 'Failed', reason: 'NotReached' })
      answer = GOES
      await later()
      await service.work(TENANT)
      expect(got).toEqual([])
    })

    it('goes a moment later where the provider has a hiccup, and is said not to where that goes on', async () => {
      answer = says(500, 'application_error')
      const first = await send(code)
      expect(first.status).toMatchObject({ phase: 'Waiting' })
      expect((await send(code)).status).toMatchObject({ phase: 'Failed', reason: 'NotReached' })
      answer = GOES
      await later('1 minute')
      await service.work(TENANT)
      expect(await attemptOf(first.id)).toMatchObject({ phase: 'Sent' })
      expect((await send(code)).status).toMatchObject({ phase: 'Sent' })
    })
  })

  it('for what is wrong with it fails, and holds up nobody else', async () => {
    answer = says(422, 'validation_error', 'Invalid `to` field')
    expect((await send()).status).toMatchObject({ phase: 'Failed', reason: 'Refused' })
    expect(await gates()).toEqual([])
  })

  it('for no answer is tried for three days, and then is somebody’s to look at', async () => {
    answer = says(500, 'application_error')
    const { id } = await send()
    const waits: number[] = []
    for (let time = 0; time < 20; time++) {
      const { phase, seconds } = await attemptOf(id)
      if (phase !== 'Waiting') break
      waits.push(Math.round(seconds))
      await later('2 days')
      await service.work(TENANT)
    }
    expect(waits.slice(0, 3)).toEqual([5, 60, 300])
    const hours = waits.reduce((sum, wait) => sum + wait, 0) / 3600
    expect(hours).toBeGreaterThan(60)
    expect(await attemptOf(id)).toMatchObject({ phase: 'Failed', reason: 'NotReached' })
    expect((await service.toDo(TENANT)).failed).toHaveLength(1)
  })

  it('keeps many from asking what one was told', async () => {
    const asked = vi.fn(says(429, 'daily_quota_exceeded'))
    answer = asked
    await mailing(40)
    await service.work(TENANT)
    // As many as were on their way when the first was told.
    expect(asked.mock.calls.length).toBeLessThanOrEqual(8)
    expect(await service.heldUp(service.siteOf(TENANT))).toEqual({ why: 'Quota', waiting: 40 })
    // What is for one person asks all the same, as it may be let through by now.
    answer = GOES
    expect((await send()).status).toMatchObject({ phase: 'Sent' })
    expect(await service.heldUp(service.siteOf(TENANT))).toBeUndefined()
    await later()
    await service.work(TENANT)
    expect(got).toHaveLength(41)
  })

  it.each([
    ['its files cannot be read', async (id: string) => service.files.letGoOf([service.files.fileKey(TENANT, id, 0)]), { files: [{ name: 'Rules.pdf', contentType: 'application/pdf', content: 'JVBERi0=' }] }],
    ['the id service answers with a page', async () => void Object.assign(world, { idAnswers: 200, idSays: '<!doctype html><p>Back soon' }), {}],
  ])('where %s is tried for three days as well', async (_, breaks, more) => {
    world.idAnswers = 503
    const { id } = await send(more)
    world.idAnswers = undefined
    await database.pool.query('update delivery_attempts set tries = 0')
    await breaks(id)
    let hours = 0
    for (let time = 0; time < 20; time++) {
      await later('2 days')
      await service.work(TENANT)
      const { phase, seconds } = await attemptOf(id)
      if (phase !== 'Waiting') break
      hours += seconds / 3600
    }
    world.idSays = '{}'
    expect(hours).toBeGreaterThan(60)
    expect(await attemptOf(id)).toMatchObject({ phase: 'Failed', reason: 'NotReached' })
    expect(got).toEqual([])
  })

  it('for one site’s domain holds up no other site', async () => {
    answer = says(403, 'validation_error', 'The 11th.garden domain is not verified')
    await send()
    answer = GOES
    const { DeliverySpec } = await import('@fairgarden/delivery/lib/api')
    const spec = DeliverySpec.parse({ recipient: { account: 'rosa', proof: await world.proofFor('rosa') }, ...letter })
    const { delivery } = await service.accept(service.siteOf(OTHER), { name: 'members', url: world.app.url, isId: false }, spec)
    await service.work(TENANT)
    expect(await service.delivery(OTHER, delivery.id)).toMatchObject({ phase: 'Sent' })
    expect(await service.heldUp(service.siteOf(OTHER))).toBeUndefined()
    expect(await service.heldUp(service.siteOf(TENANT))).toMatchObject({ why: 'Domain' })
  })

  it('says to whoever looks after it what does not answer, once that is more than a hiccup', async () => {
    world.idAnswers = 503
    await send()
    expect(await service.heldUp(service.siteOf(TENANT))).toBeUndefined()
    await later('11 minutes')
    await service.work(TENANT)
    expect(await service.heldUp(service.siteOf(TENANT))).toEqual({ why: 'Contacts', waiting: 1 })
  })

  it('leaves letters to be printed as they were', async () => {
    answer = says(429, 'daily_quota_exceeded')
    await send()
    const { id } = await send({ method: 'Mail' })
    expect(await attemptOf(id)).toMatchObject({ phase: 'Waiting', seconds: null })
    expect((await service.toDo(TENANT)).toMail).toHaveLength(1)
  })
})

it('says where somebody can ask for no more, for a mail program to show', async () => {
  await send({ unsubscribe: 'https://members.garden.test/stop/r-481516' })
  await send()
  expect(got.map(({ headers }) => headers)).toEqual([{ 'List-Unsubscribe': '<https://members.garden.test/stop/r-481516>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }, {}])
})
