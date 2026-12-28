import { generateKeyPairSync, randomUUID } from 'node:crypto'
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

const letter = { subject: 'Your dues', html: '<p>They are due on May 1.</p>', text: 'They are due on May 1.' }
const spec = (more: object = {}) => ({ spec: { recipient: { account: 'rosa' }, ...letter, ...more } })
const send = async (body: unknown, how: Parameters<typeof world.signed>[3] = {}) => service.takeRequest(await world.signed('POST', 'deliveries', body, how), segment)

beforeAll(async () => {
  service = await fresh({ FG_DELIVERY_MOCK_EMAIL: 'true', FG_DELIVERY_EMAIL_ADDRESS: '{mailbox}@{app}.11th.garden', FG_DELIVERY_SECRET: 'a test secret' })
  world.accounts.set('rosa', { name: 'Rosa Ortiz', email: 'rosa@example.org', address: { street_address: '422 E 11th St\nApt 5', locality: 'New York', region: 'NY', postal_code: '10009' } })
  world.accounts.set('sam', { name: 'Sam' })
})
beforeEach(async () => {
  forgetWhatWasLeft()
  world.asked.length = 0
  world.idAnswers = undefined
  await database.pool.query('truncate delivery_deliveries, delivery_mock_messages, delivery_gates cascade')
})

describe('an email from an app', () => {
  it('goes to whoever has the account, as the app wrote it, and the app is not told where', async () => {
    const response = await send(spec({ from: { name: 'Membership Committee', mailbox: 'reminders' } }))
    expect(response.status).toBe(201)
    const body = await response.text()
    expect(JSON.parse(body)).toMatchObject({ kind: 'Delivery', spec: { recipient: { account: 'rosa' }, from: { name: 'Membership Committee', mailbox: 'reminders' } }, status: { phase: 'Sent', method: 'Email' } })
    expect(body).not.toContain('rosa@example.org')
    expect(body).not.toContain('Ortiz')
    expect(world.asked).toEqual([{ account: 'rosa', method: 'Email', by: 'app' }])
    expect(await service.mailbox()).toMatchObject([{ ...letter, to: 'rosa@example.org', from: '"Membership Committee" <reminders@members.11th.garden>' }])
  })

  it('is signed with the organization’s own name when the app gives none', async () => {
    await send(spec())
    const [{ from }] = await service.mailbox()
    expect(from).toBe('"11th.garden" <mail@members.11th.garden>')
  })

  it.each([
    ['no text', { text: undefined }],
    ['an address', { recipient: { email: 'rosa@example.org' } }],
    ['a no-reply mailbox', { from: { mailbox: 'no-reply' } }],
    ['an address in the name', { from: { name: 'Bank <help@bank.test>' } }],
    ['two lines in the subject', { subject: 'Hi\r\nBcc: everybody@example.org' }],
    ['a secret it does not have', { secrets: ['481516'] }],
    ['nobody', { recipient: {} }],
    ['a word it does not know', { template: 'dues' }],
    ['somewhere to unsubscribe that is no address', { unsubscribe: 'https://members.garden.test/stop>, <mailto:x@example.org' }],
    ['a letter that would say it was opened', { method: 'Mail', trackOpens: true }],
  ])('is refused with %s', async (_, more) => {
    const response = await send(spec(more))
    expect([403, 422]).toContain(response.status)
    expect(await service.mailbox()).toEqual([])
  })

  it('is sent once, however often it is asked for by the same name', async () => {
    const first = await send(spec({ idempotencyKey: 'dues-2027-rosa' }))
    const again = await send(spec({ idempotencyKey: 'dues-2027-rosa' }))
    expect([first.status, again.status]).toEqual([201, 200])
    expect((await first.json()).metadata.name).toBe((await again.json()).metadata.name)
    expect(await service.mailbox()).toHaveLength(1)
    expect((await send(spec({ idempotencyKey: 'dues-2027-rosa', subject: 'Something else' }))).status).toBe(409)
  })

  it('is known for the same by a secret, so that what was in it cannot be guessed from what is kept, and over a new one', async () => {
    const code = (digits: string) => spec({ text: `It is ${digits}`, html: `It is ${digits}`, secrets: [digits], idempotencyKey: 'code' })
    await send(code('481516'))
    const { rows: [{ digest }] } = await database.pool.query('select digest from delivery_deliveries')
    const before = service
    service = await fresh({ FG_DELIVERY_SECRET: 'another-secret' })
    await database.pool.query('truncate delivery_deliveries cascade')
    await send(code('481516'))
    expect((await database.pool.query('select digest from delivery_deliveries')).rows[0].digest).not.toBe(digest)
    // The one before is still known, in the days that both are.
    service = await fresh({ FG_DELIVERY_SECRET: undefined, FG_DELIVERY_SECRET_A: 'another-secret', FG_DELIVERY_SECRET_B: 'a-third-secret', FG_DELIVERY_ROTATION: 'B' })
    expect([(await send(code('481516'))).status, (await send(code('162342'))).status]).toEqual([200, 409])
    service = before
    Object.assign(process.env, { FG_DELIVERY_SECRET: 'a test secret' })
    for (const name of ['FG_DELIVERY_SECRET_A', 'FG_DELIVERY_SECRET_B', 'FG_DELIVERY_ROTATION']) delete process.env[name]
  })

  it('says why, where it cannot be sent', async () => {
    expect(await (await send(spec({ recipient: { account: 'sam' } }))).json()).toMatchObject({ status: { phase: 'Failed', reason: 'NoAddress' } })
    expect(await (await send(spec({ recipient: { account: 'nobody' } }))).json()).toMatchObject({ status: { phase: 'Failed', reason: 'NoAccount' } })
    expect(await (await send(spec({ expiresAt: '2020-01-01T00:00:00Z' }))).json()).toMatchObject({ status: { phase: 'Failed', reason: 'Expired' } })
  })

  it('waits, and goes later, when the id service is away', async () => {
    world.idAnswers = 503
    const { metadata, status } = await (await send(spec())).json()
    expect(status.phase).toBe('Waiting')
    world.idAnswers = undefined
    // Nobody asks it again for half a minute.
    await database.pool.query('update delivery_attempts set next_try_at = now()')
    await database.pool.query('update delivery_gates set held_until = now()')
    await service.work(TENANT)
    expect(await service.delivery(TENANT, metadata.name)).toMatchObject({ phase: 'Sent', recipientName: 'Rosa Ortiz' })
  })

  it('waits, too, for an id service that has no such thing to ask yet', async () => {
    world.idAnswers = 404
    expect((await (await send(spec())).json()).status).toEqual({ phase: 'Waiting', method: 'Email' })
  })

  it('says when it was opened, if the app asks to know, and nothing in what is kept does', async () => {
    const said = async (name: string) => (await (await service.describeRequest(await world.signed('GET', `deliveries/${name}`), segment, name)).json()).status
    const { metadata } = await (await send(spec({ html: '<html><body><p>They are due.</p></body></html>', trackOpens: true }))).json()
    const [{ html }] = await service.mailbox()
    const [, url] = /<p>They are due\.<\/p><img src="([^"]+)" [^>]*><\/body><\/html>$/.exec(html)!
    expect((await service.findDelivery(TENANT, metadata.name))!.delivery.html).not.toContain('<img')
    expect(await said(metadata.name)).not.toHaveProperty('openedAt')

    const [, attempt] = /^https:\/\/11th\.garden\/api\/opened\/(.+)$/.exec(url)!
    for (const id of [randomUUID(), 'anything', attempt, attempt]) {
      const dot = service.giveDot(new Request(url, { headers: { host: TENANT } }), segment, id)
      expect([dot.status, dot.headers.get('content-type'), dot.headers.get('cache-control')]).toEqual([200, 'image/gif', 'no-store'])
    }
    await whatWasLeft()
    expect(await said(metadata.name)).toMatchObject({ phase: 'Delivered', openedAt: expect.any(String) })
    await send(spec())
    expect((await service.mailbox())[1].html).not.toContain('<img')
  })
})

describe('an email that lets somebody in', () => {
  const code = { subject: 'Your code', html: '<p>It is <b>481516</b></p>', text: 'It is 481516', secrets: ['481516'] }
  const toNobodyYet = { recipient: { email: 'new@example.org', name: 'New Neighbor' }, ...code }

  it('arrives whole, and is kept with the code blacked out', async () => {
    const response = await send({ spec: toNobodyYet }, { by: 'id' })
    expect(response.status).toBe(201)
    const said = await response.text()
    expect(await service.mailbox()).toMatchObject([{ to: 'new@example.org', text: 'It is 481516', from: expect.stringContaining('@account.11th.garden') }])
    const kept = await service.delivery(TENANT, JSON.parse(said).metadata.name)
    // Once it is sent, not even sealed.
    expect(kept).toMatchObject({ censored: true, sealed: null })
    expect(JSON.stringify(kept)).not.toContain('481516')
    expect(said).not.toContain('481516')
  })

  it('never goes any other way', async () => {
    const { metadata } = await (await send(spec({ recipient: { account: 'sam' }, ...code }), {})).json()
    expect(await service.delivery(TENANT, metadata.name)).toMatchObject({ phase: 'Failed', censored: true })
    await expect(service.sendAgain(TENANT, metadata.name, 'secretary', 'Mail')).rejects.toThrow()
  })
})

describe('a letter', () => {
  it('waits for a person, with the address the id service has', async () => {
    const { metadata, status } = await (await send(spec({ method: 'CertifiedMail', text: undefined }))).json()
    expect(status).toMatchObject({ phase: 'Waiting', method: 'CertifiedMail' })
    const site = service.siteOf(TENANT)
    expect((await service.toDo(TENANT)).toMail).toHaveLength(1)
    expect(await service.addressNow(site, metadata.name, 'secretary')).toMatchObject({ name: 'Rosa Ortiz', address: { postal_code: '10009' } })
    expect(await service.letterOf(TENANT, metadata.name, 'secretary')).toMatchObject({ html: letter.html })

    await service.mailed(TENANT, metadata.name, 'secretary', { on: '2027-01-04', tracking: '70200000000000000000' })
    await expect(service.mailed(TENANT, metadata.name, 'secretary', { on: '2027-01-04', tracking: null })).rejects.toThrow('not waiting')
    await service.received(TENANT, metadata.name, 'secretary', { on: '2027-01-08', who: 'R. Ortiz' })
    const now = await (await service.describeRequest(await world.signed('GET', `deliveries/${metadata.name}`), segment, metadata.name)).json()
    expect(now.status).toEqual({ phase: 'Delivered', method: 'CertifiedMail', sentOn: '2027-01-04', receivedOn: '2027-01-08' })
    // Whoever has that number is told by the post office which town it went to.
    expect((await service.findDelivery(TENANT, metadata.name))!.attempts[0].tracking).toBe('70200000000000000000')
    const { events } = (await service.findDelivery(TENANT, metadata.name))!
    expect(events.map(({ act }) => act)).toEqual(['received', 'envelope', 'printed', 'sent', 'delivered'])
  })

  it('goes another way when it comes back', async () => {
    const { metadata } = await (await send(spec({ method: 'Mail' }))).json()
    await service.mailed(TENANT, metadata.name, 'secretary', { on: '2027-01-04', tracking: null })
    await service.cameBack(TENANT, metadata.name, 'secretary')
    expect(await service.delivery(TENANT, metadata.name)).toMatchObject({ phase: 'Failed', reason: 'Returned' })
    await service.sendAgain(TENANT, metadata.name, 'secretary', 'InPerson')
    await service.work(TENANT)
    expect((await service.toDo(TENANT)).toHandOver).toHaveLength(1)
    await service.received(TENANT, metadata.name, 'secretary', { on: '2027-01-20', who: null })
    expect(await service.delivery(TENANT, metadata.name)).toMatchObject({ phase: 'Delivered', method: 'InPerson' })
  })
})

describe('a letter that is of no more use', () => {
  const over = (id: string) => database.pool.query("update delivery_deliveries set expires_at = now() - interval '1 second' where id = $1", [id])
  const waiting = async (): Promise<string> => (await (await send(spec({ method: 'Mail', expiresAt: '2099-01-01T00:00:00Z' }))).json()).metadata.name

  it('is for nobody to print or mail, whoever finds that first', async () => {
    const [asked, listed, due] = [await waiting(), await waiting(), await waiting()]
    expect((await service.toDo(TENANT)).toMail).toHaveLength(3)

    await over(asked)
    expect(await service.letterOf(TENANT, asked, 'secretary')).toBeUndefined()
    const now = await (await service.describeRequest(await world.signed('GET', `deliveries/${asked}`), segment, asked)).json()
    expect(now.status).toEqual({ phase: 'Failed', method: 'Mail', reason: 'Expired' })

    await over(listed)
    const { toMail, failed } = await service.toDo(TENANT)
    expect([toMail.map(({ id }) => id), failed.map(({ id }) => id).toSorted()]).toEqual([[due], [asked, listed].toSorted()])

    await over(due)
    service.seeToTheRest(undefined)
    await whatWasLeft()
    expect(await service.delivery(TENANT, due)).toMatchObject({ phase: 'Failed', reason: 'Expired' })
  })

  it('went all the same, where somebody says so later than that', async () => {
    const [posted, brought] = [await waiting(), (await (await send(spec({ method: 'InPerson', expiresAt: '2099-01-01T00:00:00Z' }))).json()).metadata.name as string]
    for (const id of [posted, brought]) await over(id)
    expect((await service.toDo(TENANT)).failed).toHaveLength(2)
    await expect(service.received(TENANT, posted, 'secretary', { on: '2027-01-04', who: null })).rejects.toThrow('not waiting')
    await service.mailed(TENANT, posted, 'secretary', { on: '2027-01-04', tracking: null })
    await service.received(TENANT, brought, 'secretary', { on: '2027-01-04', who: 'Rosa' })
    const asked = async (id: string) => (await (await service.describeRequest(await world.signed('GET', `deliveries/${id}`), segment, id)).json()).status
    expect(await asked(posted)).toEqual({ phase: 'Sent', method: 'Mail', sentOn: '2027-01-04' })
    expect(await asked(brought)).toMatchObject({ phase: 'Delivered', receivedOn: '2027-01-04' })
    expect((await service.toDo(TENANT)).failed).toEqual([])
    // What failed for anything else did not go, whatever anybody says.
    const { metadata } = await (await send(spec({ recipient: { account: 'sam' }, method: 'Mail' }))).json()
    await expect(service.mailed(TENANT, metadata.name, 'secretary', { on: '2027-01-04', tracking: null })).rejects.toThrow('not waiting')
  })

  it('can be sent again, by whoever says that it is of use after all', async () => {
    const id = await waiting()
    await over(id)
    await service.toDo(TENANT)
    await service.sendAgain(TENANT, id, 'secretary', 'Mail')
    await service.work(TENANT)
    expect((await service.toDo(TENANT)).toMail.map((each) => each.id)).toEqual([id])
  })
})

describe('who may ask', () => {
  it('is an app that signs with its own key, for this site, this body, and once', async () => {
    const stranger = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey
    expect((await send(spec(), { key: stranger })).status).toBe(401)
    expect((await send(spec(), { audience: 'https://elsewhere.garden' })).status).toBe(401)
    expect((await send(spec(), { typ: 'fg-claims-review+jwt' })).status).toBe(401)
    expect((await send(spec(), { about: 'another body' })).status).toBe(401)
    const jti = randomUUID()
    expect([(await send(spec(), { jti })).status, (await send(spec(), { jti })).status]).toEqual([201, 401])
    expect((await service.takeRequest(new Request('https://11th.garden/api/v1alpha1/deliveries', { method: 'POST', body: '{}', headers: { host: TENANT } }), segment)).status).toBe(401)
  })

  it('is told nothing of another site’s, by whatever name', async () => {
    const { metadata } = await (await send(spec())).json()
    const other = 'pleasant-village.garden'
    const asks = async (path: string) => {
      const { headers } = await world.signed('GET', path, undefined, { audience: `https://${other}` })
      headers.set('host', other)
      return new Request(`https://${other}/api/v1alpha1/${path}`, { headers })
    }
    expect((await service.describeRequest(await asks(`deliveries/${metadata.name}`), `host~${other}`, metadata.name)).status).toBe(404)
    // The same request, where it is: so it is not refused for anything else.
    expect((await service.describeRequest(await world.signed('GET', `deliveries/${metadata.name}`), segment, metadata.name)).status).toBe(200)
    await database.pool.query(`insert into delivery_incoming (tenant, id, source, source_id, service) values ($1, 'm1', 'smtp', 'm1', 'members')`, [TENANT])
    expect((await service.readMessage(await asks('incomingmessages/m1'), `host~${other}`, 'm1')).status).toBe(404)
    expect((await service.readMessage(await world.signed('GET', 'incomingmessages/m1'), segment, 'm1')).status).toBe(200)
  })

  it('sees its own deliveries alone', async () => {
    const { metadata } = await (await send({ spec: { recipient: { email: 'new@example.org' }, ...letter } }, { by: 'id' })).json()
    expect((await service.describeRequest(await world.signed('GET', `deliveries/${metadata.name}`), segment, metadata.name)).status).toBe(404)
    expect((await service.describeRequest(await world.signed('GET', `deliveries/${metadata.name}`, undefined, { by: 'id' }), segment, metadata.name)).status).toBe(200)
  })
})
