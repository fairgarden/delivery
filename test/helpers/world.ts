import { createHash, generateKeyPairSync, randomUUID, type KeyObject } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { decodeJwt, decodeProtectedHeader, jwtVerify, SignJWT, type JWK } from 'jose'
import { afterAll, beforeAll } from 'vitest'

/**
 * What the delivery service has around it: an id service, which knows where
 * people get their mail, and an app, which has something for them and is given
 * what they answer. Each has a key of its own, as the real ones do.
 */

/** The site tests act on. */
export const TENANT = '11th.garden'
export const SITE_URL = `https://${TENANT}`

export interface Kept {
  name?: string
  email?: string
  address?: Record<string, string>
}

/** One message an app was given, and what the token said of it. */
export interface Given {
  body: { metadata: { name: string }; spec: Record<string, unknown> }
  signed: Awaited<ReturnType<typeof jwtVerify>>['payload']
  type: string | undefined
}

const digest = (body: string) => createHash('sha256').update(body).digest('base64url')
const pair = () => generateKeyPairSync('ec', { namedCurve: 'P-256' })
const published = (publicKey: KeyObject, kid: string) => ({ ...(publicKey.export({ format: 'jwk' }) as JWK), kid, alg: 'ES256', use: 'sig' })

const bodyOf = async (request: http.IncomingMessage) => {
  const pieces: Buffer[] = []
  for await (const piece of request) pieces.push(piece as Buffer)
  return Buffer.concat(pieces).toString()
}

export const useWorld = () => {
  const id = { ...pair(), url: '' }
  const app = { ...pair(), url: '' }
  const world = {
    /** Who has an account, and how to reach them. */
    accounts: new Map<string, Kept>(),
    /** Each time the id service was asked for that, and for what: `by` is the app whose signature came with it. */
    asked: [] as { account: string; method: string; by: string }[],
    /** What happens while it is being asked, once. */
    meanwhile: undefined as (() => Promise<unknown>) | undefined,
    /** Whether the organization's documents let apps write to people. */
    allows: true,
    /** Those they let no more, by whose signature it is. */
    turnsAway: [] as string[],
    /** Until when what an app signs is good, in days. */
    provesFor: 60,
    /** What the id service answers instead, when it is not itself. */
    idAnswers: undefined as number | undefined,
    /** And what it says with that: something of its own, or a page of whatever stands before it. */
    idSays: '{}',
    given: [] as Given[],
    /** What the app answers when it is given something. */
    appAnswers: 201,
    id,
    app,
  }
  /** The delivery service's own keys, as it publishes them: set by a test that has the id service check them. */
  let keysOf: (() => Promise<{ keys: JWK[] }>) | undefined

  const servers: http.Server[] = []
  const serve = async (answer: (request: http.IncomingMessage, response: http.ServerResponse) => Promise<unknown>) => {
    const server = http.createServer((request, response) => {
      response.setHeader('content-type', 'application/json')
      answer(request, response).catch((error: unknown) => {
        response.statusCode = 500
        response.end(JSON.stringify({ error: String(error) }))
      })
    })
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  }

  beforeAll(async () => {
    id.url = await serve(async (request, response) => {
      if (request.url === '/.well-known/openid-configuration') {
        return response.end(
          JSON.stringify({ issuer: id.url, jwks_uri: `${id.url}/jwks`, authorization_endpoint: `${id.url}/auth`, token_endpoint: `${id.url}/token`, response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['ES256'] })
        )
      }
      if (request.url === '/jwks') return response.end(JSON.stringify({ keys: [published(id.publicKey, 'id')] }))
      if (request.url === '/api/v1alpha1/contactreviews' && request.method === 'POST') {
        const { spec } = JSON.parse(await bodyOf(request)) as { spec: { account: string; method: string; proof: string } }
        // As the id service does: nothing is told of anybody without what an app signed about them itself.
        const by = decodeJwt(spec.proof).iss === id.url ? id : app
        const proven = await jwtVerify(spec.proof, by.publicKey, { issuer: by.url, audience: id.url, subject: spec.account, typ: 'fg-recipient+jwt', maxTokenAge: '60d' }).then(
          () => true,
          () => false
        )
        world.asked.push({ account: spec.account, method: spec.method, by: by === id ? 'id' : 'app' })
        const { meanwhile } = world
        world.meanwhile = undefined
        await meanwhile?.()
        if (!world.idAnswers && (!proven || !world.allows || world.turnsAway.includes(by === id ? 'id' : 'app'))) {
          response.statusCode = 403
          return response.end(JSON.stringify({ apiVersion: 'v1', kind: 'Status', status: 'Failure', code: 403, reason: 'Forbidden' }))
        }
        const kept = world.accounts.get(spec.account)
        response.statusCode = world.idAnswers ?? (kept ? 201 : 404)
        // As the id service says that there is no such thing, whatever that is.
        const none = { apiVersion: 'v1', kind: 'Status', status: 'Failure', code: 404, reason: 'NotFound', details: { kind: 'accounts', name: spec.account } }
        return response.end(world.idAnswers ? world.idSays : JSON.stringify(kept ? { status: { name: kept.name ?? null, ...(spec.method === 'Email' ? { email: kept.email } : { address: kept.address }) } } : none))
      }
      response.statusCode = 404
      return response.end('{}')
    })
    app.url = await serve(async (request, response) => {
      if (request.url === '/auth/jwks') return response.end(JSON.stringify({ keys: [published(app.publicKey, 'app')] }))
      if (request.url === '/api/v1alpha1/incomingmessages' && request.method === 'POST') {
        const body = await bodyOf(request)
        const token = request.headers.authorization!.slice('Bearer '.length)
        const [key] = (await keysOf!()).keys
        const { payload } = await jwtVerify(token, key, { issuer: SITE_URL, audience: app.url })
        if (payload.digest !== digest(body)) throw new Error('It signed something else')
        world.given.push({ body: JSON.parse(body) as Given['body'], signed: payload, type: decodeProtectedHeader(token).typ })
        response.statusCode = world.appAnswers
        return response.end('{}')
      }
      response.statusCode = 404
      return response.end('{}')
    })
    process.env.FG_DELIVERY_ID_URL = id.url
    process.env.FG_DELIVERY_SERVICE_MEMBERS_URL = app.url
  })

  afterAll(() => servers.forEach((server) => server.close()))

  /** What an app signs so that something can reach somebody. */
  const proofFor = (account: string, { by = 'app', key, audience = id.url, typ = 'fg-recipient+jwt', days = world.provesFor, at = Date.now() }: { by?: 'app' | 'id'; key?: KeyObject; audience?: string; typ?: string; days?: number; at?: number } = {}) => {
    const who = by === 'id' ? id : app
    return new SignJWT()
      .setProtectedHeader({ alg: 'ES256', kid: by, typ })
      .setIssuer(who.url)
      .setAudience(audience)
      .setSubject(account)
      .setJti(randomUUID())
      .setIssuedAt(Math.floor(at / 1000))
      .setExpirationTime(Math.floor(at / 1000 + days * 24 * 60 * 60))
      .sign(key ?? who.privateKey)
  }

  type Named = { account?: string; proof?: string }
  /** What is asked for, with a proof for each person it names who has none. */
  const proven = async (body: unknown, by: 'app' | 'id'): Promise<unknown> => {
    const spec = (body as { spec?: { recipient?: Named; recipients?: Named[] } } | undefined)?.spec
    if (!spec || typeof spec !== 'object') return body
    const prove = async (one: Named) => (typeof one?.account === 'string' && one.account && one.proof === undefined ? { ...one, proof: await proofFor(one.account, { by }) } : one)
    return {
      ...(body as object),
      spec: { ...spec, ...(spec.recipient ? { recipient: await prove(spec.recipient) } : {}), ...(Array.isArray(spec.recipients) ? { recipients: await Promise.all(spec.recipients.map(prove)) } : {}) },
    }
  }

  /** A request as an app signs it: about a body, or about what it asks for. */
  const signed = async (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown, { by = 'app', key, tenant = TENANT, audience = `https://${tenant}`, typ = 'fg-delivery+jwt', about, jti = randomUUID(), ahead = 0 }: { by?: 'app' | 'id'; key?: KeyObject; /** Whose site it is sent to. */ tenant?: string; audience?: string; typ?: string; about?: string; jti?: string; /** How many seconds its clock is ahead of this one. */ ahead?: number } = {}) => {
    const who = by === 'id' ? id : app
    const text = body === undefined ? undefined : JSON.stringify(await proven(body, by))
    const token = await new SignJWT({ digest: digest(about ?? text ?? `${method === 'DELETE' ? 'DELETE ' : ''}${path.split('?')[0]}`) })
      .setProtectedHeader({ alg: 'ES256', kid: by, typ })
      .setIssuer(who.url)
      .setAudience(audience)
      .setJti(jti)
      .setIssuedAt(Math.floor(Date.now() / 1000) + ahead)
      .setExpirationTime(Math.floor(Date.now() / 1000) + ahead + 60)
      .sign(key ?? who.privateKey)
    return new Request(`https://${tenant}/api/v1alpha1/${path}`, { method, headers: { host: tenant, authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: text })
  }

  return Object.assign(world, {
    signed,
    proofFor,
    /** Have the app check what it is given by the keys this service publishes. */
    trusts: (keys: () => Promise<{ keys: JWK[] }>) => void (keysOf = keys),
  })
}

