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

const letter = {
  subject: 'Spring news, {{firstName}}',
  html: '<p>Dear {{firstName}},</p><a href="https://members.garden.test/r/{{token}}">Read it</a>',
  text: 'Dear {{ firstName }}, read it: https://members.garden.test/r/{{token}}',
  unsubscribe: 'https://members.garden.test/stop/{{token}}',
}
const rosa = { account: 'rosa', values: { firstName: 'Rosa', token: 'r-481516' } }
const sam = { account: 'sam', values: { firstName: '<b>Sam</b> & Co', token: 's-234257' } }
const spec = (more: object = {}) => ({ spec: { recipients: [rosa, sam], from: { name: 'Membership Committee', mailbox: 'news' }, ...letter, ...more } })
const send = async (body: unknown) => service.takeMailing(await world.signed('POST', 'mailings', body), segment)
const made = async (more?: object) => (await (await send(spec(more))).json()).metadata.name as string
const asked = async (name: string) => (await service.describeMailing(await world.signed('GET', `mailings/${name}`), segment, name)).json()

beforeAll(async () => {
  service = await fresh({ FG_DELIVERY_MOCK_EMAIL: 'true', FG_DELIVERY_EMAIL_ADDRESS: '{app}@11th.garden', FG_DELIVERY_SECRET: 'a test secret' })
  world.accounts.set('rosa', { name: 'Rosa Ortiz', email: 'rosa@example.org' })
  world.accounts.set('sam', { name: 'Sam Lee', email: 'sam@example.org', address: { street_address: '422 E 11th St' } })
  world.accounts.set('may', { name: 'May Ito', address: { street_address: '1 Main St' } })
})
beforeEach(async () => {
  forgetWhatWasLeft()
  await database.pool.query('truncate delivery_mailings, delivery_deliveries, delivery_mock_messages, delivery_gates cascade')
})

describe('a mailing', () => {
  it('goes to each person, with what is theirs in it, and the app is told no address', async () => {
    const response = await send(spec())
    expect(response.status).toBe(201)
    const { metadata, status } = await response.json()
    // The app is not kept waiting.
    expect(status).toEqual({ total: 2, waiting: 2, sent: 0, delivered: 0, failed: 0, cancelled: 0, letters: { toMail: 0, mailed: 0 } })
    await whatWasLeft()
    const mailbox = (await service.mailbox()).toSorted((a, b) => a.to.localeCompare(b.to))
    expect(mailbox).toMatchObject([
      { to: 'rosa@example.org', from: '"Membership Committee" <members@11th.garden>', subject: 'Spring news, Rosa', html: '<p>Dear Rosa,</p><a href="https://members.garden.test/r/r-481516">Read it</a>', text: 'Dear Rosa, read it: https://members.garden.test/r/r-481516' },
      // Words, wherever they are put.
      { to: 'sam@example.org', subject: 'Spring news, <b>Sam</b> & Co', html: expect.stringContaining('Dear &#60;b&#62;Sam&#60;/b&#62; &#38; Co,'), text: expect.stringContaining('Dear <b>Sam</b> & Co,') },
    ])
    expect((await asked(metadata.name)).status).toMatchObject({ waiting: 0, sent: 2 })
    const list = await (await service.describeMailingDeliveries(await world.signed('GET', `mailings/${metadata.name}/deliveries`), segment, metadata.name)).json()
    expect(list).toMatchObject({ kind: 'DeliveryList', metadata: {}, items: [{ status: { phase: 'Sent', mailing: metadata.name } }, { status: { phase: 'Sent' } }] })
    expect(list.items.map((one: { spec: { recipient: object } }) => one.spec.recipient)).toEqual(expect.arrayContaining([{ account: 'rosa' }, { account: 'sam' }]))
    expect(JSON.stringify(list)).not.toContain('example.org')
  })

  it.each([
    ['nobody', { recipients: [] }],
    ['somebody twice', { recipients: [rosa, rosa] }],
    ['an address', { recipients: [{ email: 'rosa@example.org' }] }],
    ['a value somebody lacks', { recipients: [rosa, { account: 'sam', values: { firstName: 'Sam' } }] }],
    ['no text', { text: undefined }],
    ['a value that makes two lines of the subject', { recipients: [{ account: 'rosa', values: { firstName: 'Rosa\r\nBcc: all@example.org', token: 'r-481516' } }] }],
    ['a value that makes no address of where to unsubscribe', { recipients: [{ account: 'rosa', values: { firstName: 'Rosa', token: '1> <2' } }] }],
    ['a secret that is nowhere in it', { secretValues: ['code'] }],
    ['a secret inside a value that is not one', { secretValues: ['token'], recipients: [{ account: 'rosa', values: { firstName: 'Rosa r-481516', token: 'r-481516' } }] }],
  ])('is refused with %s, and goes to nobody', async (_, more) => {
    const response = await send(spec(more))
    expect(response.status).toBe(422)
    // It may be in somebody's log.
    expect(await response.text()).not.toContain('481516')
    expect(await service.countMailings(TENANT)).toBe(0)
  })

  it('is taken once, however often it is asked for by the same name', async () => {
    const [first, again] = [await send(spec({ idempotencyKey: 'news-7' })), await send(spec({ idempotencyKey: 'news-7' }))]
    expect([first.status, again.status]).toEqual([201, 200])
    expect((await again.json()).metadata.name).toBe((await first.json()).metadata.name)
    expect((await send(spec({ idempotencyKey: 'news-7', recipients: [rosa] }))).status).toBe(409)
    await whatWasLeft()
    expect(await service.mailbox()).toHaveLength(2)
  })

  it('is kept with what is secret in it blacked out, and arrives whole', async () => {
    const name = await made({ secretValues: ['token'], recipients: [rosa] })
    const { rows: [before] } = await database.pool.query('select * from delivery_deliveries')
    expect(before.sealed).toBeTruthy()
    expect(JSON.stringify(before)).not.toContain('481516')
    await whatWasLeft()
    expect((await service.mailbox())[0].html).toContain('/r/r-481516')
    const { delivery } = (await service.findDelivery(TENANT, before.id))!
    expect(delivery).toMatchObject({ mailingId: name, sealed: null, html: '<p>Dear Rosa,</p><a href="https://members.garden.test/r/••••••">Read it</a>', unsubscribe: 'https://members.garden.test/stop/••••••' })
  })

  it('says how many opened it', async () => {
    const name = await made({ trackOpens: true })
    await whatWasLeft()
    expect((await asked(name)).status).toMatchObject({ sent: 2, opened: 0 })
    const [{ html }] = await service.mailbox()
    const [url, attempt] = /https:\/\/11th\.garden\/api\/opened\/([0-9a-f-]+)/.exec(html)!
    service.giveDot(new Request(url, { headers: { host: TENANT } }), segment, attempt)
    await whatWasLeft()
    expect((await asked(name)).status).toMatchObject({ sent: 1, delivered: 1, opened: 1 })
  })

  it('is another app’s to ask about no more than a delivery is', async () => {
    const name = await made()
    for (const path of [`mailings/${name}`, `mailings/${name}/deliveries`]) {
      const request = await world.signed('GET', path, undefined, { by: 'id' })
      const answer = path.endsWith('deliveries') ? service.describeMailingDeliveries(request, segment, name) : service.describeMailing(request, segment, name)
      expect((await answer).status).toBe(404)
    }
  })

  it('has as many as it may, and lists them a page at a time', async () => {
    const recipients = Array.from({ length: 1_203 }, (_, place) => ({ account: `member-${place}`, values: { firstName: `Member ${place}`, token: `token-${place}` } }))
    const name = await made({ recipients })
    const seen = new Set<string>()
    let after: string | undefined
    do {
      const page = await (await service.describeMailingDeliveries(await world.signed('GET', `mailings/${name}/deliveries${after ? `?continue=${after}` : ''}`), segment, name)).json()
      page.items.forEach(({ metadata }: { metadata: { name: string } }) => seen.add(metadata.name))
      after = page.metadata.continue
    } while (after)
    expect(seen.size).toBe(1_203)
    expect(await service.stop(TENANT, name, 'secretary')).toBe(1_203)
    await service.work(TENANT)
    expect(await service.mailbox()).toHaveLength(0)
    expect((await asked(name)).status).toMatchObject({ total: 1_203, waiting: 0, cancelled: 1_203 })
  })
})

it('is not lost by going back: one that is still going out stops that', async () => {
  const { useDatabase: _, ROOT } = await import('./helpers/database')
  const { declaredMigrations } = await import('@fairgarden/distribution/migrations')
  const { readFile } = await import('node:fs/promises')
  await made()
  const [stops] = (await readFile(`${declaredMigrations(ROOT)!.directory}/0001_mailings.down.sql`, 'utf8')).split('--> statement-breakpoint')
  await expect(database.pool.query(stops)).rejects.toThrow(/going back would lose the rest of it/)
  await whatWasLeft()
  await expect(database.pool.query(stops)).resolves.toBeDefined()
})

describe('how far it is', () => {
  const required = { category: 'Required', unsubscribe: undefined }

  it('says when the last email went, and the day the last letter was mailed, and not of whom', async () => {
    const values = { firstName: 'May', token: 'm-108108' }
    const name = await made({ ...required, recipients: [rosa, { account: 'may', values }] })
    expect((await asked(name)).status).toMatchObject({ waiting: 2 })
    await whatWasLeft()
    // The one who has no email has a letter, by itself.
    const first = (await asked(name)).status
    expect(first).toMatchObject({ waiting: 1, sent: 1, failed: 0, letters: { toMail: 1, mailed: 0 } })
    expect(Math.abs(Date.parse(first.lastSentAt) - Date.now())).toBeLessThan(10_000)
    // Asked for again later, it is still when it went.
    await database.pool.query("update delivery_events set done_at = done_at - interval '5 hours' where act = 'sent'")
    const { lastSentAt } = (await asked(name)).status
    expect(Date.parse(first.lastSentAt) - Date.parse(lastSentAt)).toBe(5 * 60 * 60_000)

    await service.work(TENANT)
    const [{ id }] = (await service.toDo(TENANT)).toMail
    await service.mailed(TENANT, id, 'secretary', { on: '2027-01-04', tracking: null })
    const { status } = await asked(name)
    expect(status).toMatchObject({ waiting: 0, sent: 2, lastSentAt, letters: { toMail: 0, mailed: 1, lastMailedOn: '2027-01-04' } })
    expect(JSON.stringify(status)).not.toMatch(/may|rosa/i)
  })

  it('is a letter to whoever an email comes back from, and stays one that was mailed where that comes back too', async () => {
    const name = await made({ ...required, recipients: [{ account: 'sam', values: { firstName: 'Sam', token: 's-108108' } }] })
    await whatWasLeft()
    expect((await asked(name)).status).toMatchObject({ waiting: 0, sent: 1 })
    const [{ id }] = (await database.pool.query('select id from delivery_deliveries')).rows
    const { attempts: [email] } = (await service.findDelivery(TENANT, id))!
    for (let again = 0; again < 2; again += 1) await service.cameOfAttempt(TENANT, email.id, 'bounced')
    await service.work(TENANT)
    const { delivery, attempts, events } = (await service.findDelivery(TENANT, id))!
    expect(delivery).toMatchObject({ phase: 'Waiting', method: 'Mail', reason: null })
    expect(attempts.map(({ method, phase, reason }) => [method, phase, reason])).toEqual([['Mail', 'Waiting', null], ['Email', 'Failed', 'Bounced']])
    expect(events.slice(-2).map(({ act, by }) => [act, by])).toEqual([['failed', null], ['another_way', null]])
    expect((await service.toDo(TENANT)).toMail.map((one) => one.id)).toEqual([id])
    expect((await asked(name)).status).toMatchObject({ waiting: 1, sent: 0, failed: 0, letters: { toMail: 1, mailed: 0 } })
    await service.mailed(TENANT, id, 'secretary', { on: '2027-01-05', tracking: null })
    await service.cameBack(TENANT, id, 'secretary')
    // Whoever looks after deliveries sees to it from here: it goes round no more by itself.
    await service.work(TENANT)
    expect((await service.findDelivery(TENANT, id))!.attempts).toHaveLength(2)
    expect((await asked(name)).status).toMatchObject({ waiting: 0, failed: 1, letters: { toMail: 0, mailed: 1, lastMailedOn: '2027-01-05' } })
  })

  it.each([
    ['what is for one person at once', {}],
    ['what has something secret in it', { ...required, secretValues: ['token'] }],
  ])('is no letter by itself of %s', async (_, more) => {
    const name = await made({ ...more, recipients: [{ account: 'may', values: { firstName: 'May', token: 'm-108108' } }] })
    await whatWasLeft()
    expect((await asked(name)).status).toMatchObject({ waiting: 0, failed: 1, letters: { toMail: 0 } })
  })

  it('says none of that of news', async () => {
    const name = await made({ category: 'CanWait', unsubscribe: undefined, digest: { summary: 'Seeds are here.', url: 'https://members.garden.test/news' } })
    await whatWasLeft()
    expect(Object.keys((await asked(name)).status).toSorted()).toEqual(['handled', 'total'])
  })
})

describe('whom it did not reach', () => {
  const values = { firstName: 'May', token: 'm-108108' }

  it('is for whoever looks after deliveries, once for all of them, and can go by mail', async () => {
    const name = await made({ recipients: [rosa, { account: 'may', values }, { account: 'nobody', values }] })
    await whatWasLeft()
    const { failed: alone } = await service.toDo(TENANT)
    expect(alone).toEqual([])
    expect(await service.listed(TENANT, { limit: 10, offset: 0 })).toEqual([])
    expect(await service.mailingsToDo(TENANT)).toMatchObject([{ id: name, subject: 'Spring news, [firstName]', total: 3, sent: 1, failed: 2 }])
    expect((await service.findMailing(TENANT, name))!.failed.map(({ reason }) => reason).toSorted()).toEqual(['NoAccount', 'NoAddress'])

    expect(await service.sendRest(TENANT, name, 'secretary', 'Mail')).toBe(2)
    await service.work(TENANT)
    const { toMail } = await service.toDo(TENANT)
    expect(toMail).toMatchObject([{ recipientName: 'May Ito', subject: 'Spring news, May' }])
    expect(await service.letterOf(TENANT, toMail[0].id, 'secretary')).toMatchObject({ html: expect.stringContaining('Dear May,') })

    expect(await service.setRestAside(TENANT, name, 'secretary')).toBe(1)
    expect(await service.mailingsToDo(TENANT)).toEqual([])
    expect((await asked(name)).status).toEqual({ total: 3, waiting: 1, sent: 1, delivered: 0, failed: 0, cancelled: 1, lastSentAt: expect.any(String), letters: { toMail: 1, mailed: 0 } })
  })

  it('is not sent it again once there is nothing left to look them up with, and still says why it did not arrive', async () => {
    const name = await made({ recipients: [{ account: 'may', values }] })
    await whatWasLeft()
    expect(await service.findMailing(TENANT, name)).toMatchObject({ canGoAgain: true })
    await database.pool.query("update delivery_deliveries set proof_expires_at = now() - interval '1 minute'")
    expect(await service.findMailing(TENANT, name)).toMatchObject({ canGoAgain: false })
    expect(await service.sendRest(TENANT, name, 'secretary', 'Email')).toBe(0)
    expect((await service.findMailing(TENANT, name))!.failed).toMatchObject([{ reason: 'NoAddress' }])
  })

  it('is not sent it another way with something secret in it', async () => {
    const name = await made({ recipients: [{ account: 'may', values }], secretValues: ['token'] })
    await whatWasLeft()
    expect(await service.sendRest(TENANT, name, 'secretary', 'Mail')).toBe(0)
  })
})
