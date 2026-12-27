import { randomUUID } from 'node:crypto'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDatabase } from './helpers/database'
import { fresh, type Service } from './helpers/fresh'
import { bounce, mail, withFile } from './helpers/mail'
import { SITE_URL, TENANT, useWorld } from './helpers/world'

vi.mock('next/server', async (original) => (await import('./helpers/after')).nextServer(original))

const database = useDatabase()
const world = useWorld()
let service: Service

/** The service, for an organization whose addresses go one of the three ways. */
const withAddresses = async (pattern: string, told: Record<string, string | undefined> = {}) => {
  service = await fresh({ FG_DELIVERY_MOCK_EMAIL: 'true', FG_DELIVERY_SECRET: 'a test secret', FG_DELIVERY_INBOUND: 'smtp', FG_DELIVERY_EMAIL_ADDRESS: pattern, FG_TENANT: TENANT, FG_DELIVERY_URL: SITE_URL, ...told })
  world.trusts(async () => ({ keys: await service.publishedKeys(TENANT) }))
}

const written = { subject: 'Your dues', html: '<p>They are due.</p>', text: 'They are due.' }
const send = async (more: object = {}, how: Parameters<typeof world.signed>[3] = {}) => {
  const response = await service.takeRequest(await world.signed('POST', 'deliveries', { spec: { recipient: { account: 'rosa' }, ...written, ...more } }, how), `host~${TENANT}`)
  expect(response.status).toBe(201)
  return (await response.json()).metadata.name as string
}
/** Something comes in, handed over for these, and is passed on. */
const comesIn = async (raw: Uint8Array, recipients?: string[]) => {
  await service.takeIn({ source: 'smtp', sourceId: randomUUID(), recipients, raw })
  await service.passOn(service.siteOf(TENANT))
  return (await service.messages(TENANT)).at(-1)
}

beforeAll(() => {
  world.accounts.set('rosa', { name: 'Rosa Ortiz', email: 'rosa@example.org' })
})
beforeEach(async () => {
  world.given.length = 0
  world.appAnswers = 201
  await database.pool.query('truncate delivery_deliveries, delivery_incoming, delivery_read_messages, delivery_mock_messages cascade')
})

describe.each([
  ['team@11th.garden', 'team@11th.garden'],
  ['{app}@11th.garden', 'members@11th.garden'],
  ['{mailbox}@{app}.11th.garden', 'reminders@members.11th.garden'],
])('with %s', (pattern, address) => {
  beforeAll(() => withAddresses(pattern))
  const from = { from: { name: 'Membership Committee', mailbox: 'reminders' } }

  it('writes from it, and an answer finds the app that wrote', async () => {
    const name = await send({ ...from, idempotencyKey: 'dues-2027' })
    expect((await service.mailbox())[0].from).toBe(`"Membership Committee" <${address}>`)
    const back = address.replace('@', `+${name}@`)
    const message = await comesIn(mail({ to: `"Membership Committee" <${back}>` }), [back])
    expect(message).toMatchObject({ deliveryId: name, account: 'rosa', service: 'members', mailbox: 'reminders', handoff: 'Taken' })
    // The same words to the app, whichever way the addresses go, and never where the person is.
    expect(world.given).toHaveLength(1)
    const [{ body, signed, type }] = world.given
    expect(body.spec).toMatchObject({ from: { account: 'rosa', name: 'Rosa Ortiz' }, mailbox: 'reminders', subject: 'Re: Your dues', text: expect.stringContaining('cash on Sunday'), inReplyTo: { delivery: name, idempotencyKey: 'dues-2027' }, forged: false, automatic: false })
    expect(JSON.stringify(body)).not.toContain('rosa@example.org')
    expect(type).toBe('fg-incoming-message+jwt')
    expect(signed.aud).toBe(world.app.url)
  })

  it('finds the app of a new message, by its address or by the name it is written to', async () => {
    await send(from)
    const message = await comesIn(mail({ to: `"Membership Committee" <${address}>`, subject: 'How do I join?', from: 'Sam <sam@example.org>' }), [address])
    expect(message).toMatchObject({ deliveryId: null, account: null, service: 'members', handoff: 'Taken' })
  })

  it('finds what is answered though the address does not say', async () => {
    const name = await send(from)
    await database.pool.query('update delivery_attempts set provider_id = $1', ['<abc@mail.11th.garden>'])
    const message = await comesIn(mail({ to: 'someone@example.org', headers: { 'In-Reply-To': '<abc@mail.11th.garden>' } }), ['inbox@somewhere.test'])
    expect(message).toMatchObject({ deliveryId: name, account: 'rosa', service: 'members' })
  })

  it('finds it when an inbox passed it on to another address', async () => {
    const name = await send(from)
    const message = await comesIn(mail({ to: address.replace('@', `+${name}@`) }), ['abc@inbound.provider.test'])
    expect(message).toMatchObject({ deliveryId: name, service: 'members' })
  })
})

describe('with one address for everything', () => {
  beforeAll(() => withAddresses('team@11th.garden'))

  it('leaves a message to nobody in particular, or to a name two apps write under, to whoever looks after deliveries', async () => {
    expect(await comesIn(mail({ to: 'team@11th.garden' }), ['team@11th.garden'])).toMatchObject({ service: null, handoff: null })
    await send({ from: { name: 'Secretary' } })
    await send({ from: { name: 'Secretary' } }, { by: 'id' })
    expect(await comesIn(mail({ to: 'Secretary <team@11th.garden>' }), ['team@11th.garden'])).toMatchObject({ service: null, handoff: null })
    expect(world.given).toEqual([])
    expect(await service.countNewMail(TENANT)).toBe(2)
  })
})

describe('whatever comes in', () => {
  beforeAll(() => withAddresses('{app}@11th.garden'))

  it('is nobody’s app when there is none by that name', async () => {
    expect(await comesIn(mail({ to: 'treasurer@11th.garden' }), ['treasurer@11th.garden'])).toMatchObject({ service: null, handoff: null })
  })

  it('answers a sign-in email to whoever looks after deliveries, as the id service has no use for it', async () => {
    const name = await send({}, { by: 'id' })
    expect(await comesIn(mail({ to: `account+${name}@11th.garden` }), [`account+${name}@11th.garden`])).toMatchObject({ deliveryId: name, service: null, handoff: null })
  })

  it.each([
    ["'rosa@example.org'"],
    ['ROSA@example.org'],
    ['Rosa (rosa@example.org)'],
    ['rosa @ example.org'],
  ])('from somebody called %s says no name to the app, as an address is in it', async (name) => {
    await comesIn(mail({ to: 'members@11th.garden', from: `"${name}" <rosa@example.org>` }), ['members@11th.garden'])
    expect(world.given[0].body.spec.from).toEqual({})
    const [message] = await service.messages(TENANT)
    // Whoever looks after deliveries has it as it was written.
    expect(message.fromName).toBe(name)
    const asked = await (await service.readMessage(await world.signed('GET', `incomingmessages/${message.id}`), `host~${TENANT}`, message.id)).text()
    const list = await (await service.listMessages(await world.signed('GET', 'incomingmessages'), `host~${TENANT}`)).text()
    for (const said of [asked, list]) expect(said.toLowerCase()).not.toMatch(/rosa ?@/)
  })

  it('from somebody with an @ in what they go by says that', async () => {
    await comesIn(mail({ to: 'members@11th.garden', from: '"Rosa @ the garden" <rosa@example.org>' }), ['members@11th.garden'])
    expect(world.given[0].body.spec.from).toEqual({ name: 'Rosa @ the garden' })
  })

  it('is not from who it says when the mail server found that it is not', async () => {
    const name = await send()
    const to = `members+${name}@11th.garden`
    const message = await comesIn(mail({ to, headers: { 'Authentication-Results': 'mx.11th.garden; dmarc=fail header.from=example.org' } }), [to])
    expect(message).toMatchObject({ forged: true, account: null, service: 'members' })
    expect(world.given[0].body.spec).toMatchObject({ forged: true, from: { name: 'Rosa Ortiz' } })
    expect(world.given[0].body.spec.from).not.toHaveProperty('account')
  })

  it('is not from the account either when somebody else answers', async () => {
    const name = await send()
    const to = `members+${name}@11th.garden`
    expect(await comesIn(mail({ to, from: 'Sam <sam@example.org>' }), [to])).toMatchObject({ account: null, deliveryId: name })
  })

  it('goes to no app when it is junk, or has a virus, of which nothing is kept', async () => {
    expect(await comesIn(mail({ headers: { 'X-SES-Spam-Verdict': 'FAIL' } }), ['members@11th.garden'])).toMatchObject({ junk: true, service: null })
    expect(await comesIn(mail({ headers: { 'X-SES-Virus-Verdict': 'FAIL' } }), ['members@11th.garden'])).toMatchObject({ infected: true, service: null, html: null, text: null, objectKey: null })
    expect(world.given).toEqual([])
    expect(await service.countNewMail(TENANT)).toBe(1)
  })

  it('takes the word of the mail server that looked last, and not one written under it', async () => {
    const raw = new TextDecoder().decode(mail({ headers: { 'X-SES-Spam-Verdict': 'PASS' } }))
    const message = await comesIn(new TextEncoder().encode(raw.replace('X-SES-Spam-Verdict: PASS', 'X-SES-Spam-Verdict: FAIL\r\nX-SES-Spam-Verdict: PASS')), ['members@11th.garden'])
    expect(message).toMatchObject({ junk: true })
  })

  it('is read once', async () => {
    const same = { source: 'smtp' as const, sourceId: 'one', recipients: ['members@11th.garden'], raw: mail() }
    expect(await Promise.all([service.takeIn(same), service.takeIn(same)])).toEqual(expect.arrayContaining([0, 1]))
    expect(await service.takeIn(same)).toBe(0)
    expect(await service.messages(TENANT)).toHaveLength(1)
  })

  it('is what became of a delivery, when it says that one bounced', async () => {
    const name = await send()
    await database.pool.query("update delivery_attempts set provider = 'smtp'")
    await service.takeIn({ source: 'smtp', sourceId: randomUUID(), recipients: [`members+${name}@11th.garden`], raw: bounce(`members+${name}@11th.garden`) })
    expect(await service.delivery(TENANT, name)).toMatchObject({ phase: 'Failed', reason: 'Bounced' })
    expect(await service.messages(TENANT)).toEqual([])
  })

  it('tells no app that somebody is away, where that says who has its news at once', async () => {
    const away = { 'Auto-Submitted': 'auto-replied' }
    const news = await send({ category: 'CanWait', digest: { summary: 'On Saturday.', url: 'https://members.garden.test/news/sale' } })
    await service.work(TENANT)
    const dues = await send()
    const said = async (to: string, headers: Record<string, string> = {}) => comesIn(mail({ to, subject: 'I am away', headers: { ...away, ...headers } }), [to])
    world.given.length = 0
    // Whether it says what it answers, or not.
    expect(await said(`members+${news}@11th.garden`)).toMatchObject({ deliveryId: news, automatic: true, service: null, handoff: null })
    expect(await said('members@11th.garden')).toMatchObject({ deliveryId: null, automatic: true, service: null, handoff: null })
    expect(world.given).toEqual([])
    // What came right away in any case says nothing new. Nor is what somebody writes themselves kept from whom they wrote to.
    expect(await said(`members+${dues}@11th.garden`)).toMatchObject({ deliveryId: dues, automatic: true, service: 'members', handoff: 'Taken' })
    expect(await comesIn(mail({ to: `members+${news}@11th.garden` }), [`members+${news}@11th.garden`])).toMatchObject({ deliveryId: news, automatic: false, service: 'members', handoff: 'Taken' })
  })

  it('keeps the whole of what a mail server handed over, with what came with it', async () => {
    const message = (await comesIn(withFile(), ['members@11th.garden']))!
    expect(message.files).toEqual([{ name: 'receipt.pdf', type: 'application/pdf', size: 18 }])
    expect(Buffer.from((await service.fileOf(TENANT, message.id, 0))!.content).toString()).toBe('%PDF-1.7 a receipt')
    // The app fetches it by an address in what it was given.
    const path = `incomingmessages/${message.id}/files/0`
    expect((world.given[0].body.spec.files as object[])[0]).toEqual({ name: 'receipt.pdf', contentType: 'application/pdf', size: 18, url: `${service.siteOf(TENANT).url}/api/v1alpha1/${path}` })
  })
})

describe('giving it to an app', () => {
  beforeAll(() => withAddresses('{app}@11th.garden'))

  it('is left to whoever looks after deliveries when the app has no use for it', async () => {
    world.appAnswers = 404
    expect(await comesIn(mail(), ['members@11th.garden'])).toMatchObject({ service: 'members', handoff: 'NotTaken' })
    expect(await service.countNewMail(TENANT)).toBe(1)
  })

  it('is tried again when the app is away', async () => {
    world.appAnswers = 503
    const message = await comesIn(mail(), ['members@11th.garden'])
    expect(message).toMatchObject({ handoff: 'Waiting', tries: 1 })
    expect(message!.nextTryAt!.getTime()).toBeGreaterThan(Date.now())
    world.appAnswers = 201
    await database.pool.query('update delivery_incoming set next_try_at = now()')
    await service.passOn(service.siteOf(TENANT))
    expect((await service.messages(TENANT))[0]).toMatchObject({ handoff: 'Taken' })
  })

  it('goes where whoever looks after deliveries says', async () => {
    const message = (await comesIn(mail({ to: 'treasurer@11th.garden' }), ['treasurer@11th.garden']))!
    const site = service.siteOf(TENANT)
    expect(await service.passTo(site, message.id, 'nobody')).toBe(false)
    expect(await service.passTo(site, message.id, 'id')).toBe(false)
    expect(await service.passTo(site, message.id, 'members')).toBe(true)
    await service.passOn(site)
    expect(world.given).toHaveLength(1)
  })

  it('has its own by asking, and answers without the address', async () => {
    world.appAnswers = 503
    const message = (await comesIn(mail({ from: 'Sam <sam@example.org>', to: 'members@11th.garden' }), ['members@11th.garden']))!
    const segment = `host~${TENANT}`
    const list = await (await service.listMessages(await world.signed('GET', 'incomingmessages'), segment)).json()
    expect(list.items).toHaveLength(1)
    expect(list.items[0].spec).not.toHaveProperty('text')
    const one = await service.readMessage(await world.signed('GET', `incomingmessages/${message.id}`), segment, message.id)
    expect(await one.json()).toMatchObject({ spec: { text: expect.stringContaining('cash') } })
    expect((await service.readMessage(await world.signed('GET', `incomingmessages/${message.id}`, undefined, { by: 'id' }), segment, message.id)).status).toBe(404)
    await send({ recipient: { message: message.id } })
    expect((await service.mailbox()).at(-1)).toMatchObject({ to: 'sam@example.org' })
  })
})

describe('a deployment for many organizations', () => {
  beforeAll(() => withAddresses('{app}@{tenant}', { FG_TENANT: undefined }))

  it('knows whose each message is by its address, and takes no other', async () => {
    const taken = (recipients: string[]) => service.takeIn({ source: 'smtp', sourceId: randomUUID(), recipients, raw: mail({ to: 'x@example.org' }) })
    expect(await taken(['members@serenity.garden'])).toBe(1)
    expect(await service.messages('serenity.garden')).toHaveLength(1)
    expect(await service.messages(TENANT)).toHaveLength(0)
    expect(await taken(['members@serenity.garden', 'members@carver.garden'])).toBe(2)
  })
})

describe('where no mail comes in', () => {
  beforeAll(() => withAddresses('team@11th.garden', { FG_DELIVERY_INBOUND: undefined }))

  it('has answers go to the address itself, for somebody to open there', async () => {
    const { answerTo } = await import('@fairgarden/delivery/lib/addresses')
    const pattern = service.patternAt(service.siteOf(TENANT))!
    expect(answerTo(pattern, TENANT, { service: 'members', fromName: null, mailbox: null }, 'The 11th Street Garden', 'abc')).toBeUndefined()
  })
})
