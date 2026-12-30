import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import http from 'node:http'
import { createRemoteJWKSet, decodeJwt, importJWK, jwtVerify, SignJWT, type JWK } from 'jose'
import Provider from 'oidc-provider'
import { sendEvent, type SecurityEvent } from '@fairgarden/policy/signals'

/**
 * Stands in for everything this service has around it, so its browser tests
 * need nothing but itself.
 *
 * The id service: an OpenID Provider (oidc-provider's own development screens:
 * any login, any password) that knows this service as a client, and says where
 * people get their mail. Whatever login is typed is the account and its email
 * address. The name is what comes before the `-`: `ana` is an officer, and
 * everybody else a member with nothing to do here, but `guest`, who is none. It
 * takes its time to say where a letter goes to somebody with `-slow` in their
 * login, and cannot be reached by whoever signs in for a page with `away` in
 * its query.
 *
 * Whoever signs out there has that told to this service, as the id service does
 * of the sign-in it was. `POST /test/leaves?account=` takes whatever somebody
 * held from them, and tells it as well.
 *
 * And an app, under `/members`, that has things sent and is given what people
 * answer. `POST /test/send?by=id|members` signs a Delivery as either would, or
 * with `&what=mailings` a Mailing, and returns what this service said; `GET /test/given` is what the app was given.
 *
 * Run with `node e2e/mock-id.ts`; Playwright starts it.
 */

const PORT = Number(process.env.MOCK_ID_PORT ?? 3151)
const ISSUER = `http://localhost:${PORT}`
const DELIVERY = process.env.DELIVERY_URL ?? 'http://localhost:3150'

const keyNamed = (kid: string): JWK => ({ ...(generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' }) as JWK), kid, alg: 'ES256', use: 'sig' })
const published = ({ d: _, ...jwk }: JWK) => jwk
const own = keyNamed('mock-id')
const app = { url: `${ISSUER}/members`, key: keyNamed('mock-members') }

const ROLES: Record<string, string[]> = { ana: ['officers'] }
/** Whoever holds none of it any more. */
const left = new Set<string>()
const nameOf = (sub: string) => {
  const name = sub.split('-')[0]
  return name.charAt(0).toUpperCase() + name.slice(1)
}

const provider = new Provider(ISSUER, {
  // As strict as the id service is: FAPI 2.0, for every client.
  clients: [
    {
      client_id: 'delivery',
      token_endpoint_auth_method: 'private_key_jwt',
      jwks_uri: `${DELIVERY}/auth/jwks`,
      redirect_uris: [`${DELIVERY}/auth/callback`],
      post_logout_redirect_uris: [DELIVERY],
      require_pushed_authorization_requests: true,
      dpop_bound_access_tokens: true,
      id_token_signed_response_alg: 'ES256',
    },
  ],
  clientAuthMethods: ['private_key_jwt'],
  features: {
    fapi: { enabled: true, profile: '2.0' },
    pushedAuthorizationRequests: { enabled: true, requirePushedAuthorizationRequests: true },
  },
  // The service is on this machine, which oidc-provider would not ask.
  fetch: (url, options) => fetch(url, { headers: options?.headers, signal: options?.signal }),
  jwks: { keys: [own] } as never,
  cookies: { keys: ['mock-id'] },
  claims: { openid: ['sub'], email: ['email', 'email_verified'], profile: ['name', 'locale'], membership: ['membership'] },
  conformIdTokenClaims: false,
  async findAccount(_ctx, sub) {
    return {
      accountId: sub,
      async claims() {
        const name = sub.split('-')[0]
        return { sub, email: sub, email_verified: true, name: nameOf(sub), ...(name === 'guest' ? {} : { membership: { status: 'active', since: '2026-01-01T00:00:00Z', roles: left.has(sub) ? [] : (ROLES[name] ?? []) } }) }
      },
    }
  },
})
// That it cannot be reached, for one test and none of those beside it: by the page somebody signs in for, which their `state` has.
provider.use(async (ctx, next) => {
  await next()
  const { state = '' } = (ctx.oidc?.params ?? {}) as { state?: string }
  if (ctx.path === '/request' && Buffer.from(state.split('.')[1] ?? '', 'base64url').toString().includes('away')) Object.assign(ctx, { status: 503, body: {} })
})
provider.on('server_error', (_ctx, error) => console.error('[mock-id]', error))

type Happened = { kind: 'sessions-ended' } | { kind: 'sign-in-ended'; sid: string }
const tell = (sub: string, happened: Happened) => sendEvent({ issuer: ISSUER, key: { ...own, kid: own.kid! }, to: DELIVERY }, { ...happened, sub, at: new Date(), jti: randomUUID() } satisfies SecurityEvent)
// In every ID token, as the id service has it.
Object.assign(provider.Client.prototype, { includeSid: () => true })
// It is told by the time whoever signed out has their answer.
provider.use(async (ctx, next) => {
  await next()
  const { session, params } = ctx.path === '/session/end/confirm' ? ctx.oidc : {}
  const [sub, sid] = [session?.accountId, session?.sidFor('delivery')]
  if (params?.logout && sub && sid) await tell(sub, { kind: 'sign-in-ended', sid })
})

const bodyOf = async (request: http.IncomingMessage) => {
  let body = ''
  for await (const chunk of request) body += chunk
  return body
}
const theirKeys = createRemoteJWKSet(new URL(`${DELIVERY}/auth/jwks`))
const tokenIn = (request: http.IncomingMessage) => String(request.headers.authorization).replace('Bearer ', '')
const digest = (body: string) => createHash('sha256').update(body).digest('base64url')

const lookedUp = new Set<string>()

/** Where somebody gets their mail: told to this service alone, for the one it asks about, and for the app that writes to them. */
const sayWhere = async (request: http.IncomingMessage, response: http.ServerResponse) => {
  const { spec } = JSON.parse(await bodyOf(request)) as { spec: { account: string; method: string; proof: string } }
  await jwtVerify(tokenIn(request), theirKeys, { issuer: 'delivery', audience: ISSUER, typ: 'fg-contact-review+jwt', subject: spec.account })
  // And for what the app that writes to them signed itself.
  const by = decodeJwt(spec.proof).iss === ISSUER ? { url: ISSUER, key: own } : app
  await jwtVerify(spec.proof, await importJWK(published(by.key), 'ES256'), { issuer: by.url, audience: ISSUER, typ: 'fg-recipient+jwt', subject: spec.account, maxTokenAge: '60d' })
  // Not as long as the delivery service waits for an answer: after that it asks about nobody for a while.
  if (spec.account.includes('-slow') && spec.method !== 'Email') await new Promise((done) => setTimeout(done, 1_500))
  if (spec.account.startsWith('barred')) return response.writeHead(403, { 'content-type': 'application/json' }).end(JSON.stringify({ apiVersion: 'v1', kind: 'Status', status: 'Failure', code: 403, reason: 'Forbidden' }))
  if (spec.account.startsWith('gone')) return response.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ apiVersion: 'v1', kind: 'Status', status: 'Failure', code: 404, reason: 'NotFound', details: { kind: 'accounts' } }))
  // One who has an address when a letter comes for them, and has taken it out by the time somebody opens the envelope.
  const hasMoved = spec.account.startsWith('moved') && lookedUp.has(spec.account)
  lookedUp.add(spec.account)
  const address = spec.account.startsWith('abroad')
    ? { street_address: '12 High St', locality: 'Leeds', postal_code: 'LS1 4AP', country: 'United Kingdom' }
    : spec.account.startsWith('nowhere') || hasMoved
      ? null
      : { street_address: '422 E 11th St\nApt 5', locality: 'New York', region: 'NY', postal_code: '10009', country: 'US' }
  return response.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify({ status: { name: `${nameOf(spec.account)} Ortiz`, ...(spec.method === 'Email' ? { email: spec.account } : { address }) } }))
}

type Named = { account?: string }

/** Have something sent, as an app does: with a signature of its own for each person it writes to. */
const send = async (request: http.IncomingMessage, response: http.ServerResponse) => {
  const { spec } = JSON.parse(await bodyOf(request)) as { spec: { recipient?: Named; recipients?: Named[] } }
  const { searchParams } = new URL(request.url!, ISSUER)
  const isId = searchParams.get('by') === 'id'
  const { url, key } = isId ? { url: ISSUER, key: own } : app
  const prove = async (one: Named) =>
    one.account
      ? {
          ...one,
          proof: await new SignJWT()
            .setProtectedHeader({ alg: 'ES256', kid: key.kid, typ: 'fg-recipient+jwt' })
            .setIssuer(url)
            .setAudience(ISSUER)
            .setSubject(one.account)
            .setJti(randomUUID())
            .setIssuedAt()
            .setExpirationTime('60d')
            .sign(await importJWK(key, 'ES256')),
        }
      : one
  const body = JSON.stringify({ spec: { ...spec, ...(spec.recipient ? { recipient: await prove(spec.recipient) } : {}), ...(spec.recipients ? { recipients: await Promise.all(spec.recipients.map(prove)) } : {}) } })
  const token = await new SignJWT({ digest: digest(body) })
    .setProtectedHeader({ alg: 'ES256', kid: key.kid, typ: 'fg-delivery+jwt' })
    .setIssuer(url)
    .setAudience(DELIVERY)
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime('60s')
    .sign(await importJWK(key, 'ES256'))
  const answer = await fetch(`${DELIVERY}/api/v1alpha1/${searchParams.get('what') ?? 'deliveries'}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body })
  return response.writeHead(answer.status, { 'content-type': 'application/json' }).end(await answer.text())
}

const takeAway = async (request: http.IncomingMessage, response: http.ServerResponse) => {
  const account = new URL(request.url!, ISSUER).searchParams.get('account')!
  left.add(account)
  await tell(account, { kind: 'sessions-ended' })
  return response.writeHead(204).end()
}

const given: unknown[] = []
const take = async (request: http.IncomingMessage, response: http.ServerResponse) => {
  const body = await bodyOf(request)
  const { payload } = await jwtVerify(tokenIn(request), theirKeys, { issuer: DELIVERY, audience: app.url, typ: 'fg-incoming-message+jwt' })
  if (payload.digest !== digest(body)) throw new Error('It signed something else')
  given.push(JSON.parse(body))
  return response.writeHead(201).end('{}')
}

const callback = provider.callback()
http
  .createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', ISSUER)
    const posted = request.method === 'POST' ? ({ '/api/v1alpha1/contactreviews': sayWhere, '/test/send': send, '/test/leaves': takeAway, '/members/api/v1alpha1/incomingmessages': take } as const)[pathname as '/test/send'] : undefined
    const json = (what: unknown) => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(what))
    if (posted) return void posted(request, response).catch((error: unknown) => response.writeHead(500).end(String(error)))
    if (pathname === '/health') return response.end('ok')
    if (pathname === '/members/auth/jwks') return json({ keys: [published(app.key)] })
    if (pathname === '/test/given') return json(given)
    return callback(request, response)
  })
  .listen(PORT, () => console.info(`[mock-id] on ${ISSUER}, for ${DELIVERY}`))
