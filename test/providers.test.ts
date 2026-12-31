import { createHmac, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import nodemailer from 'nodemailer'
import PostalMime from 'postal-mime'
import { SMTPServer } from 'smtp-server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDatabase } from './helpers/database'
import { fresh, type Service } from './helpers/fresh'
import { mail } from './helpers/mail'
import { SITE_URL, TENANT, useWorld } from './helpers/world'

vi.mock('next/server', async (original) => (await import('./helpers/after')).nextServer(original))

const database = useDatabase()
const world = useWorld()
let service: Service

const NONE = { FG_DELIVERY_MOCK_EMAIL: undefined, FG_DELIVERY_SMTP_URL: undefined, FG_DELIVERY_SES_REGION: undefined, FG_DELIVERY_SES_INBOUND_BUCKET: undefined, FG_DELIVERY_INBOUND: undefined, RESEND_API_KEY: undefined }
const through = async (told: Record<string, string | undefined>) => {
  service = await fresh({ ...NONE, FG_TENANT: TENANT, FG_DELIVERY_URL: SITE_URL, FG_DELIVERY_SECRET: 'a test secret', FG_DELIVERY_EMAIL_ADDRESS: '{app}@11th.garden', ...told })
  world.trusts(async () => ({ keys: await service.publishedKeys(TENANT) }))
}
const send = async (more: object = {}) =>
  (await (await service.takeRequest(await world.signed('POST', 'deliveries', { spec: { recipient: { account: 'rosa' }, from: { name: 'Comité de Membresía' }, subject: 'Your dues', html: '<p>They are due.</p>', text: 'They are due.', ...more } }), `host~${TENANT}`)).json()) as {
    metadata: { name: string }
    status: { phase: string; reason?: string }
  }

const servers: { close(): unknown }[] = []
const serve = async (answer: (request: http.IncomingMessage, body: Buffer, response: http.ServerResponse) => unknown) => {
  const server = http.createServer(async (request, response) => {
    const pieces: Buffer[] = []
    for await (const piece of request) pieces.push(piece as Buffer)
    answer(request, Buffer.concat(pieces), response)
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}
afterAll(() => servers.forEach((server) => server.close()))

beforeAll(() => {
  world.accounts.set('rosa', { name: 'Rosa Ortiz', email: 'rosa@example.org' })
})
beforeEach(async () => {
  world.given.length = 0
  await database.pool.query('truncate delivery_deliveries, delivery_incoming, delivery_read_messages, delivery_gates cascade')
})
afterEach(() => vi.unstubAllGlobals())

describe('a mail server', () => {
  const got: { raw: Buffer; from: string; to: string[] }[] = []
  let refuses: number | undefined
  let says = 'No'
  let refusesSender: { responseCode: number; words: string } | undefined
  let port: number

  beforeAll(async () => {
    const server = new SMTPServer({
      authOptional: true,
      disabledCommands: ['STARTTLS', 'AUTH'],
      onMailFrom: (_, __, callback) => callback(refusesSender ? Object.assign(new Error(refusesSender.words), refusesSender) : null),
      onRcptTo: (_, __, callback) => callback(refuses ? Object.assign(new Error(says), { responseCode: refuses }) : null),
      onData: (stream, { envelope }, callback) => {
        const pieces: Buffer[] = []
        stream.on('data', (piece: Buffer) => pieces.push(piece))
        stream.on('end', () => {
          got.push({ raw: Buffer.concat(pieces), from: envelope.mailFrom ? envelope.mailFrom.address : '', to: envelope.rcptTo.map(({ address }) => address) })
          callback()
        })
      },
    })
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    port = (server.server.address() as AddressInfo).port
    await through({ FG_DELIVERY_SMTP_URL: `smtp://127.0.0.1:${port}`, FG_DELIVERY_INBOUND: 'smtp' })
  })
  beforeEach(() => {
    got.length = 0
    refuses = undefined
    says = 'No'
    refusesSender = undefined
  })

  it('is given the email whole, from the organization, with where a bounce and an answer go', async () => {
    const { metadata, status } = await send({ files: [{ name: 'Rules.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF-1.7').toString('base64') }] })
    expect(status.phase).toBe('Sent')
    const [{ raw, from, to }] = got
    const back = `members+${metadata.name}@11th.garden`
    expect({ from, to }).toEqual({ from: back, to: ['rosa@example.org'] })
    const email = await PostalMime.parse(raw)
    expect(email.from).toMatchObject({ name: 'Comité de Membresía', address: 'members@11th.garden' })
    expect(email.replyTo).toMatchObject([{ name: 'Comité de Membresía', address: back }])
    expect([email.html?.trim(), email.text?.trim()]).toEqual(['<p>They are due.</p>', 'They are due.'])
    expect(email.attachments).toMatchObject([{ filename: 'Rules.pdf', mimeType: 'application/pdf' }])
  })

  it('refuses for good, or for now', async () => {
    refuses = 550
    expect((await send()).status).toMatchObject({ phase: 'Failed', reason: 'Refused' })
    refuses = 451
    expect((await send()).status).toMatchObject({ phase: 'Waiting' })
    // That is about one address, and keeps nobody else's.
    expect((await database.pool.query('select name from delivery_gates where held_for is not null')).rows).toEqual([])
  })

  it.each([
    ['Bounced', ['5.1.1 User unknown', '5.2.2 The mailbox is full', 'No such user here', 'Requested action not taken: mailbox unavailable', 'Recipient address rejected: they moved']],
    ['Refused', ['5.7.1 Blocked by our policy', '5.4.5 Daily user sending limit exceeded', '5.1.8 Sender address rejected: Domain not found', 'This account exceeded the max emails per hour', 'Sender verify failed', 'Client host blocked']],
  ])('is %s where it says so of the inbox, or of who writes', async (reason, all) => {
    refuses = 550
    for (const words of all) {
      says = words
      expect((await send()).status, words).toMatchObject({ phase: 'Failed', reason })
    }
  })

  it.each([
    [550, 'You may not send for this domain', 'Domain'],
    [454, 'Throttling failure: Daily message quota exceeded.', 'Quota'],
    [535, 'Authentication credentials invalid', 'Account'],
    [451, 'Error generated while operating, try again', 'Away'],
  ])('answering %i to whoever sends it says nothing of the email', async (responseCode, words, why) => {
    refusesSender = { responseCode, words }
    expect((await send()).status).toEqual({ phase: 'Waiting', method: 'Email' })
    expect((await database.pool.query('select held_for from delivery_gates where held_for is not null')).rows).toEqual([{ held_for: why }])
  })

  it('has it say where to unsubscribe', async () => {
    await send({ unsubscribe: 'https://members.garden.test/stop/1' })
    expect((await PostalMime.parse(got[0].raw)).headers).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'list-unsubscribe', value: '<https://members.garden.test/stop/1>' }), expect.objectContaining({ key: 'list-unsubscribe-post', value: 'List-Unsubscribe=One-Click' })]))
  })

  it('hands over what comes in, and the answer finds its way to the app', async () => {
    const { metadata } = await send()
    const { listen } = await import('@fairgarden/delivery/lib/smtp')
    const told = vi.fn()
    const listening = await listen({ host: '127.0.0.1', port: 0 }, told)
    const relay = nodemailer.createTransport({ host: '127.0.0.1', port: listening.port, secure: false })
    // As a mail program answers: to the address that said to, with the name.
    const { replyTo } = await PostalMime.parse(got[0].raw)
    const [{ name, address = '' }] = replyTo!
    await relay.sendMail({ from: 'Rosa <rosa@example.org>', to: { name, address }, subject: 'Re: Your dues', text: 'Paid!' })
    relay.close()
    await listening.close()
    expect(told).toHaveBeenCalledOnce()
    await service.passOn(service.siteOf(TENANT))
    expect(world.given[0].body.spec).toMatchObject({ from: { account: 'rosa' }, text: expect.stringContaining('Paid!'), inReplyTo: { delivery: metadata.name } })
  })
})

describe('Amazon SES', () => {
  const objects = new Map<string, Uint8Array>()
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const TOPIC = 'arn:aws:sns:us-east-1:123456789012:mail'
  const CERTIFICATE = 'https://sns.us-east-1.amazonaws.com/SimpleNotificationService-9c6465fa7f48f5cacd23014631ec1136.pem'
  let answers: () => Response
  const asked: { url: string; body: Record<string, never>; authorization: string }[] = []

  /** What SNS sends, signed as it signs. */
  const sns = async (said: object, { key = privateKey, topic = TOPIC, certificate = CERTIFICATE } = {}) => {
    const message = { Type: 'Notification', MessageId: randomUUID(), TopicArn: topic, Message: JSON.stringify(said), Timestamp: new Date().toISOString() }
    const words = ['Message', 'MessageId', 'Timestamp', 'TopicArn', 'Type'].map((name) => `${name}\n${message[name as keyof typeof message]}\n`).join('')
    const body = JSON.stringify({ ...message, SignatureVersion: '2', Signature: sign('RSA-SHA256', Buffer.from(words), key).toString('base64'), SigningCertURL: certificate })
    const { fromSes } = await import('@fairgarden/delivery/lib/provider-events')
    return (await fromSes(new Request(`${SITE_URL}/api/webhooks/ses`, { method: 'POST', body }), async () => publicKey.export({ type: 'spki', format: 'pem' }).toString())).status
  }
  const arrived = (key: string, bucket = 'mail-in') => ({ notificationType: 'Received', receipt: { recipients: ['members@11th.garden'], action: { type: 'S3', bucketName: bucket, objectKey: key } } })

  beforeAll(async () => {
    const endpoint = await serve((request, _, response) => {
      const { pathname, searchParams } = new URL(request.url!, 'http://s3')
      const key = decodeURIComponent(pathname.replace(/^\/mail-in\/?/, ''))
      if (!request.headers.authorization) return response.writeHead(403).end()
      if (key === '' || searchParams.has('list-type')) {
        const contents = [...objects].map(([name, { length }]) => `<Contents><Key>${name}</Key><LastModified>${new Date().toISOString()}</LastModified><ETag>"x"</ETag><Size>${length}</Size></Contents>`).join('')
        return response.writeHead(200, { 'content-type': 'application/xml' }).end(`<?xml version="1.0"?><ListBucketResult><Name>mail-in</Name><KeyCount>${objects.size}</KeyCount><IsTruncated>false</IsTruncated>${contents}</ListBucketResult>`)
      }
      const found = objects.get(key)
      return found ? response.writeHead(200, { 'content-type': 'application/octet-stream' }).end(found) : response.writeHead(404).end()
    })
    await through({ FG_DELIVERY_SES_REGION: 'us-east-1', FG_DELIVERY_SES_ACCESS_KEY_ID: 'key', FG_DELIVERY_SES_SECRET_ACCESS_KEY: 'secret', FG_DELIVERY_SES_INBOUND_BUCKET: 'mail-in', FG_DELIVERY_SES_INBOUND_ENDPOINT: endpoint, FG_DELIVERY_SES_TOPIC_ARN: TOPIC })
  })
  beforeEach(() => {
    objects.clear()
    asked.length = 0
    answers = () => Response.json({ MessageId: '0100-abc' })
    const real = globalThis.fetch
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input as RequestInfo, init)
      if (!request.url.startsWith('https://email.us-east-1.amazonaws.com/')) return real(input, init)
      asked.push({ url: request.url, body: await request.json(), authorization: request.headers.get('authorization')! })
      return answers()
    })
  })

  it('is asked to send it, with a name it can read', async () => {
    const { metadata, status } = await send()
    expect(status.phase).toBe('Sent')
    const [{ body, authorization }] = asked
    expect(authorization).toMatch(/^AWS4-HMAC-SHA256 .*us-east-1\/ses\/aws4_request/)
    const name = `=?UTF-8?B?${Buffer.from('Comité de Membresía').toString('base64')}?=`
    expect(body).toMatchObject({ FromEmailAddress: `${name} <members@11th.garden>`, ReplyToAddresses: [`${name} <members+${metadata.name}@11th.garden>`], Destination: { ToAddresses: ['rosa@example.org'] } })
  })

  it('refuses for good, or for now', async () => {
    answers = () => Response.json({}, { status: 400, headers: { 'x-amzn-errortype': 'MessageRejected' } })
    expect((await send()).status).toMatchObject({ phase: 'Failed', reason: 'Refused' })
    answers = () => Response.json({}, { status: 429 })
    expect((await send()).status).toMatchObject({ phase: 'Waiting' })
  })

  it.each([
    ['AccountSuspendedException', '', 'Account'],
    ['SendingPausedException', '', 'Account'],
    ['MailFromDomainNotVerifiedException', '', 'Domain'],
    ['MessageRejected', 'Email address is not verified.', 'Domain'],
    ['LimitExceededException', 'Daily message quota exceeded.', 'Quota'],
  ])('answering 400 with %s (%s) says nothing of the email', async (error, message, why) => {
    answers = () => Response.json({ message }, { status: 400, headers: { 'x-amzn-errortype': `${error}:http://internal.amazon.com/` } })
    expect((await send()).status).toEqual({ phase: 'Waiting', method: 'Email' })
    expect((await database.pool.query('select held_for from delivery_gates where held_for is not null')).rows).toEqual([{ held_for: why }])
  })

  it('has it say where to unsubscribe', async () => {
    await send({ unsubscribe: 'https://members.garden.test/stop/1' })
    expect(asked[0].body).toMatchObject({ Content: { Simple: { Headers: [{ Name: 'List-Unsubscribe', Value: '<https://members.garden.test/stop/1>' }, { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' }] } } })
  })

  it('says what became of it, and is believed only when Amazon signed that', async () => {
    const { metadata } = await send()
    const bounced = { eventType: 'Bounce', mail: { messageId: '0100-abc' } }
    const stranger = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
    expect(await sns(bounced, { key: stranger })).toBe(401)
    expect(await sns(bounced, { topic: `${TOPIC}-other` })).toBe(401)
    for (const certificate of [CERTIFICATE.replace('.com/', '.com.example.org/'), CERTIFICATE.replace(/\.com\/.*/, '.com/?Action=Something&Of=mine.pem'), CERTIFICATE.replace('SimpleNotificationService-', 'mine-')]) expect(await sns(bounced, { certificate })).toBe(401)
    expect(await service.delivery(TENANT, metadata.name)).toMatchObject({ phase: 'Sent' })
    expect(await sns(bounced)).toBe(204)
    expect(await service.delivery(TENANT, metadata.name)).toMatchObject({ phase: 'Failed', reason: 'Bounced' })
  })

  it('says that one came back after it had arrived, which is somebody’s to look at', async () => {
    const { metadata } = await send()
    const said = async (eventType: string) => {
      expect(await sns({ eventType, mail: { messageId: '0100-abc' } })).toBe(204)
      const { delivery, attempts, events } = (await service.findDelivery(TENANT, metadata.name))!
      return { phase: delivery.phase, reason: delivery.reason, receivedOn: attempts[0].receivedOn, acts: events.map(({ act }) => act) }
    }
    const arrived = { phase: 'Delivered', reason: null, receivedOn: expect.any(String), acts: ['received', 'sent', 'delivered'] }
    expect([await said('Delivery'), await said('Delivery')]).toEqual([arrived, arrived])
    const back = { phase: 'Failed', reason: 'Bounced', receivedOn: null, acts: [...arrived.acts, 'failed'] }
    // Said again, or in another order: what came back did not arrive.
    expect([await said('Bounce'), await said('Bounce'), await said('Delivery')]).toEqual([back, back, back])
    expect((await service.toDo(TENANT)).failed.map(({ id }) => id)).toContain(metadata.name)
  })

  it('puts what comes in in the bucket, and says so', async () => {
    objects.set('one', mail({ to: 'members@11th.garden' }))
    expect(await sns(arrived('one', 'somebody-elses'))).toBe(204)
    expect(await service.messages(TENANT)).toHaveLength(0)
    expect(await sns(arrived('one'))).toBe(204)
    const [message] = await service.messages(TENANT)
    expect(message).toMatchObject({ source: 'ses', sourceId: 'one', service: 'members' })
    expect(await service.originalOf(TENANT, message.id)).toEqual(objects.get('one'))
  })

  it('has what came in while nobody was here to be told, which is then read', async () => {
    objects.set('AMAZON_SES_SETUP_NOTIFICATION', mail())
    objects.set('while-down', mail({ to: 'members@11th.garden', subject: 'Is anybody there?' }))
    objects.set('told', mail({ to: 'members@11th.garden' }))
    await sns(arrived('told'))
    expect(await service.catchUp()).toBe(1)
    expect((await service.messages(TENANT)).map(({ sourceId }) => sourceId)).toEqual(['told', 'while-down'])
    expect(await service.catchUp()).toBe(0)
  })

  it('has more that cannot be read than are looked at at once, and what is behind those is read all the same', async () => {
    for (let place = 0; place < 60; place++) objects.set(`a-gone-${String(place).padStart(2, '0')}`, new Uint8Array())
    objects.set('b-letter', mail({ to: 'members@11th.garden' }))
    const listed = new Map(objects)
    const unread = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    // Listed, and not there to be had.
    objects.get = (key: string) => (key.startsWith('a-gone') ? undefined : listed.get(key))
    expect(await service.catchUp()).toBe(1)
    expect(unread).toHaveBeenCalledTimes(60)
    unread.mockRestore()
    delete (objects as { get?: unknown }).get
  })
})

describe('Resend', () => {
  const SECRET = `whsec_${Buffer.from('a test signing secret').toString('base64')}`
  const received = new Map<string, Uint8Array>()
  const asked: { url: string; body: Record<string, string>; key: string | undefined }[] = []
  let url: string
  let listing: 'given' | 'refused' = 'given'

  const webhook = async (said: object, { secret = SECRET, at = Date.now() } = {}) => {
    const body = JSON.stringify(said)
    const [id, timestamp] = [randomUUID(), String(Math.floor(at / 1000))]
    const signature = createHmac('sha256', Buffer.from(secret.slice(6), 'base64')).update(`${id}.${timestamp}.${body}`).digest('base64')
    const { fromResend } = await import('@fairgarden/delivery/lib/provider-events')
    return (await fromResend(new Request(`${SITE_URL}/api/webhooks/resend`, { method: 'POST', body, headers: { 'svix-id': id, 'svix-timestamp': timestamp, 'svix-signature': `v1,${signature}` } }))).status
  }

  beforeAll(async () => {
    url = await serve((request, body, response) => {
      const say = (what: object, status = 200) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(what))
      if (request.method === 'POST' && request.url === '/emails') {
        asked.push({ url: request.url, body: JSON.parse(body.toString()), key: request.headers['idempotency-key'] as string })
        return say({ id: 're_1' })
      }
      const [, raw] = /^\/raw\/(.+)$/.exec(request.url!) ?? []
      if (raw) return response.writeHead(200).end(received.get(raw))
      const [, id] = /^\/emails\/receiving\/([^/?]+)$/.exec(request.url!) ?? []
      if (id) return received.has(id) ? say({ object: 'email', id, raw: { download_url: `${url}/raw/${id}`, expires_at: '' } }) : say({ name: 'not_found', message: '' }, 404)
      if (request.url!.startsWith('/emails/receiving')) {
        if (listing === 'refused') return say({ name: 'rate_limit_exceeded', message: '' }, 429)
        // The latest first, a page at a time.
        const { searchParams } = new URL(request.url!, url)
        const all = [...received.keys()].reverse()
        const from = searchParams.has('after') ? all.indexOf(searchParams.get('after')!) + 1 : 0
        const page = all.slice(from, from + Number(searchParams.get('limit')))
        return say({ object: 'list', has_more: from + page.length < all.length, data: page.map((each) => ({ id: each, created_at: new Date().toISOString(), to: ['members@11th.garden'], received_for: ['members@11th.garden'] })) })
      }
      return say({}, 404)
    })
    process.env.RESEND_BASE_URL = url
    await through({ RESEND_API_KEY: 're_key', FG_DELIVERY_RESEND_WEBHOOK_SECRET: SECRET, FG_DELIVERY_INBOUND: 'resend' })
  })
  beforeEach(() => {
    received.clear()
    asked.length = 0
  })

  it('is asked to send it, once, with the app’s own text', async () => {
    const { metadata } = await send()
    expect(asked).toHaveLength(1)
    expect(asked[0].body).toMatchObject({ from: '"Comité de Membresía" <members@11th.garden>', to: 'rosa@example.org', text: 'They are due.', html: '<p>They are due.</p>', reply_to: `"Comité de Membresía" <members+${metadata.name}@11th.garden>` })
    expect(asked[0].key).toBeTruthy()
  })

  it('says what became of it, with a signature that is its own and new', async () => {
    const { metadata } = await send()
    const arrived = { type: 'email.delivered', data: { email_id: 're_1' } }
    expect(await webhook(arrived, { secret: `whsec_${Buffer.from('another').toString('base64')}` })).toBe(401)
    expect(await webhook(arrived, { at: Date.now() - 10 * 60_000 })).toBe(401)
    expect(await webhook(arrived)).toBe(204)
    expect(await service.delivery(TENANT, metadata.name)).toMatchObject({ phase: 'Delivered' })
  })

  it('has what came in, told of or not', async () => {
    received.set('in_1', mail({ to: 'members@11th.garden' }))
    expect(await webhook({ type: 'email.received', data: { email_id: 'in_1', to: ['members@11th.garden'] } })).toBe(204)
    received.set('in_2', mail({ to: 'members@11th.garden', subject: 'Is anybody there?' }))
    expect(await service.catchUp()).toBe(1)
    expect((await service.messages(TENANT)).map(({ sourceId, service: app }) => [sourceId, app])).toEqual([['in_1', 'members'], ['in_2', 'members']])
    // It is asked to say it again of one that cannot be read yet.
    expect(await webhook({ type: 'email.received', data: { email_id: 'in_3', to: ['members@11th.garden'] } })).toBe(503)
  })

  it('has more than it lists at once, and all of it is read', async () => {
    received.set('in_first', mail({ to: 'members@11th.garden' }))
    for (let place = 0; place < 120; place++) received.set(`in_${place}`, mail({ to: 'members@11th.garden' }))
    // The latest hundred and more were heard of, and what came before them was not.
    await database.pool.query("insert into delivery_read_messages (source, source_id) select 'resend', 'in_' || n from generate_series(0, 119) n")
    expect(await service.catchUp()).toBe(1)
    expect((await service.messages(TENANT)).map(({ sourceId }) => sourceId)).toEqual(['in_first'])
  })

  it('does not say what came in, which is not that nothing did', async () => {
    listing = 'refused'
    await expect(service.catchUp()).rejects.toThrow('rate_limit_exceeded')
    listing = 'given'
  })
})

describe('the mailbox', () => {
  const at = (segment: string, host: string) => service.resolveSite(segment, new Headers({ host, 'x-forwarded-proto': 'http' }))
  const here = () => at(`path~${TENANT}`, 'localhost:3050')
  const NOWHERE = { FG_TENANT: undefined, FG_DELIVERY_URL: undefined }
  afterEach(() => vi.unstubAllEnvs())

  it('is there on a computer this is being worked on', async () => {
    await through(NOWHERE)
    expect(service.providerAt(here()!)).toBe('mock')
    vi.stubEnv('NODE_ENV', 'production')
    await through({ ...NOWHERE, FG_DELIVERY_URL: 'http://localhost:3150' })
    expect(service.providerAt(here()!)).toBe('mock')
  })

  it.each([
    ['told nothing', {}],
    ['told where it is', { FG_DELIVERY_URL: 'https://delivery.11th.garden' }],
    ['on Vercel', { VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'garden.vercel.app' }],
  ])('is nowhere else, %s, whatever a request says it came to', async (_, told) => {
    for (const [name, value] of Object.entries({ NODE_ENV: 'production', ...told })) vi.stubEnv(name, value)
    await through({ ...NOWHERE, ...told })
    // With nothing to send email with, which is when there would be one.
    expect(service.carrierAt(here())).toBeUndefined()
    expect(service.providerAt(here()!)).toBeUndefined()
  })

  describe('of a preview', () => {
    const PREVIEW = { ...NOWHERE, VERCEL_ENV: 'preview', VERCEL_URL: 'delivery-abc.vercel.app', VERCEL_BRANCH_URL: 'delivery-git-abc.vercel.app', RESEND_API_KEY: 're_key' }
    const answers = (answer: () => Response | Promise<Response>) => {
      const asked = vi.fn(async (_: URL | string, __?: RequestInit) => answer())
      vi.stubGlobal('fetch', asked)
      return asked
    }
    const on = async (told: Record<string, string | undefined> = {}) => {
      vi.stubEnv('NODE_ENV', 'production')
      await through({ ...PREVIEW, ...told })
    }
    afterEach(() => {
      for (const name of [...Object.keys(PREVIEW), 'FG_DELIVERY_PREVIEW_EMAIL']) delete process.env[name]
    })

    it('has whatever it sends, though there is something to send it through, unless somebody says otherwise', async () => {
      for (const told of [{}, { FG_DELIVERY_SMTP_URL: 'smtp://127.0.0.1:1' }, { FG_DELIVERY_SES_REGION: 'us-east-1' }]) {
        await on(told)
        expect(service.carrierAt(undefined)).toBe('mock')
      }
      await on({ FG_DELIVERY_PREVIEW_EMAIL: 'true' })
      expect(service.carrierAt(undefined)).toBe('resend')
      await on({ VERCEL_ENV: 'production' })
      expect(service.carrierAt(undefined)).toBe('resend')
    })

    it.each([
      ['turns a stranger away', () => new Response('', { status: 401 }), true],
      ['sends a stranger to sign in to Vercel', () => new Response(null, { status: 302, headers: { location: 'https://vercel.com/sso-api?url=x' } }), true],
      ['shows a stranger the page', () => new Response('Hello'), false],
      ['sends a stranger to sign in to the site itself', () => new Response(null, { status: 307, headers: { location: 'https://vercel.com.example.org/auth' } }), false],
      ['does not answer', () => Promise.reject(new Error('It is away')), false],
    ])('is shown only where that is closed: it %s', async (_, answer, isShown) => {
      await on()
      const asked = answers(answer)
      expect([await service.mayShowMailbox(), await service.mayShowMailbox()]).toEqual([isShown, isShown])
      // Asked once in a while, as nobody in particular.
      expect(asked).toHaveBeenCalledTimes(1)
      const [url, init] = asked.mock.calls[0]
      expect(new URL(url).hostname).toMatch(/^delivery-(git-)?abc\.vercel\.app$/)
      expect(init).toMatchObject({ redirect: 'manual' })
      expect(init?.headers).toBeUndefined()
    })

    it('is shown to anybody where somebody says so, and wherever it is no preview', async () => {
      const asked = answers(() => new Response('Hello'))
      await on({ FG_DELIVERY_MOCK_EMAIL: 'true' })
      expect(await service.mayShowMailbox()).toBe(true)
      await through({ ...NOWHERE, VERCEL_ENV: undefined })
      expect(await service.mayShowMailbox()).toBe(true)
      expect(asked).not.toHaveBeenCalled()
    })
  })

  it('and a tenant in the path are at no address but this deployment’s own', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    await through({ ...NOWHERE, FG_DELIVERY_URL: 'https://delivery.11th.garden' })
    expect(at(`path~${TENANT}`, 'a-stranger.vercel.app')).toBeUndefined()
    expect(at(`path~${TENANT}`, 'delivery.11th.garden')).toMatchObject({ base: 'https://delivery.11th.garden' })
    // One in the host is that site's, wherever it goes.
    expect(at('host~a-stranger.example', 'a-stranger.example')).toMatchObject({ tenant: 'a-stranger.example' })
  })

  it('and what is due on a preview are at its own address', async () => {
    for (const [name, value] of Object.entries({ NODE_ENV: 'production', VERCEL_ENV: 'preview', VERCEL_URL: 'garden-git-x.vercel.app' })) vi.stubEnv(name, value)
    await through(NOWHERE)
    expect(service.siteToDo(undefined, TENANT)).toMatchObject({ url: `https://garden-git-x.vercel.app/${TENANT}`, inPath: true })
  })
})

describe('with nothing that says who it is from', () => {
  it('sends none: an address nobody reads is not made up', async () => {
    await through({ RESEND_API_KEY: 're_key', FG_DELIVERY_EMAIL_ADDRESS: undefined })
    expect(service.providerAt(service.siteOf(TENANT))).toBeUndefined()
    expect((await send()).status.phase).toBe('Waiting')
  })

  it.each([
    [{ FG_DELIVERY_EMAIL_ADDRESS: 'no-reply@11th.garden' }, 'somebody reads'],
    [{ FG_DELIVERY_INBOUND: 'pigeon' }, 'ses, resend, or smtp'],
    [{ FG_DELIVERY_INBOUND: 'ses' }, 'FG_DELIVERY_SES_INBOUND_BUCKET'],
    [{ FG_DELIVERY_INBOUND: 'resend' }, 'RESEND_API_KEY'],
  ])('says what is wrong with %j', async (told, words) => {
    await through(told)
    const { getConfig } = await import('@fairgarden/delivery/lib/config')
    expect(() => getConfig()).toThrow(words)
  })
})
