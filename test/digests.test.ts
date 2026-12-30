import pg from 'pg'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { declaredMigrations, migrate, rollback } from '@fairgarden/distribution/migrations'
import type { Choices } from '@fairgarden/delivery/lib/often'
import { forgetWhatWasLeft, whatWasLeft } from './helpers/after'
import { isServer, ROOT, useDatabase } from './helpers/database'
import { fresh, type Service } from './helpers/fresh'
import { TENANT, useWorld } from './helpers/world'

vi.mock('next/server', async (original) => (await import('./helpers/after')).nextServer(original))

const database = useDatabase()
const world = useWorld()
const segment = `host~${TENANT}`
let service: Service

const news = {
  recipient: { account: 'rosa' },
  from: { name: 'Garden Committee' },
  subject: 'Spring planting starts in March',
  html: '<p>Seeds are in the shed.</p>',
  text: 'Seeds are in the shed from March 1.\n\nBring gloves, and a friend.',
  category: 'CanWait',
  digest: { summary: 'Seeds are in the shed from March 1.', url: 'https://members.garden.test/news/spring?a=1&b=2' },
}
const required = { ...news, from: { name: 'Secretary' }, subject: 'The annual meeting', text: 'It is on February 7.', category: 'Required', digest: { summary: 'Vote for the board.', url: 'https://members.garden.test/meetings/annual' } }
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()

const post = async (spec: object) => service.takeRequest(await world.signed('POST', 'deliveries', { spec }), segment)
const send = async (spec: object) => {
  const response = await post(spec)
  expect(response.status, await response.clone().text()).toBe(201)
  // News goes once its app has its answer.
  await service.work(TENANT)
  return (await response.json()) as { metadata: { name: string }; spec: object; status: Record<string, unknown> }
}
const asked = async (name: string) => (await service.describeRequest(await world.signed('GET', `deliveries/${name}`), segment, name)).json()
const choose = (what: Partial<Choices>, account = 'rosa') => service.saveChoices(TENANT, account, account, { often: 'Weekly', method: 'Email', groups: [], tags: [], ...what })
/** The day comes that something is held for. */
const itIsDue = () => database.pool.query("update delivery_deliveries set held_until = now() - interval '1 minute' where phase = 'Held' and digest_id is null")
const theDayComes = async () => {
  await itIsDue()
  service.seeToTheRest(service.siteOf(TENANT))
  await whatWasLeft()
}
const digests = async () => (await database.pool.query("select * from delivery_deliveries where category = 'Digest' order by created_at")).rows
const mailbox = async () => (await service.mailbox()).map(({ to, subject, html, text, unsubscribe }: { to: string; subject: string; html: string; text: string | null; unsubscribe?: string | null }) => ({ to, subject, html, text, unsubscribe }))

beforeAll(async () => {
  service = await fresh({ FG_DELIVERY_MOCK_EMAIL: 'true', FG_DELIVERY_EMAIL_ADDRESS: '{app}@11th.garden', FG_DELIVERY_SECRET: 'a test secret' })
  world.accounts.set('rosa', { name: 'Rosa Ortiz', email: 'rosa@example.org', address: { street_address: '422 E 11th St', locality: 'New York', region: 'NY', postal_code: '10009' } })
  world.accounts.set('sam', { name: 'Sam Lee', email: 'sam@example.org' })
  world.accounts.set('may', { name: 'May Ito' })
})
beforeEach(async () => {
  forgetWhatWasLeft()
  world.idAnswers = undefined
  await database.pool.query('truncate delivery_mailings, delivery_deliveries, delivery_mock_messages, delivery_gates, delivery_preferences, delivery_settings, delivery_people cascade')
})

describe('what can wait', () => {
  it('is held, comes all together on the day, and its app is told that it is seen to', async () => {
    const [one, other] = [await send(news), await send({ ...news, from: {}, subject: 'New compost bins', digest: { ...news.digest, title: 'Three compost bins', summary: 'One to fill, <one> to turn.' } })]
    expect(one.status).toEqual({ phase: 'Handled', method: 'Email' })
    expect(one.spec).toMatchObject({ category: 'CanWait' })
    await whatWasLeft()
    expect(await mailbox()).toEqual([])
    const { delivery } = (await service.findDelivery(TENANT, one.metadata.name))!
    expect(delivery).toMatchObject({ phase: 'Held', recipientName: 'Rosa Ortiz', digestId: null })
    expect([delivery.heldUntil!.getUTCDay(), delivery.heldUntil!.getUTCHours()]).toEqual([1, 13])

    await theDayComes()
    const [email, ...more] = await mailbox()
    expect(more).toEqual([])
    expect(email).toMatchObject({ to: 'rosa@example.org', subject: expect.stringMatching(/^News from 11th\.garden, \w+ \d+, \d{4}$/) })
    for (const said of ['Spring planting starts in March', 'Garden Committee', 'Three compost bins', 'One to fill, &lt;one&gt; to turn.', 'https://members.garden.test/news/spring?a=1&amp;b=2', 'It comes once a week']) expect(email.html).toContain(said)
    expect(email.text).toContain('One to fill, <one> to turn.')
    expect(email.text).not.toContain('Bring gloves')
    const [digest] = await digests()
    expect(digest).toMatchObject({ phase: 'Sent', account: 'rosa', recipient_name: 'Rosa Ortiz', service: 'delivery' })
    for (const { metadata } of [one, other]) {
      expect((await service.findDelivery(TENANT, metadata.name))!.delivery).toMatchObject({ phase: 'Sent', digestId: digest.id })
      expect((await asked(metadata.name)).status).toEqual({ phase: 'Handled', method: 'Email' })
    }
    // It is nowhere twice: not in what apps sent, and not a second time the next day.
    expect((await service.listed(TENANT, { limit: 10, offset: 0 })).map(({ id }) => id)).not.toContain(digest.id)
    expect((await service.listedDigests(TENANT, { limit: 10, offset: 0 })).map(({ id }) => id)).toEqual([digest.id])
    await theDayComes()
    expect(await mailbox()).toHaveLength(1)
  })

  it('comes at once to whoever works on this, who asks for it', async () => {
    await send(news)
    await choose({ often: 'Monthly' }, 'sam')
    await send({ ...news, recipient: { account: 'sam' } })
    await service.sendDigestsNow(service.siteOf(TENANT))
    expect((await mailbox()).map(({ to }) => to).sort()).toEqual(['rosa@example.org', 'sam@example.org'])
  })

  it('has in it the digest version its app wrote, and by itself the whole of it', async () => {
    const own = { ...news, digest: { html: '<p>Seeds are in <strong>the shed</strong>.</p><ul><li>Gloves</li><li>A friend</li></ul>', url: news.digest.url } }
    await send(own)
    await theDayComes()
    await choose({ often: 'AsItComes' })
    await send(own)
    const [digest, whole] = await mailbox()
    expect(digest.html).toContain('Seeds are in <strong>the shed</strong>.')
    expect(digest.text).toContain(' * Gloves')
    expect(digest.html).toContain('Spring planting starts in March')
    // By itself it is as its app wrote it, with how to get less of it under that.
    expect(whole.subject).toBe(news.subject)
    expect(whole.html.startsWith(news.html)).toBe(true)
    expect(whole.text!.startsWith(news.text)).toBe(true)
    expect(whole.html).not.toContain('the shed</strong>')
    expect((await post({ ...own, digest: { ...own.digest, html: '<h1>Seeds</h1>' } })).status).toBe(422)
  })

  it.each<[string, { account?: string; idAnswers?: number; then?: (id: string) => Promise<unknown> }]>([
    ['it goes', {}],
    ['the id service is away', { idAnswers: 503 }],
    ['they have no address', { account: 'may' }],
    ['they have no account', { account: 'nobody' }],
    ['it came back', { then: () => database.pool.query("update delivery_deliveries set phase = 'Failed', reason = 'Bounced' where phase = 'Sent'") }],
    ['they had it by mail after all', { then: (id) => database.pool.query("update delivery_deliveries set method = 'Mail' where id = $1 and phase = 'Sent'", [id]) }],
    ['somebody here cancelled it', { then: (id) => service.cancel(TENANT, id, 'secretary').catch(() => undefined) }],
  ])('looks the same to its app whatever they chose, where %s', async (_, { account = 'rosa', idAnswers, then }) => {
    const said = []
    for (const often of ['AsItComes', 'Weekly', 'Monthly', 'Never'] as const) {
      await choose({ often }, account)
      world.idAnswers = idAnswers
      const { metadata, status } = await send({ ...news, recipient: { account } })
      await then?.(metadata.name)
      said.push(status, (await asked(metadata.name)).status)
    }
    expect(new Set(said.map((status) => JSON.stringify(status)))).toEqual(new Set([JSON.stringify({ phase: 'Handled', method: 'Email' })]))
    expect(await digests()).toEqual([])
  })

  it('is answered before anything is done with it, as how long that took would say what they chose', async () => {
    for (const often of ['AsItComes', 'Weekly', 'Never'] as const) {
      await choose({ often })
      world.asked.length = 0
      expect((await (await post(news)).json()).status).toEqual({ phase: 'Handled', method: 'Email' })
      expect([world.asked, await mailbox()]).toEqual([[], []])
      await database.pool.query('truncate delivery_deliveries cascade')
    }
    await choose({ often: 'AsItComes' })
    forgetWhatWasLeft()
    await post(news)
    await whatWasLeft()
    expect(await mailbox()).toHaveLength(1)
  })

  it('cannot say to its app whether one person opened it', async () => {
    const response = await post({ ...news, trackOpens: true })
    expect([response.status, (await response.json()).message]).toEqual([422, expect.stringContaining('spec.trackOpens')])
  })

  it('has an app’s own link as the app wrote it, whatever is in that', async () => {
    // Nothing an app can write is what stands for the digest’s own ID while it is drawn.
    const url = 'https://members.garden.test/news?r=00000000-0000-4000-8000-000000000000'
    await send({ ...news, digest: { ...news.digest, url } })
    await theDayComes()
    const [{ html }] = await mailbox()
    const { rows: [{ id }] } = await database.pool.query("select a.id from delivery_attempts a join delivery_deliveries d on d.id = a.delivery_id where d.category = 'Digest'")
    expect(html).toContain(url)
    expect(html).toContain(`https://11th.garden/preferences/stop/${id}`)
    expect(html).not.toContain(`r=${id}`)
  })

  it('goes now, and by itself, to whoever would rather have each as it comes', async () => {
    await choose({ groups: [{ name: 'garden committee', often: 'AsItComes' }] })
    await send(news)
    await send({ ...news, from: { name: 'Events Committee' }, subject: 'A potluck' })
    expect((await mailbox()).map(({ subject }) => subject)).toEqual(['Spring planting starts in March'])
  })

  it('that is over before their digest is in none', async () => {
    const { metadata } = await send({ ...news, expiresAt: inDays(0.001) })
    expect((await service.findDelivery(TENANT, metadata.name))!.delivery).toMatchObject({ phase: 'Cancelled', reason: 'Unwanted' })
    // Or is late: nobody came by on the day.
    const late = await send(news)
    await database.pool.query("update delivery_deliveries set expires_at = now() - interval '1 second' where id = $1", [late.metadata.name])
    await theDayComes()
    expect([await mailbox(), await digests()]).toEqual([[], []])
    expect((await asked(late.metadata.name)).status).toEqual({ phase: 'Handled', method: 'Email' })
  })

  it('is still held where the id service, or a digest, does not come to anything', async () => {
    world.idAnswers = 503
    const { metadata } = await send(news)
    expect((await service.findDelivery(TENANT, metadata.name))!.delivery).toMatchObject({ phase: 'Held', recipientName: null })
    await itIsDue()
    expect(await service.gather(TENANT)).toBe(1)
    await service.work(TENANT)
    expect(await digests()).toMatchObject([{ phase: 'Waiting' }])
    expect((await service.findDelivery(TENANT, metadata.name))!.delivery).toMatchObject({ phase: 'Held' })
  })

  it.each([
    ['nothing for a digest', { digest: undefined }, /digest/],
    ['a file', { files: [{ name: 'a.txt', content: 'aGk=' }] }, /files/],
    ['a way in', { html: '<p>4815 1623</p>', secrets: ['4815 1623'], text: '4815 1623' }, /secrets/],
    ['a letter asked for', { method: 'Mail' }, /method/],
    ['a day to be read by', { readBy: '2027-01-20T00:00:00Z' }, /readBy/],
    ['a digest of what goes at once', { category: 'AtOnce' }, /digest/],
    ['a link that is none', { digest: { ...news.digest, url: 'javascript:alert(1)' } }, /digest\.url/],
    ['two lines for one', { digest: { ...news.digest, title: 'One\nTwo' } }, /digest\.title/],
  ])('is refused with %s', async (_, more, why) => {
    const response = await post({ ...news, ...more })
    expect(response.status).toBe(422)
    expect((await response.json()).message).toMatch(why)
  })

  it('is refused for an address with no account', async () => {
    const response = await service.takeRequest(await world.signed('POST', 'deliveries', { spec: { ...news, recipient: { email: 'new@example.org' } } }, { by: 'id' }), segment)
    expect(response.status).toBe(422)
  })

  it('is the same again only with the same of all that', async () => {
    const first = await send({ ...news, idempotencyKey: 'spring' })
    const again = await post({ ...news, idempotencyKey: 'spring' })
    expect([again.status, (await again.json()).metadata.name]).toEqual([200, first.metadata.name])
    expect((await post({ ...news, idempotencyKey: 'spring', digest: { ...news.digest, summary: 'Another.' } })).status).toBe(409)
  })
})

describe('what every member is to have', () => {
  it('goes by itself where nothing says that a digest is in time', async () => {
    for (const often of ['Weekly', 'Monthly', 'Never'] as const) {
      await choose({ often })
      expect((await send(required)).status).toMatchObject({ phase: 'Sent' })
    }
    expect((await mailbox()).map(({ unsubscribe }) => unsubscribe ?? null)).toEqual([null, null, null])
  })

  it('is first in a digest that is, and says when it has gone', async () => {
    await send(news)
    const { metadata, status, spec } = await send({ ...required, readBy: inDays(20) })
    expect(status).toEqual({ phase: 'Waiting' })
    expect(spec).toMatchObject({ category: 'Required', readBy: expect.any(String) })
    await theDayComes()
    const [{ text }] = await mailbox()
    expect(text!.indexOf('The annual meeting')).toBeLessThan(text!.indexOf('Spring planting'))
    expect(text).toMatch(/For every member[\s\S]*Secretary · Read by[\s\S]*News/)
    expect((await asked(metadata.name)).status).toMatchObject({ phase: 'Sent', sentOn: expect.any(String) })
  })

  it('is let out, by itself, once they want no more news', async () => {
    await send(news)
    const { metadata } = await send({ ...required, readBy: inDays(20) })
    await choose({ often: 'Never' })
    await service.work(TENANT)
    expect((await mailbox()).map(({ subject }) => subject)).toEqual(['The annual meeting'])
    expect((await asked(metadata.name)).status).toMatchObject({ phase: 'Sent' })
    await theDayComes()
    expect(await digests()).toEqual([])
  })

  describe('in a digest that does not go', () => {
    /** The digest was written so long ago, and nothing has sent it. */
    const isHeldUp = async (ago: string) => {
      await itIsDue()
      expect(await service.gather(TENANT)).toBeGreaterThan(0)
      await database.pool.query("update delivery_deliveries set created_at = now() - $1::interval where category = 'Digest'", [ago])
    }
    const toBeReadIn = (days: number, name: string) => database.pool.query('update delivery_deliveries set read_by = $1 where id = $2', [inDays(days), name])
    const written = async () => {
      await send(news)
      return (await send({ ...required, readBy: inDays(20) })).metadata.name
    }

    it('goes by itself a day before it is to be read, before that digest and once', async () => {
      const name = await written()
      await isHeldUp('3 hours')
      await toBeReadIn(1.1, name)
      expect(await service.letGoOfLate()).toBe(0)
      await toBeReadIn(0.9, name)
      expect(await service.letGoOfLate()).toBe(1)
      expect(await service.letGoOfLate()).toBe(0)
      expect((await service.findDelivery(TENANT, name))!.delivery).toMatchObject({ phase: 'Waiting', method: 'Email', digestId: null })
      expect((await database.pool.query("select delivery_id as id from delivery_attempts where phase = 'Waiting' order by bulk, next_try_at limit 1")).rows).toEqual([{ id: name }])
      await service.work(TENANT)
      // It is in the digest all the same, which was written. Some go at once, and either may be there first.
      const subjects = (await mailbox()).map(({ subject }) => subject)
      expect(subjects.sort()).toEqual([expect.stringMatching(/^News from/), 'The annual meeting'])
      expect((await asked(name)).status).toMatchObject({ phase: 'Sent' })
      const { events, attempts } = (await service.findDelivery(TENANT, name))!
      expect(events.map(({ act }) => act)).toEqual(['received', 'held', 'by_itself', 'sent'])
      expect(attempts.map(({ phase }) => phase)).toEqual(['Sent', 'Cancelled'])
    })

    it('waits for one that has only just been written', async () => {
      const name = await written()
      await isHeldUp('10 minutes')
      await toBeReadIn(0.5, name)
      expect(await service.letGoOfLate()).toBe(0)
    })

    it('waits for one that is on its way out', async () => {
      const name = await written()
      await isHeldUp('3 hours')
      await toBeReadIn(0.5, name)
      await database.pool.query("update delivery_attempts set phase = 'Sending', next_try_at = now() + interval '1 minute' where delivery_id = (select id from delivery_deliveries where category = 'Digest')")
      expect(await service.letGoOfLate()).toBe(0)
    })

    it('goes by email five days before, where the digest is a letter that nobody has mailed', async () => {
      await service.savePaperDigests(TENANT, 'ana', true)
      await choose({ method: 'Mail' })
      await send(news)
      const name = (await send({ ...required, readBy: inDays(60) })).metadata.name
      await isHeldUp('1 day')
      await toBeReadIn(4, name)
      expect(await service.letGoOfLate()).toBe(0)
      await isHeldUpFor('3 days')
      expect(await service.letGoOfLate()).toBe(1)
      await service.work(TENANT)
      expect((await mailbox()).map(({ subject }) => subject)).toEqual(['The annual meeting'])
      // The letter is there to mail still, with the news.
      expect((await service.toDo(TENANT)).toMail).toHaveLength(1)
    })
    it('goes by itself where that digest never went at all, though somebody has it go another way', async () => {
      await service.savePaperDigests(TENANT, 'ana', true)
      await choose({ method: 'Mail' }, 'sam')
      const name = (await send({ ...required, recipient: { account: 'sam' }, readBy: inDays(60) })).metadata.name
      await isHeldUp('1 day')
      await service.work(TENANT)
      const [{ id, reason }] = await digests()
      expect(reason).toBe('NoAddress')
      await service.sendAgain(TENANT, id, 'ana', 'InPerson')
      await service.work(TENANT)
      await toBeReadIn(0.5, name)
      expect(await service.letGoOfLate()).toBe(1)
      await service.work(TENANT)
      expect((await mailbox()).map(({ to }) => to)).toEqual([expect.stringContaining('sam@example.org')])
    })

    it('waits where somebody had that digest go again after it came back: it is theirs to see to', async () => {
      const name = await written()
      await isHeldUp('10 minutes')
      const [{ id }] = await digests()
      await service.work(TENANT)
      const [attempt] = (await service.findDelivery(TENANT, id))!.attempts
      await service.cameOfAttempt(TENANT, attempt.id, 'bounced')
      await service.sendAgain(TENANT, id, 'ana', 'Mail')
      await service.work(TENANT)
      await isHeldUpFor('3 days')
      await toBeReadIn(0.5, name)
      expect(await service.letGoOfLate()).toBe(0)
      expect((await service.findDelivery(TENANT, name))!.delivery).toMatchObject({ phase: 'Held', digestId: id })
    })
    const isHeldUpFor = (ago: string) => database.pool.query("update delivery_deliveries set created_at = now() - $1::interval where category = 'Digest'", [ago])

    const isProvenFor = (interval: string, name: string) => database.pool.query('update delivery_deliveries set proof_expires_at = now() + $1::interval where id = $2', [interval, name])

    it('goes by itself a day before there is nothing left to look them up with', async () => {
      const name = await written()
      await isHeldUp('3 hours')
      await isProvenFor('26 hours', name)
      expect(await service.letGoOfLate()).toBe(0)
      await isProvenFor('23 hours', name)
      expect(await service.letGoOfLate()).toBe(1)
      await service.work(TENANT)
      expect((await asked(name)).status).toMatchObject({ phase: 'Sent' })
    })

    it('goes by itself while there is, where that is over before somebody has had time to mail a letter', async () => {
      await service.savePaperDigests(TENANT, 'ana', true)
      await choose({ method: 'Mail' })
      const name = (await send({ ...required, readBy: inDays(60) })).metadata.name
      await isHeldUp('1 hour')
      await isProvenFor('2 hours', name)
      expect(await service.letGoOfLate()).toBe(0)
      await isHeldUpFor('2 hours')
      await isProvenFor('1 hour', name)
      expect(await service.letGoOfLate()).toBe(1)
      await service.work(TENANT)
      expect((await asked(name)).status).toMatchObject({ phase: 'Sent', method: 'Email' })
    })

    it('goes when a schedule calls, and news does not', async () => {
      const name = await written()
      await isHeldUp('3 hours')
      await toBeReadIn(0.5, name)
      await database.pool.query("update delivery_attempts set next_try_at = now() + interval '1 day' where delivery_id = (select id from delivery_deliveries where category = 'Digest')")
      service.seeToTheRest(service.siteOf(TENANT))
      await whatWasLeft()
      expect((await mailbox()).map(({ subject }) => subject)).toEqual(['The annual meeting'])
    })
  })

  it('cannot be asked to have a way to stop it', async () => {
    expect((await post({ ...required, unsubscribe: 'https://members.garden.test/stop' })).status).toBe(422)
  })
})

describe('on paper', () => {
  beforeEach(() => service.savePaperDigests(TENANT, 'ana', true))

  it('a digest is a letter to print, with the whole of each thing in it', async () => {
    await choose({ method: 'Mail' })
    const { metadata } = await send(news)
    await theDayComes()
    expect(await mailbox()).toEqual([])
    const [{ id }] = (await service.toDo(TENANT)).toMail
    const { html } = (await service.findDelivery(TENANT, id))!.delivery
    expect(html).toContain('Bring gloves, and a friend.')
    expect(html).toContain('It comes once a month')
    expect(html).not.toContain('/stop/')
    await service.mailed(TENANT, id, 'ana', { on: '2027-01-19', tracking: null })
    expect((await service.findDelivery(TENANT, metadata.name))!.delivery).toMatchObject({ phase: 'Sent', digestId: id })
  })

  it('what every member is to have is a letter of its own, and can still be sent by email', async () => {
    await choose({ method: 'Mail' })
    const { metadata, status } = await send(required)
    // Which it is, is theirs to say.
    expect(status).toEqual({ phase: 'Waiting' })
    await whatWasLeft()
    expect((await service.toDo(TENANT)).toMail.map(({ id }) => id)).toEqual([metadata.name])
    await service.sendAgain(TENANT, metadata.name, 'ana', 'Email')
    await service.work(TENANT)
    expect((await mailbox()).map(({ subject }) => subject)).toEqual(['The annual meeting'])
  })

  it('comes once a month, whatever else they picked', async () => {
    const { metadata } = await send(news)
    await choose({ method: 'Mail', often: 'AsItComes', groups: [{ name: 'Garden Committee', often: 'Weekly' }] })
    expect(await service.choicesOf(TENANT, 'rosa')).toMatchObject({ often: 'Monthly', groups: [{ name: 'Garden Committee', often: 'Monthly' }] })
    const { heldUntil } = (await service.findDelivery(TENANT, metadata.name))!.delivery
    expect([heldUntil!.getUTCDay(), heldUntil!.getUTCDate() <= 7]).toEqual([1, true])
  })

  it('is an email again once nobody here prints them', async () => {
    await choose({ method: 'Mail' })
    await send(news)
    await service.savePaperDigests(TENANT, 'ana', false)
    await theDayComes()
    expect(await mailbox()).toHaveLength(1)
  })
})

describe('changing how often', () => {
  it('to each as it comes brings what is held, in one', async () => {
    await send(news)
    await send({ ...news, subject: 'New compost bins' })
    await choose({ often: 'AsItComes' })
    service.seeToTheRest(service.siteOf(TENANT))
    await whatWasLeft()
    const [email, ...more] = await mailbox()
    expect(more).toEqual([])
    expect(email.html).toContain('New compost bins')
  })

  it('moves what is held to the new day, and takes out whom they turned off', async () => {
    const [kept, dropped] = [await send(news), await send({ ...news, from: { name: 'Events Committee' } })]
    await choose({ often: 'Monthly', groups: [{ name: 'Events Committee', often: 'Never' }] })
    const [one, other] = await Promise.all([kept, dropped].map(async ({ metadata }) => (await service.findDelivery(TENANT, metadata.name))!))
    expect(one.delivery.heldUntil!.getUTCDate()).toBeLessThanOrEqual(7)
    expect(other.delivery).toMatchObject({ phase: 'Cancelled', reason: 'Unwanted', heldUntil: null })
    // Nothing that whoever looks after the mail reads tells the two apart.
    expect(other.events.map(({ act }) => act)).toEqual(one.events.map(({ act }) => act))
    expect([one, other].map(({ delivery }) => service.isUpToThem(delivery))).toEqual([true, true])
  })

  it('of one topic brings that by itself, or none of it, whoever writes it', async () => {
    await choose({ tags: [{ name: 'Seed swaps', often: 'AsItComes' }, { name: 'Dues', often: 'Never' }] })
    await send({ ...news, tags: ['Seed Swaps'], subject: 'Tomato seedlings are here' })
    await send({ ...news, tags: ['Compost'], subject: 'New compost bins' })
    await send({ ...news, tags: ['Dues'], from: { name: 'Treasurer' }, subject: 'Where dues go' })
    await whatWasLeft()
    expect((await mailbox()).map(({ subject }) => subject)).toEqual(['Tomato seedlings are here'])
    await theDayComes()
    const [, { html }] = await mailbox()
    expect(html).toContain('New compost bins')
    expect(html).not.toContain('Where dues go')
  })

  it('asks about those who wrote to them, and what about, and nobody and nothing else', async () => {
    await send({ ...news, tags: ['Seed swaps', 'Volunteering'] })
    await send({ ...news, tags: ['seed swaps'] })
    await send({ ...news, from: {} })
    await send({ ...required, tags: ['Meetings'] })
    await send({ ...news, recipient: { account: 'sam' }, from: { name: 'Events Committee' }, tags: ['Potlucks'] })
    const choices = { often: 'Weekly' as const, method: 'Email' as const, groups: [{ name: 'Library Committee', often: 'Never' as const }], tags: [{ name: 'Tools', often: 'Never' as const }] }
    expect(await service.heardBy(TENANT, 'rosa', choices)).toEqual({ writers: ['', 'Garden Committee', 'Library Committee'], topics: ['seed swaps', 'Tools', 'Volunteering'] })
    // Before there was any news there is nothing to choose.
    expect(await service.heardBy(TENANT, 'may', { ...choices, groups: [], tags: [] })).toEqual({ writers: [], topics: [] })
  })
})

describe('wanting no more, from the email itself', () => {
  const press = (url: string, body: BodyInit = new URLSearchParams({ 'List-Unsubscribe': 'One-Click' })) => service.unsubscribe.stop(new Request(url, { method: 'POST', headers: { host: TENANT }, body }), segment, url.split('/').at(-1)!)
  const latest = async () => (await database.pool.query("select a.id from delivery_attempts a join delivery_deliveries d on d.tenant = a.tenant and d.id = a.delivery_id where a.phase = 'Sent' order by a.updated_at desc limit 1")).rows[0].id as string

  it('stops all news from a digest, and nothing that every member is to have', async () => {
    await choose({ groups: [{ name: 'Garden Committee', often: 'Weekly' }, { name: 'Events Committee', often: 'Never' }] })
    await send(news)
    await theDayComes()
    const attempt = await latest()
    expect((await mailbox())[0].html).toContain(`https://11th.garden/preferences/stop/${attempt}`)
    const url = service.unsubscribe.stopUrl(service.siteOf(TENANT), { category: 'Digest' }, attempt)!
    // Opening it stops nothing, as a program may open every link there is.
    expect((await service.unsubscribe.askToStop(new Request(url, { headers: { host: TENANT } }), segment, attempt, () => '/there')).status).toBe(303)
    expect((await press(url, new URLSearchParams())).status).toBe(400)
    expect((await service.choicesOf(TENANT, 'rosa')).often).toBe('Weekly')
    expect([(await press(url)).status, (await press(url)).status]).toEqual([200, 200])
    expect(await service.choicesOf(TENANT, 'rosa')).toMatchObject({ often: 'Never', groups: [{ name: 'Events Committee', often: 'Never' }], changedBy: 'rosa' })
    await send(news)
    await send(required)
    expect((await mailbox()).map(({ subject }) => subject)).toEqual([expect.stringMatching(/^News from/), 'The annual meeting'])
  })

  it('stops one group’s from one that came by itself, which has the way there under what its app wrote', async () => {
    await choose({ often: 'AsItComes' })
    const { metadata } = await send({ ...news, html: '<html><body><p>Seeds &amp; more.</p></BODY></html>' })
    const attempt = await latest()
    const [email] = await mailbox()
    expect(email.html).toMatch(/^<html><body><p>Seeds &amp; more\.<\/p><div lang="en"[^]*<\/div><\/BODY><\/html>$/)
    for (const said of [email.html, email.text]) for (const url of ['https://11th.garden/preferences', `https://11th.garden/preferences/stop/${attempt}`]) expect(said).toContain(url)
    // It is in nothing that is kept, and is no app's to give.
    expect((await service.findDelivery(TENANT, metadata.name))!.delivery.html).not.toContain('/preferences')
    expect((await post({ ...news, unsubscribe: 'https://members.garden.test/stop' })).status).toBe(422)
    expect(await service.stopsWhat(TENANT, attempt)).toEqual({ account: 'rosa', what: 'group', name: 'Garden Committee', topics: [] })
    expect((await press(`https://11th.garden/api/unsubscribe/${attempt}`)).status).toBe(200)
    expect(await service.choicesOf(TENANT, 'rosa')).toMatchObject({ often: 'AsItComes', groups: [{ name: 'Garden Committee', often: 'Never' }] })
  })

  it('stops only what one is about, where that is what somebody picks', async () => {
    await choose({ often: 'AsItComes', tags: [{ name: 'dues', often: 'Weekly' }] })
    await send({ ...news, tags: ['Seed swaps', 'Dues'] })
    // What they said of the one before the other was sooner.
    await choose({ often: 'AsItComes', tags: [] })
    await send({ ...news, tags: ['Seed swaps', 'Dues'] })
    const attempt = await latest()
    expect(await service.stopsWhat(TENANT, attempt)).toMatchObject({ what: 'group', topics: ['Seed swaps', 'Dues'] })
    // Of that email alone: whoever has the link can write anything there.
    expect(await service.stopFrom(TENANT, attempt, 'Meetings')).toBeUndefined()
    await service.stopFrom(TENANT, attempt, 'Dues')
    expect(await service.choicesOf(TENANT, 'rosa')).toMatchObject({ often: 'AsItComes', groups: [], tags: [{ name: 'Dues', often: 'Never' }] })
    await send({ ...news, tags: ['Dues'], subject: 'Where dues go' })
    await send({ ...news, tags: ['Seed swaps'], subject: 'Tomato seedlings are here' })
    const subjects = (await mailbox()).map(({ subject }) => subject)
    expect(subjects).toContain('Tomato seedlings are here')
    expect(subjects).not.toContain('Where dues go')
  })

  it('is nothing for what nobody can turn off, or for one nobody has', async () => {
    await send(required)
    expect((await mailbox())[0].html).not.toContain('/preferences')
    for (const id of [await latest(), '9b2ddc1e-0000-4000-8000-000000000000', 'x']) expect((await press(`https://11th.garden/api/unsubscribe/${id}`)).status).toBe(404)
  })
})

describe('to many people at once', () => {
  const letter = { subject: 'Spring news, {{firstName}}', html: '<p>Dear {{firstName}}</p>', text: 'Dear {{firstName}}', category: 'CanWait', from: { name: 'Garden Committee' }, digest: { title: 'Spring news for {{firstName}}', summary: 'Seeds are here.', url: 'https://members.garden.test/news/{{token}}' } }
  const recipients = [
    { account: 'rosa', values: { firstName: 'Rosa', token: 'r1' } },
    { account: 'sam', values: { firstName: 'Sam', token: 's1' } },
  ]
  const many = async (spec: object) => service.takeMailing(await world.signed('POST', 'mailings', { spec }), segment)
  const status = async (name: string) => (await (await service.describeMailing(await world.signed('GET', `mailings/${name}`), segment, name)).json()).status

  it('goes to each as they like, with what is theirs, and says only how many are seen to', async () => {
    await choose({ often: 'AsItComes' }, 'sam')
    const name = (await (await many({ ...letter, recipients })).json()).metadata.name as string
    await whatWasLeft()
    expect((await mailbox()).map(({ subject }) => subject)).toEqual(['Spring news, Sam'])
    expect(await status(name)).toEqual({ total: 2, handled: 2 })
    expect((await service.findMailing(TENANT, name))!.counts).toMatchObject({ total: 2, sent: 1, upToThem: 1, canStop: 1, waiting: 0, cancelled: 0 })
    await theDayComes()
    const digest = (await mailbox())[1]
    expect(digest).toMatchObject({ to: 'rosa@example.org' })
    expect(digest.html).toContain('Spring news for Rosa')
    expect(digest.html).toContain('https://members.garden.test/news/r1')
    expect((await service.findMailing(TENANT, name))!.counts).toMatchObject({ sent: 1, upToThem: 1, canStop: 0 })
    expect(await status(name)).toEqual({ total: 2, handled: 2 })
  })

  it('says how many opened it, and how many were stopped, only of enough people that it is nobody in particular', async () => {
    const all = Array.from({ length: 10 }, (_, place) => ({ account: `m${place}`, values: { firstName: `M ${place}`, token: `t${place}` } }))
    for (const { account } of all) world.accounts.set(account, { name: account, email: `${account}@example.org` })
    await choose({ often: 'AsItComes' }, 'm0')
    const names: string[] = []
    for (const some of [all, all.slice(0, 9)]) {
      names.push((await (await many({ ...letter, recipients: some, trackOpens: true })).json()).metadata.name)
      await whatWasLeft()
      const [, attempt] = /\/api\/opened\/([0-9a-f-]+)/.exec((await mailbox()).at(-1)!.html)!
      service.giveDot(new Request('https://11th.garden/', { headers: { host: TENANT } }), segment, attempt)
      await whatWasLeft()
      await service.stop(TENANT, names.at(-1)!, 'ana')
    }
    expect(await status(names[0])).toEqual({ total: 10, handled: 1, cancelled: 9, opened: 1 })
    expect(await status(names[1])).toEqual({ total: 9, handled: 9 })
    // An app that puts in nine who do not exist has asked about one.
    const invented = [all[0], ...Array.from({ length: 9 }, (_, place) => ({ account: `nobody-${place}`, values: { firstName: 'N', token: 'n' } }))]
    const made = (await (await many({ ...letter, recipients: invented, trackOpens: true })).json()).metadata.name
    await whatWasLeft()
    expect(await status(made)).toEqual({ total: 10, handled: 10 })
    // Nor who, of any number.
    const { items } = await (await service.describeMailingDeliveries(await world.signed('GET', `mailings/${names[0]}/deliveries`), segment, names[0])).json()
    expect(new Set(items.map((one: { status: object }) => JSON.stringify(one.status)))).toEqual(new Set([JSON.stringify({ phase: 'Handled', method: 'Email', mailing: names[0] })]))
  })

  it('has what is theirs in the digest version its app wrote, as the words it is', async () => {
    const digest = { html: '<p>Dear {{firstName}}, <a href="{{link}}">seeds are here</a>.</p>', url: 'https://members.garden.test/news' }
    const of = (firstName: string, link: string) => ({ account: 'rosa', values: { firstName, link, token: 'r1' } })
    expect((await many({ ...letter, digest, recipients: [of('<b>Rosa</b>', 'https://members.garden.test/news/r1?a=1&b=2')] })).status).toBe(201)
    await whatWasLeft()
    await theDayComes()
    expect((await mailbox())[0].html).toContain('Dear &lt;b&gt;Rosa&lt;/b&gt;, ')
    expect((await mailbox())[0].html).toContain('href="https://members.garden.test/news/r1?a=1&amp;b=2"')
    for (const link of ['javascript:alert(1)', 'https://members.garden.test/a b', '']) {
      const response = await many({ ...letter, digest, recipients: [of('Rosa', link)] })
      expect([response.status, (await response.json()).message]).toEqual([422, expect.stringContaining('a link in spec.digest.html is not a whole https:// address')])
    }
  })

  it('can be taken back while it is held, from those who want it and those who do not alike', async () => {
    await choose({ often: 'Never' }, 'sam')
    const name = (await (await many({ ...letter, recipients })).json()).metadata.name as string
    await whatWasLeft()
    expect(await service.stop(TENANT, name, 'ana')).toBe(2)
    expect((await service.findMailing(TENANT, name))!.counts).toMatchObject({ upToThem: 0, cancelled: 2 })
    expect(await status(name)).toEqual({ total: 2, handled: 2 })
    await theDayComes()
    expect(await mailbox()).toEqual([])
  })

  it.each([
    ['something the digest lacks', { recipients: [{ account: 'rosa', values: { firstName: 'Rosa' } }] }],
    ['a value that makes no link', { recipients: [{ account: 'rosa', values: { firstName: 'Rosa', token: '1> <2' } }] }],
    ['a way in', { recipients, secretValues: ['token'] }],
  ])('is refused with %s', async (_, more) => expect((await many({ ...letter, ...more })).status).toBe(422))
})

describe('what whoever looks after the mail sees', () => {
  it('is a digest that did not arrive, and not each thing in it', async () => {
    const { metadata } = await send(news)
    await theDayComes()
    const [{ id }] = await digests()
    const [attempt] = (await service.findDelivery(TENANT, id))!.attempts
    await service.cameOfAttempt(TENANT, attempt.id, 'bounced')
    expect((await service.toDo(TENANT)).failed.map((each) => each.id)).toEqual([id])
    // That it came back says that they have one: it is not for its app to know.
    expect((await asked(metadata.name)).status).toEqual({ phase: 'Handled', method: 'Email' })
    expect((await service.findDelivery(TENANT, metadata.name))!.delivery).toMatchObject({ phase: 'Failed', reason: 'Bounced' })
    await service.sendAgain(TENANT, id, 'ana', 'Email')
    expect((await service.findDelivery(TENANT, metadata.name))!.delivery).toMatchObject({ phase: 'Held', digestId: id })
    await service.work(TENANT)
    expect((await asked(metadata.name)).status).toEqual({ phase: 'Handled', method: 'Email' })
  })

  it('can be taken back, one by one, until it is in a digest', async () => {
    const { metadata } = await send(news)
    await service.cancel(TENANT, metadata.name, 'ana')
    await theDayComes()
    expect(await mailbox()).toEqual([])
    const next = await send(news)
    await theDayComes()
    await expect(service.cancel(TENANT, next.metadata.name, 'ana')).rejects.toThrow()
  })

  it('is everybody by name, whom anything was sent to or who was here', async () => {
    await send(news)
    await send({ ...news, recipient: { account: 'sam' } })
    await database.pool.query("insert into delivery_people (tenant, sub, name, member, roles) values ($1, 'max', 'Max 100% Kim', true, '[]'), ($1, 'rosa', 'Rosa O.', true, '[]')", [TENANT])
    const names = async (search?: string) => (await service.listedPeople(TENANT, { search, limit: 10, offset: 0 })).map(({ name }) => name)
    expect(await names()).toEqual(['Max 100% Kim', 'Rosa O.', 'Sam Lee'])
    expect(await names('0%')).toEqual(['Max 100% Kim'])
    expect(await names('ros')).toEqual(['Rosa O.'])
    expect(await service.countPeople(TENANT)).toBe(3)
    expect(await service.somebodyAt(TENANT, 'nobody')).toBeUndefined()
  })
})

describe('whoever has what is due done', () => {
  const calls = (host: string, at: string) => service.doWhatIsDue(new Request(`https://${host}/api/webhooks/due`, { method: 'POST', headers: { host } }), at)

  it.each([
    ['at the deployment’s own address, with another site in the path', 'garden.vercel.app', 'path~pleasant-village.garden'],
    ['at that address, with this one', 'garden.vercel.app', `path~${TENANT}`],
    ['at somebody else’s site', 'pleasant-village.garden', 'host~pleasant-village.garden'],
    ['at none', 'garden.vercel.app', '-'],
    ['as if on the computer it is worked on', 'localhost:3000', `path~${TENANT}`],
  ])('%s, says nothing of where a site is', async (_, host, at) => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('VERCEL_ENV', 'production')
    vi.stubEnv('VERCEL_PROJECT_PRODUCTION_URL', 'garden.vercel.app')
    try {
      await send(news)
      await itIsDue()
      calls(host, at)
      await whatWasLeft()
      const [{ html }] = await mailbox()
      expect(html).toContain('https://11th.garden/preferences"')
      expect(html).not.toContain('vercel.app')
      expect(html).not.toContain('localhost')
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

it('is tried once for somebody whose cannot be written, however often the others are looked for', async () => {
  await send(news)
  await send({ ...news, recipient: { account: 'sam' } })
  await itIsDue()
  await database.pool.query(`
    create function no_digest() returns trigger language plpgsql as $$ begin raise exception 'not this one'; end $$;
    create trigger no_digest before insert on delivery_deliveries for each row when (new.category = 'Digest' and new.account = 'sam') execute function no_digest()`)
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    // Rosa's is written, and then it looks for more.
    expect(await service.gather(TENANT)).toBe(1)
    expect(logged).toHaveBeenCalledTimes(1)
  } finally {
    logged.mockRestore()
    await database.pool.query('drop trigger no_digest on delivery_deliveries; drop function no_digest()')
  }
  // The next to come by has it.
  expect(await service.gather(TENANT)).toBe(1)
})

/** Only on a server: see `useDatabase`. In memory the database has this process's clock, whatever that says. */
describe.runIf(isServer)('what somebody has go each time there is news, from now on', () => {
  it.each([
    ['ahead of', 60_000],
    ['behind', -60_000],
  ])('is due at once, where a server’s clock is %s the database’s', async (_, by) => {
    await send(news)
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + by })
    try {
      await choose({ often: 'AsItComes' })
      expect(await service.gather(TENANT)).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })
})

/** Only on a server, too. */
describe.runIf(isServer)('what is due for somebody while something else has hold of them', () => {
  /** As the queue has while it looks at another email of theirs, or whoever saves how often they like to hear. */
  const whileHeld = async (act: (letGo: () => Promise<unknown>) => Promise<void>) => {
    const other = new pg.Client({ connectionString: database.url })
    await other.connect()
    try {
      await other.query('begin')
      await other.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [`delivery ${TENANT} rosa`])
      await act(() => other.query('commit'))
    } finally {
      await other.end()
    }
  }

  it('is written as soon as they are let go of, and not left until somebody comes by again', async () => {
    await send(news)
    await itIsDue()
    await whileHeld(async (letGo) => {
      const gathered = service.gather(TENANT)
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(await digests()).toEqual([])
      await letGo()
      expect(await gathered).toBe(1)
    })
    expect(await digests()).toHaveLength(1)
  })

  it('does not keep anybody else’s waiting, nor hold up what comes after it for long', async () => {
    await send(news)
    await send({ ...news, recipient: { account: 'sam' } })
    await itIsDue()
    await whileHeld(async () => {
      const gathered = service.gather(TENANT)
      await vi.waitFor(async () => expect(await digests()).toMatchObject([{ account: 'sam' }]), 1_000)
      expect(await gathered).toBe(1)
    })
    expect(await service.gather(TENANT)).toBe(1)
  }, 10_000)
})

it('is no preview’s to send after going back, which knows nothing of previews', async () => {
  await send(news)
  await database.pool.query("update delivery_deliveries set preview = true, idempotency_key = 'one'")
  const migrations = declaredMigrations(ROOT)!
  await rollback(database.pool, migrations.directory, migrations, { to: '0004_campaigns' })
  try {
    expect((await database.pool.query('select d.phase, a.phase as attempt, idempotency_key as key from delivery_deliveries d join delivery_attempts a on a.delivery_id = d.id')).rows).toEqual([{ phase: 'Cancelled', attempt: 'Cancelled', key: null }])
  } finally {
    await migrate(database.pool, migrations.directory, migrations)
  }
})

// Last: it takes the tables' columns away.
it('is not lost by going back: what is held stops that', async () => {
  await send(news)
  const migrations = declaredMigrations(ROOT)!
  const back = () => rollback(database.pool, migrations.directory, migrations, { to: '0002_compressed_html' })
  await expect(back()).rejects.toThrow(/going back would lose it/)
  await database.pool.query("update delivery_attempts set phase = 'Cancelled', reason = 'Unwanted'")
  await database.pool.query("update delivery_deliveries set phase = 'Cancelled', reason = 'Unwanted'")
  await back()
  expect((await database.pool.query('select phase, reason from delivery_deliveries')).rows).toEqual([{ phase: 'Cancelled', reason: null }])
})
