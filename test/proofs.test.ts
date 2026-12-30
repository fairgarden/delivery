import { generateKeyPairSync } from 'node:crypto'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetWhatWasLeft, whatWasLeft } from './helpers/after'
import { useDatabase } from './helpers/database'
import { fresh, type Service } from './helpers/fresh'
import { TENANT, useWorld } from './helpers/world'

vi.mock('next/server', async (original) => (await import('./helpers/after')).nextServer(original))

const database = useDatabase()
const world = useWorld()
const segment = `host~${TENANT}`
let service: Service

const letter = { subject: 'Your dues', html: '<p>They are due.</p>', text: 'They are due.' }
const news = { ...letter, category: 'CanWait', digest: { summary: 'They are due.', url: 'https://members.garden.test/dues' } }
const DAY_MS = 24 * 60 * 60_000

const send = async (spec: object, by: 'app' | 'id' = 'app') => {
  const response = await service.takeRequest(await world.signed('POST', 'deliveries', { spec: { recipient: { account: 'rosa' }, ...letter, ...spec } }, { by }), segment)
  // News is seen to once the app has its answer.
  await service.work(TENANT)
  return { status: response.status, body: await response.json() }
}
const made = async (spec: object = {}, by: 'app' | 'id' = 'app') => (await send(spec, by)).body.metadata.name as string
const rowOf = async (id: string) => (await database.pool.query('select phase, reason, proof, proof_expires_at from delivery_deliveries where id = $1', [id])).rows[0]
const attemptOf = async (id: string) => (await database.pool.query('select * from delivery_attempts where delivery_id = $1 order by created_at desc', [id])).rows[0]
const found = async (id: string) => (await service.findDelivery(TENANT, id))!.delivery

/** Everything there is in the database, but what stands in for an inbox on a computer this is being worked on. */
const everything = async () => {
  const { rows } = await database.pool.query(`select table_name from information_schema.tables where table_name like 'delivery\\_%' and table_name <> 'delivery_mock_messages'`)
  const all = await Promise.all(rows.map(({ table_name }) => database.pool.query(`select coalesce(string_agg(row_to_json(t)::text, ' '), '') as said from ${table_name} t`)))
  return all.map(({ rows: [{ said }] }) => said).join(' ')
}

const start = async (told: Record<string, string | undefined> = {}) => {
  service = await fresh({ FG_DELIVERY_MOCK_EMAIL: 'true', FG_DELIVERY_EMAIL_ADDRESS: '{app}@{tenant}', FG_DELIVERY_SECRET: 'first-secret', ...told })
}
beforeAll(async () => {
  await start()
  world.accounts.set('rosa', { name: 'Rosa Ortiz', email: 'rosa@example.org', address: { street_address: '422 E 11th St', postal_code: '10009', country: 'US' } })
  world.accounts.set('luis', { name: 'Luis Vega', email: 'luis@example.org', address: { street_address: '12 High St', country: 'United Kingdom' } })
})
beforeEach(async () => {
  forgetWhatWasLeft()
  world.idAnswers = undefined
  world.allows = true
  world.turnsAway = []
  world.asked.length = 0
  world.accounts.get('rosa')!.address = { street_address: '422 E 11th St', postal_code: '10009', country: 'US' }
  await database.pool.query('truncate delivery_mailings, delivery_deliveries, delivery_gates, delivery_incoming, delivery_read_messages, delivery_preferences cascade')
})

describe('what an app signs about whoever it writes to', () => {
  const other = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey
  it.each<[string, () => Promise<string>]>([
    ['by somebody else', () => world.proofFor('rosa', { key: other })],
    ['by another app', () => world.proofFor('rosa', { by: 'id' })],
    ['of somebody else', () => world.proofFor('luis')],
    ['for another service', () => world.proofFor('rosa', { audience: 'https://elsewhere.test' })],
    ['as something else', () => world.proofFor('rosa', { typ: 'fg-delivery+jwt' })],
    ['too long ago', () => world.proofFor('rosa', { at: Date.now() - 3 * DAY_MS, days: 2 })],
    ['for longer than one is good', () => world.proofFor('rosa', { days: 90 })],
  ])('is of no use %s', async (_, signed) => {
    const { status, body } = await send({ recipient: { account: 'rosa', proof: await signed() } })
    expect([status, body.message]).toEqual([422, expect.stringMatching(/^spec\.recipient\.proof: /)])
    expect(world.asked).toEqual([])
  })

  it('goes with every account, and with nothing else', async () => {
    const taken = async (recipient: object, by: 'app' | 'id' = 'app') => {
      const request = await world.signed('POST', 'deliveries', { spec: { recipient, ...letter } }, { by })
      return (await service.takeRequest(request, segment)).status
    }
    expect(await taken({ account: 'rosa', proof: '' })).toBe(422)
    expect(await taken({ email: 'new@example.org', proof: await world.proofFor('rosa', { by: 'id' }) }, 'id')).toBe(422)
    expect(await taken({ email: 'new@example.org' }, 'id')).toBe(201)
  })

  it('lasts until a digest may have brought it, or for as long as it is of use', async () => {
    const lasting = async (days: number) => ({ recipient: { account: 'rosa', proof: await world.proofFor('rosa', { days }) } })
    const inDays = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString()
    expect((await send({ ...news, ...(await lasting(10)) })).status).toBe(422)
    expect((await send({ ...news, ...(await lasting(41)) })).status).toBe(201)
    expect((await send({ ...news, ...(await lasting(10)), expiresAt: inDays(9) })).status).toBe(201)
    expect((await send({ ...news, ...(await lasting(10)), category: 'Required', readBy: inDays(20) })).status).toBe(422)
    expect((await send({ ...news, ...(await lasting(10)), category: 'Required', readBy: inDays(9) })).status).toBe(201)
    // A code is wanted now, and an app need not sign that it writes to somebody for longer than that.
    expect((await send(await lasting(0.01))).status).toBe(201)
  })

  it('is said of whoever it is wrong for in a mailing, and then none goes', async () => {
    const recipients = [{ account: 'rosa' }, { account: 'luis', proof: await world.proofFor('rosa') }]
    const response = await service.takeMailing(await world.signed('POST', 'mailings', { spec: { recipients, ...letter } }), segment)
    expect([response.status, (await response.json()).message]).toEqual([422, expect.stringMatching(/^spec\.recipients\.1\.proof: /)])
    expect(await database.pool.query('select 1 from delivery_deliveries')).toMatchObject({ rowCount: 0 })
  })

  it('is no part of what is asked for: asking again with another, or with one that has run out, is asking for the same', async () => {
    const id = await made({ idempotencyKey: 'dues-7' })
    const again = await send({ idempotencyKey: 'dues-7', recipient: { account: 'rosa', proof: await world.proofFor('rosa', { at: Date.now() - 3 * DAY_MS, days: 2 }) } })
    expect([again.status, again.body.metadata.name]).toEqual([200, id])
    const many = async () => (await (await service.takeMailing(await world.signed('POST', 'mailings', { spec: { recipients: [{ account: 'rosa' }], ...letter, idempotencyKey: 'news-7' } }), segment)).json()).metadata.name
    expect(await many()).toBe(await many())
  })

  it('goes to the id service each time, a digest’s too', async () => {
    await made()
    await made(news)
    expect(world.asked).toEqual([
      { account: 'rosa', method: 'Email', by: 'app' },
      { account: 'rosa', method: 'Email', by: 'app' },
    ])
    await database.pool.query("update delivery_deliveries set held_until = now() where phase = 'Held'")
    expect(await service.gather(TENANT)).toBe(1)
    await service.work(TENANT)
    expect(world.asked).toHaveLength(3)
    expect(world.asked.at(-1)).toMatchObject({ by: 'app' })
    expect(await service.mailbox()).toEqual(expect.arrayContaining([expect.objectContaining({ to: expect.stringContaining('rosa@example.org') })]))
  })
})

describe('an app the organization’s documents do not let write to people', () => {
  beforeEach(() => void (world.allows = false))

  it('is told that nothing went', async () => {
    const { body } = await send({})
    expect(body.status).toMatchObject({ phase: 'Failed', reason: 'NotAllowed' })
  })

  it('has its news fail as it comes, and not when somebody’s digest is due', async () => {
    const id = await made(news)
    expect(await rowOf(id)).toMatchObject({ phase: 'Failed', reason: 'NotAllowed' })
    // Of news it is told no more than ever.
    const { status } = await (await service.describeRequest(await world.signed('GET', `deliveries/${id}`), segment, id)).json()
    expect(status).toEqual({ phase: 'Handled', method: 'Email' })
  })
})

describe('a digest with something in it of an app that may not write any more', () => {
  const required = { ...news, subject: 'The annual meeting', category: 'Required', readBy: new Date(Date.now() + 30 * DAY_MS).toISOString() }
  const itIsDue = () => database.pool.query("update delivery_deliveries set held_until = now() where phase = 'Held'")
  const digests = async () => (await database.pool.query("select id, phase from delivery_deliveries where category = 'Digest'")).rows

  it.each([
    ['the one whose signature is good for longest', 60],
    ['another', 41],
  ])('goes with what the others wrote, where that is %s', async (_, days) => {
    const theirs = await made({ ...news, recipient: { account: 'rosa', proof: await world.proofFor('rosa', { days }) } })
    const meeting = await made({ ...required, recipient: { account: 'rosa', proof: await world.proofFor('rosa', { by: 'id', days: 50 }) } }, 'id')
    expect([(await rowOf(theirs)).phase, (await rowOf(meeting)).phase]).toEqual(['Held', 'Held'])
    await itIsDue()
    expect(await service.gather(TENANT)).toBe(1)
    world.turnsAway = ['app']
    await database.pool.query('truncate delivery_mock_messages')
    await service.work(TENANT)
    // Nobody had it, and it is put together again without that.
    expect([await digests(), await service.mailbox()]).toEqual([[], []])
    expect(await rowOf(theirs)).toMatchObject({ phase: 'Failed', reason: 'NotAllowed' })
    expect(await rowOf(meeting)).toMatchObject({ phase: 'Held', reason: null })
    expect(await service.gather(TENANT)).toBe(1)
    await service.work(TENANT)
    expect(await digests()).toMatchObject([{ phase: 'Sent' }])
    expect(await rowOf(meeting)).toMatchObject({ phase: 'Sent' })
    const [{ html }, ...more] = await service.mailbox()
    expect(more).toEqual([])
    expect(html).toContain('The annual meeting')
    expect(html).not.toContain('Your dues')
  })

  it.each([
    ['whoever comes by', async () => (service.seeToTheRest(service.siteOf(TENANT)), whatWasLeft())],
    ['the button in the mailbox', () => service.sendDigestsNow(service.siteOf(TENANT))],
  ])('is put together again at once by %s, and goes', async (_, comesBy) => {
    await made(news)
    const meeting = await made(required, 'id')
    await itIsDue()
    world.turnsAway = ['app']
    await database.pool.query('truncate delivery_mock_messages')
    // One call alone: those that brought it have left theirs to do as well.
    forgetWhatWasLeft()
    await comesBy()
    expect(await rowOf(meeting)).toMatchObject({ phase: 'Sent' })
    const [{ html }, ...more] = await service.mailbox()
    expect(more).toEqual([])
    expect(html).toContain('The annual meeting')
    expect(html).not.toContain('Your dues')
  })

  const both = async (days: number) => {
    const theirs = await made({ ...news, recipient: { account: 'rosa', proof: await world.proofFor('rosa', { days }) } })
    const meeting = await made({ ...required, recipient: { account: 'rosa', proof: await world.proofFor('rosa', { by: 'id', days: 50 }) } }, 'id')
    await itIsDue()
    await service.gather(TENANT)
    await service.work(TENANT)
    const [{ id }] = await digests()
    return { theirs, meeting, id }
  }
  /** Whoever is asked by, now that one of them may not. */
  const turnedAway = async () => {
    world.turnsAway = ['app']
    world.asked.length = 0
    await database.pool.query('truncate delivery_mock_messages')
  }
  const onPaper = async () => {
    await service.savePaperDigests(TENANT, 'ana', true)
    await service.saveChoices(TENANT, 'rosa', 'rosa', { often: 'Monthly', method: 'Mail', groups: [], tags: [] })
  }

  describe.each([
    ['the one whose signature is good for longest', 60],
    ['another', 41],
  ])('where that is %s', (_, days) => {
    it('is taken apart as well when somebody sends it again after it came back', async () => {
      const { theirs, meeting, id } = await both(days)
      await service.cameOfAttempt(TENANT, (await attemptOf(id)).id, 'bounced')
      await turnedAway()
      await service.sendAgain(TENANT, id, 'ana', 'Email')
      await service.work(TENANT)
      expect(world.asked.map(({ by }) => by).sort()).toEqual(['app', 'id'])
      expect([await digests(), await service.mailbox()]).toEqual([[], []])
      expect(await rowOf(theirs)).toMatchObject({ phase: 'Failed', reason: 'NotAllowed' })
      expect(await rowOf(meeting)).toMatchObject({ phase: 'Held', reason: null })
    })

    it('has no envelope on paper, and is put together again without that', async () => {
      await onPaper()
      const { theirs, meeting, id } = await both(days)
      const site = service.siteOf(TENANT)
      await turnedAway()
      expect(await service.addressNow(site, id, 'ana')).toBe('put-back')
      expect(await service.addressNow(site, id, 'ana')).toBeUndefined()
      expect(await rowOf(theirs)).toMatchObject({ phase: 'Failed', reason: 'NotAllowed' })
      expect(await rowOf(meeting)).toMatchObject({ phase: 'Held', reason: null })
      await service.gather(TENANT)
      await service.work(TENANT)
      const [again] = await digests()
      expect(await service.addressNow(site, again.id, 'ana')).toMatchObject({ name: 'Rosa Ortiz' })
      const letter = await service.letterOf(TENANT, again.id, 'ana')
      expect(letter!.html).toContain('The annual meeting')
      expect(letter!.html).not.toContain('Your dues')
    })

    it('is left as it is once its envelope was opened, as it may be in the mail', async () => {
      await onPaper()
      const { id } = await both(days)
      const site = service.siteOf(TENANT)
      expect(await service.addressNow(site, id, 'ana')).toMatchObject({ name: 'Rosa Ortiz' })
      await turnedAway()
      expect(await service.addressNow(site, id, 'ana')).toBe('opened-before')
      await service.mailed(TENANT, id, 'ana', { on: '2026-12-27', tracking: null })
      expect(await digests()).toMatchObject([{ id, phase: 'Sent' }])
    })

    it('does not go by email in place of a letter with that in it either', async () => {
      await onPaper()
      const { theirs, meeting, id } = await both(days)
      await turnedAway()
      await service.sendAgain(TENANT, id, 'ana', 'Email')
      await service.work(TENANT)
      expect(await service.mailbox()).toEqual([])
      expect((await rowOf(theirs)).reason).toBe('NotAllowed')
      expect(await rowOf(meeting)).toMatchObject({ phase: 'Held', reason: null })
    })
  })

  it('is not sent by a process that another took it from', async () => {
    const theirs = await made(news)
    await made({ ...required, recipient: { account: 'rosa', proof: await world.proofFor('rosa', { by: 'id' }) } }, 'id')
    await itIsDue()
    await service.gather(TENANT)
    await turnedAway()
    // While the id service is asked, the other has put it back.
    const push = world.asked.push.bind(world.asked)
    let isTaken: Promise<unknown> | undefined
    world.asked.push = (...asked) => {
      isTaken ??= database.pool.query("update delivery_deliveries set digest_id = null where category <> 'Digest'").then(() => database.pool.query("delete from delivery_deliveries where category = 'Digest'"))
      return push(...asked)
    }
    try {
      await service.work(TENANT)
      await isTaken
    } finally {
      Reflect.deleteProperty(world.asked, 'push')
    }
    expect(await service.mailbox()).toEqual([])
    expect(await rowOf(theirs)).toMatchObject({ phase: 'Held' })
  })

  it('does not go where nobody in it may', async () => {
    const id = await made(news)
    await itIsDue()
    await service.gather(TENANT)
    world.allows = false
    await service.work(TENANT)
    expect(await service.gather(TENANT)).toBe(0)
    expect([await digests(), (await rowOf(id)).reason]).toEqual([[], 'NotAllowed'])
  })
})

it('asks after nobody for news that they turned off: they are shown who had something sent to them', async () => {
  await service.saveChoices(TENANT, 'rosa', 'rosa', { often: 'Never', method: 'Email', groups: [], tags: [] })
  expect(await rowOf(await made(news))).toMatchObject({ phase: 'Cancelled', reason: 'Unwanted' })
  expect(world.asked).toEqual([])
})

it('waits where the id service does not know the site, which says nothing of the person', async () => {
  world.idAnswers = 404
  world.idSays = JSON.stringify({ apiVersion: 'v1', kind: 'Status', status: 'Failure', code: 404, reason: 'NotFound', message: 'There is no such site.' })
  const id = await made()
  world.idSays = '{}'
  expect(await rowOf(id)).toMatchObject({ phase: 'Waiting', reason: null })
})

it('takes a request from an app whose clock is a little ahead, once, and none that is further', async () => {
  const from = async (ahead: number, jti: string) => (await service.takeRequest(await world.signed('POST', 'deliveries', { spec: { recipient: { account: 'rosa' }, ...letter } }, { ahead, jti }), segment)).status
  expect([await from(3, 'a-1'), await from(3, 'a-1'), await from(30, 'a-2')]).toEqual([201, 401, 401])
})

it('is asked as news comes, also right after the id service was away', async () => {
  world.idAnswers = 503
  await made()
  world.idAnswers = undefined
  world.allows = false
  await database.pool.query("update delivery_gates set held_until = now() where name like 'contacts%'")
  expect(await rowOf(await made(news))).toMatchObject({ phase: 'Failed', reason: 'NotAllowed' })
})

it('is tried again where whatever stands before the id service says no', async () => {
  world.idAnswers = 403
  world.idSays = '<h1>Forbidden</h1>'
  const id = await made()
  world.idSays = '{}'
  expect(await rowOf(id)).toMatchObject({ phase: 'Waiting', reason: null })
})

describe('what an app signed for something in a digest', () => {
  it('is kept for as long as the digest can still go again, and no longer', async () => {
    const id = await made(news)
    await database.pool.query("update delivery_deliveries set held_until = now() where phase = 'Held'")
    await service.gather(TENANT)
    await service.work(TENANT)
    const kept = async () => (await database.pool.query('select count(proof)::int as n from delivery_deliveries')).rows[0].n
    const { db } = service
    expect([(await rowOf(id)).phase, await kept()]).toEqual(['Sent', 2])
    await database.pool.query("update delivery_deliveries set updated_at = now() - interval '8 days'")
    await service.forgetProofs(await db())
    expect(await kept()).toBe(0)
  })

  it('is let go as soon as they have it', async () => {
    await made(news)
    await database.pool.query("update delivery_deliveries set held_until = now() where phase = 'Held'")
    await service.gather(TENANT)
    await service.work(TENANT)
    const [{ id }] = (await database.pool.query("select id from delivery_deliveries where category = 'Digest'")).rows
    await service.cameOfAttempt(TENANT, (await attemptOf(id)).id, 'delivered')
    expect((await database.pool.query('select count(proof)::int as n from delivery_deliveries')).rows).toEqual([{ n: 0 }])
  })
})

describe('with nothing left to look somebody up with', () => {
  /** What an app signed for each of them has run out, whether or not anybody has let go of it yet; and a schedule calls. */
  const runsOut = async (isLetGo = true) => {
    await database.pool.query("update delivery_deliveries set proof_expires_at = now() - interval '1 minute' where proof is not null")
    if (isLetGo) await service.forgetProofs(await service.db())
    service.seeToTheRest(service.siteOf(TENANT))
    await whatWasLeft()
  }
  const asked = async (id: string) => (await (await service.describeRequest(await world.signed('GET', `deliveries/${id}`), segment, id)).json()).status
  const inDays = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString()
  const required = { category: 'Required', digest: news.digest, readBy: inDays(80) }
  const paper = (account: string) => service.saveChoices(TENANT, account, account, { often: 'Monthly', method: 'Mail', groups: [], tags: [] })
  const digested = async () => {
    await database.pool.query("update delivery_deliveries set held_until = now() where phase = 'Held' and digest_id is null")
    await service.gather(TENANT)
  }
  beforeEach(() => service.savePaperDigests(TENANT, 'ana', true))

  it.each([true, false])('nothing is held that can’t go any more, whatever it waits for (let go of: %s)', async (isLetGo) => {
    // Nothing is set up to send email with, so each waits for that.
    await start({ FG_DELIVERY_MOCK_EMAIL: undefined })
    try {
      await paper('rosa')
      // In a digest that nobody has mailed, in one that no provider has taken, and in none yet; a letter; and emails that wait for their time, and for nothing else.
      const all = [await made(required), await made({ ...required, recipient: { account: 'luis' } })]
      await digested()
      await service.work(TENANT)
      all.push(await made({ ...required, recipient: { account: 'luis' } }), await made({ method: 'Mail' }), await made({ method: 'CertifiedMail' }), await made({ sendAt: inDays(3) }), await made())
      for (const id of all) expect(await asked(id)).toMatchObject({ phase: 'Waiting' })
      expect((await database.pool.query("select method, phase from delivery_deliveries where category = 'Digest' order by method")).rows).toEqual([{ method: 'Email', phase: 'Waiting' }, { method: 'Mail', phase: 'Waiting' }])
      await database.pool.query("update delivery_deliveries set held_until = now() where phase = 'Held' and digest_id is null")
      await runsOut(isLetGo)
      await runsOut(isLetGo)
      for (const id of all) expect(await asked(id)).toMatchObject({ phase: 'Failed', reason: 'NotAllowed' })
      expect((await database.pool.query("select phase from delivery_deliveries where phase in ('Waiting', 'Sending', 'Held')")).rows).toEqual([])
    } finally {
      await start()
    }
  })

  it('is for somebody to see to: that did not arrive, a digest as one', async () => {
    await paper('rosa')
    const [within, letter] = [await made(required), await made({ method: 'Mail' })]
    await digested()
    await service.work(TENANT)
    expect((await service.toDo(TENANT)).toMail).toHaveLength(2)
    await runsOut()
    const { toMail, failed } = await service.toDo(TENANT)
    expect([toMail, failed.length, failed.map(({ id }) => id).includes(letter), failed.map(({ id }) => id).includes(within)]).toEqual([[], 2, true, false])
    expect((await service.findDelivery(TENANT, letter))!.events.map(({ act }) => act)).toEqual(['received', 'failed'])
    expect(await service.addressNow(service.siteOf(TENANT), letter, 'secretary')).toBe('not-allowed')
  })

  it('is no reason for what somebody brings, nor for a letter that has its address on it', async () => {
    const [brought, addressed] = [await made({ method: 'InPerson' }), await made({ method: 'Mail' })]
    await service.addressNow(service.siteOf(TENANT), addressed, 'secretary')
    await runsOut()
    expect([(await asked(brought)).phase, (await asked(addressed)).phase]).toEqual(['Waiting', 'Waiting'])
    await service.mailed(TENANT, addressed, 'secretary', { on: '2027-01-13', tracking: null })
  })

  it('may have been mailed all the same, where there was a letter to mail', async () => {
    const letter = await made({ method: 'Mail' })
    await runsOut()
    await service.mailed(TENANT, letter, 'secretary', { on: '2027-01-13', tracking: null })
    expect(await rowOf(letter)).toMatchObject({ phase: 'Sent' })
    world.allows = false
    const never = await made({ method: 'Mail' })
    expect(await rowOf(never)).toMatchObject({ phase: 'Failed', reason: 'NotAllowed' })
    await expect(service.mailed(TENANT, never, 'secretary', { on: '2027-01-13', tracking: null })).rejects.toThrow(service.MovedOn)
  })
})

describe('where people are', () => {
  it('is kept nowhere: not of an email, nor a letter, nor a digest', async () => {
    await made()
    await made({ method: 'Mail', recipient: { account: 'luis' } })
    await made({ method: 'InPerson' })
    await made(news)
    await made({ recipient: { email: 'new@example.org' } }, 'id')
    await database.pool.query("update delivery_deliveries set held_until = now() where phase = 'Held'")
    await service.gather(TENANT)
    await service.work(TENANT)
    const said = await everything()
    expect(said).toContain('Rosa Ortiz')
    for (const address of ['rosa@example.org', 'luis@example.org', 'new@example.org', '422 E 11th', '12 High St', '10009', 'United Kingdom']) expect(said).not.toContain(address)
  })

  it('is kept of somebody with no account until their email has gone, as there is nobody to ask', async () => {
    await start({ FG_DELIVERY_MOCK_EMAIL: undefined, FG_DELIVERY_SMTP_URL: undefined })
    const id = await made({ recipient: { email: 'new@example.org' } }, 'id')
    expect(await attemptOf(id)).toMatchObject({ phase: 'Waiting', email: 'new@example.org' })
    await start()
    await database.pool.query('update delivery_attempts set next_try_at = now()')
    await service.work(TENANT)
    expect(await attemptOf(id)).toMatchObject({ phase: 'Sent', email: null, sent_to: null })
  })

  it('is looked up as an envelope is opened, which is written down', async () => {
    const abroad = await made({ method: 'Mail', recipient: { account: 'luis' } })
    expect(await attemptOf(abroad)).toMatchObject({ abroad: true })
    const id = await made({ method: 'Mail' })
    expect(await attemptOf(id)).toMatchObject({ abroad: false })
    world.asked.length = 0
    expect(await service.addressNow(service.siteOf(TENANT), id, 'secretary')).toEqual({ name: 'Rosa Ortiz', address: { street_address: '422 E 11th St', postal_code: '10009', country: 'US' } })
    expect(world.asked).toEqual([{ account: 'rosa', method: 'Mail', by: 'app' }])
    expect((await service.findDelivery(TENANT, id))!.events.map(({ act }) => act)).toContain('envelope')
  })

  it('is not to be had for one where nobody can say, has written it down, or may tell', async () => {
    const id = await made({ method: 'Mail' })
    const asked = () => service.addressNow(service.siteOf(TENANT), id, 'secretary')
    world.idAnswers = 503
    expect(await asked()).toBe('not-now')
    world.idAnswers = undefined
    world.allows = false
    expect(await asked()).toBe('not-allowed')
    world.allows = true
    delete world.accounts.get('rosa')!.address
    expect(await asked()).toBe('no-address')
    await database.pool.query("update delivery_deliveries set proof_expires_at = now() - interval '1 minute'")
    expect(await asked()).toBe('not-allowed')
    // Nobody saw one.
    expect((await service.findDelivery(TENANT, id))!.events.map(({ act }) => act)).not.toContain('envelope')
  })
})

describe('what an app signed is let go', () => {
  const swept = async () => {
    const { db } = await import('@fairgarden/delivery/lib/db')
    await service.forgetProofs(await db())
  }

  it('once they have it', async () => {
    const id = await made({ method: 'InPerson' })
    expect((await rowOf(id)).proof).not.toBeNull()
    await service.received(TENANT, id, 'secretary', { on: '2027-01-13', who: null })
    expect(await rowOf(id)).toMatchObject({ phase: 'Delivered', proof: null, proof_expires_at: null })
  })

  it('once somebody sets it aside, or would rather not have it', async () => {
    const id = await made({ method: 'Mail' })
    await service.cancel(TENANT, id, 'secretary')
    expect(await rowOf(id)).toMatchObject({ phase: 'Cancelled', proof: null })
    await database.pool.query("insert into delivery_preferences (tenant, account, often) values ($1, 'rosa', 'Never')", [TENANT])
    expect(await rowOf(await made(news))).toMatchObject({ phase: 'Cancelled', reason: 'Unwanted', proof: null })
  })

  it('a week after an email went, where nothing says that it arrived', async () => {
    const id = await made()
    await swept()
    // It may come back still, and then goes another way.
    expect((await rowOf(id)).proof).not.toBeNull()
    await database.pool.query("update delivery_deliveries set updated_at = now() - interval '8 days'")
    await swept()
    expect(await rowOf(id)).toMatchObject({ phase: 'Sent', proof: null })
  })

  it('once it has run out, and then nothing goes again from here', async () => {
    const id = await made({ method: 'Mail' })
    expect(service.canGoAgain(await found(id))).toBe(true)
    await database.pool.query("update delivery_deliveries set proof_expires_at = now() - interval '1 minute'")
    const over = await found(id)
    expect([service.couldGoAgain(over), service.canGoAgain(over)]).toEqual([true, false])
    await expect(service.sendAgain(TENANT, id, 'secretary', 'InPerson')).rejects.toThrow()
    await swept()
    expect(await rowOf(id)).toMatchObject({ phase: 'Failed', reason: 'NotAllowed', proof: null })
  })

  it('but not as a letter is sent another way', async () => {
    const id = await made({ method: 'Mail' })
    await service.sendAgain(TENANT, id, 'secretary', 'InPerson')
    await service.work(TENANT)
    expect(await rowOf(id)).toMatchObject({ phase: 'Waiting', reason: null })
    expect(service.canGoAgain(await found(id))).toBe(true)
  })
})

describe('an answer', () => {
  const answerFrom = async (id: string, from: string) => {
    const raw = `From: Rosa <${from}>\r\nTo: members+${id}@${TENANT}\r\nSubject: Re: Your dues\r\nMessage-ID: <${Math.random()}@example.org>\r\n\r\nThank you.\r\n`
    await service.takeIn({ source: 'smtp', sourceId: crypto.randomUUID(), recipients: [`members+${id}@${TENANT}`], raw: new TextEncoder().encode(raw) })
    return (await database.pool.query('select account from delivery_incoming order by received_at desc limit 1')).rows[0].account
  }

  it('is known to be from whoever it went to, though their address is not kept', async () => {
    const id = await made()
    expect(await answerFrom(id, 'Rosa@Example.org')).toBe('rosa')
    expect(await answerFrom(id, 'luis@example.org')).toBeNull()
  })

  it('is known still once the secret is another, for as long as the one before is there', async () => {
    const id = await made()
    await start({ FG_DELIVERY_SECRET: 'second-secret first-secret' })
    expect(await answerFrom(id, 'rosa@example.org')).toBe('rosa')
    await start({ FG_DELIVERY_SECRET: 'third-secret second-secret' })
    expect(await answerFrom(id, 'rosa@example.org')).toBeNull()
    await start()
  })
})
