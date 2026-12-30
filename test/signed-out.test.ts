import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { SignJWT, UnsecuredJWT, type JWK } from 'jose'
import pg from 'pg'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { declaredMigrations, migrate, rollback } from '@fairgarden/distribution/migrations'
import { EVENT_CONTENT_TYPE, EVENT_TYPE, EVENTS_PATH, revokeSessions, sendEvent, type SecurityEvent } from '@fairgarden/policy/signals'
import type { Session } from '@fairgarden/delivery/lib/session'
import { isServer, ROOT, useDatabase } from './helpers/database'
import { SITE_URL, TENANT, useWorld } from './helpers/world'

/**
 * What the id service says of somebody who is signed in here, and what comes
 * of it: by the events it sends, signed with its own keys, and the requests a
 * browser makes.
 */

/** The browser whose request is being answered. */
let jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ host: TENANT }),
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: ({ name }: { name: string }) => void jar.delete(name),
  }),
}))
vi.mock('next/server', async (original) => (await import('./helpers/after')).nextServer(original as () => Promise<object>))

interface Came {
  session: Omit<Session, 'tenant' | 'at'>
  member: boolean
  roles: string[]
  preferences: { locale?: string }
}
/** Who the id service says came back, and what happens once it has said so and before this service has heard it. */
const way = vi.hoisted(() => ({ came: undefined as unknown, meanwhile: undefined as (() => Promise<unknown>) | undefined }))
vi.mock('@fairgarden/delivery/lib/auth', async (original) => {
  const auth = await original<typeof import('@fairgarden/delivery/lib/auth')>()
  return {
    ...auth,
    serverMetadata: vi.fn(auth.serverMetadata),
    completeSignIn: async () => {
      const { came, meanwhile } = way
      way.meanwhile = undefined
      const here = jar
      await meanwhile?.()
      jar = here
      return came
    },
  }
})

const database = useDatabase()
const world = useWorld()

const segment = `host~${TENANT}`
const params = { params: Promise.resolve({ tenant: segment }) }
let session: typeof import('@fairgarden/delivery/lib/session')
let people: typeof import('@fairgarden/delivery/lib/people')
let viewer: typeof import('@fairgarden/delivery/lib/viewer')
let routes: { callback: typeof import('@fairgarden/delivery/app/[tenant]/auth/callback/route'); events: typeof import('@fairgarden/delivery/app/api/[tenant]/v1alpha1/securityevents/route') }
let site: () => import('@fairgarden/delivery/lib/site').Site
let stateFor: typeof import('@fairgarden/delivery/lib/flow-state').stateFor

beforeAll(async () => {
  process.env.FG_DELIVERY_SECRET = 'session-secret'
  const [callback, events, { resolveSite }, flowState] = await Promise.all([
    import('@fairgarden/delivery/app/[tenant]/auth/callback/route'),
    import('@fairgarden/delivery/app/api/[tenant]/v1alpha1/securityevents/route'),
    import('@fairgarden/delivery/lib/site'),
    import('@fairgarden/delivery/lib/flow-state'),
  ])
  routes = { callback, events }
  ;[session, people, viewer] = await Promise.all([import('@fairgarden/delivery/lib/session'), import('@fairgarden/delivery/lib/people'), import('@fairgarden/delivery/lib/viewer')])
  ;({ stateFor } = flowState)
  site = () => resolveSite(segment, new Headers({ host: TENANT }))!
})
beforeEach(() => database.pool.query('delete from delivery_people'))
afterEach(() => void vi.restoreAllMocks())

const seconds = () => Math.floor(Date.now() / 1000)
interface Says {
  /** When the id service read it, in seconds. */
  iat?: number
  sid?: string
  name?: string | null
  member?: boolean
  roles?: string[]
}

const browser = () => {
  const cookies = new Map<string, string>()
  const by = async <Result>(what: () => Promise<Result>): Promise<Result> => {
    jar = cookies
    return what()
  }
  return {
    cookies,
    /** Back from the id service, on the way to *Sent*: and where they are taken. */
    signIn: async (sub: string, { iat = seconds(), sid = randomUUID(), name = sub, member = true, roles = [] }: Says = {}): Promise<string | null> => {
      const idToken = new UnsecuredJWT({ sid }).setSubject(sub).setIssuedAt(iat).encode()
      way.came = { session: { sub, name, email: `${sub}@example.com`, emailVerified: true, idToken }, member, roles, preferences: {} } satisfies Came
      const state = stateFor('/sent', randomUUID())
      await by(() => session.saveFlow(site(), { verifier: 'v', state, nonce: 'n' }))
      const back = new Request(`${SITE_URL}/auth/callback?${new URLSearchParams({ code: 'any', state })}`, { headers: { host: TENANT } })
      jar = cookies
      const answer = await routes.callback.GET(back, params)
      // As if it had been then.
      await database.pool.query('update delivery_people set updated_at = least(updated_at, to_timestamp($2)) where sub = $1', [sub, iat])
      return answer.headers.get('location')
    },
    /** Whom every page takes them for. */
    known: () => by(() => session.knownSession(site())),
    /** The page for whoever looks after deliveries: their account, or where they are sent instead. */
    toDo: () =>
      by(() =>
        viewer.overseerOf(Promise.resolve({ tenant: segment, locale: 'en' }), '/').then(
          ({ sub }) => sub,
          (error: { digest?: string }) => error.digest?.split(';')[2] ?? Promise.reject(error)
        )
      ),
    /** Something pressed on it: whom it is done for. */
    press: () => by(async () => (await viewer.overseerActing(site()))?.sub),
  }
}
const reads = async (...browsers: ReturnType<typeof browser>[]) => {
  const all: boolean[] = []
  for (const each of browsers) all.push((await each.known()).session !== undefined)
  return all
}

const answer = (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
  const request = new Request(input, init)
  request.headers.set('host', TENANT)
  return routes.events.POST(request, params)
}
type Happened = SecurityEvent extends infer Event ? (Event extends SecurityEvent ? Omit<Event, 'jti'> : never) : never
const keyOf = (which: 'id' | 'app') => ({ ...(world[which].privateKey.export({ format: 'jwk' }) as JWK), kid: which, alg: 'ES256' })
/** The id service saying something. It throws where that is not taken. */
const tell = (event: Happened) => sendEvent({ issuer: world.id.url, key: keyOf('id'), to: SITE_URL, fetch: answer }, { ...event, jti: randomUUID() } as SecurityEvent)
const ago = (s: number) => new Date(Date.now() - s * 1000)
const membersSay = (sub: string) => revokeSessions({ issuer: world.app.url, key: keyOf('app'), to: SITE_URL, fetch: answer }, { issuer: world.id.url, sub })
const rowOf = async (sub: string) => (await database.pool.query('select * from delivery_people where tenant = $1 and sub = $2', [TENANT, sub])).rows[0]

const SENT = `${SITE_URL}/sent`
const ENDED = `${SITE_URL}/?error=ended_meanwhile`
const NOBODY = { member: false, roles: [] }

describe('the id service saying that every session of somebody is over', () => {
  it('ends each from before then, and none from after', async () => {
    const [one, two, later] = [browser(), browser(), browser()]
    expect(await one.signIn('bea', { iat: seconds() - 60 })).toBe(SENT)
    await two.signIn('bea', { iat: seconds() - 30 })
    expect(await reads(one, two)).toEqual([true, true])
    await tell({ kind: 'sessions-ended', sub: 'bea', at: ago(20) })
    expect([await one.known(), await two.known()]).toEqual([{ over: true }, { over: true }])

    await later.signIn('bea', { iat: seconds() - 10, roles: ['officers'] })
    // Again, and one that is older and late: neither moves it, on or back, nor takes what they said since.
    await tell({ kind: 'sessions-ended', sub: 'bea', at: ago(20) })
    await tell({ kind: 'sessions-ended', sub: 'bea', at: ago(45) })
    expect(await reads(one, two, later)).toEqual([false, false, true])
    expect(await people.standingOf(TENANT, 'bea')).toEqual({ sub: 'bea', member: true, roles: ['officers'] })
  })

  it('takes a position with it, which it is told by as well: neither the page that is open nor a press gets anything until they are told anew', async () => {
    const here = browser()
    await here.signIn('ana', { iat: seconds() - 60, roles: ['officers'] })
    expect([await here.toDo(), await here.press()]).toEqual(['ana', 'ana'])
    await tell({ kind: 'sessions-ended', sub: 'ana', at: ago(30) })
    expect(await here.toDo()).toBe('/auth/login?returnTo=%2F')
    expect(await here.press()).toBeUndefined()
    expect(await people.standingOf(TENANT, 'ana')).toEqual({ sub: 'ana', ...NOBODY })
    // They hold it no more, and are a member still.
    await here.signIn('ana', { iat: seconds() - 20 })
    expect([await here.toDo(), await here.press()]).toEqual(['/', undefined])
    expect(await reads(here)).toEqual([true])
    await tell({ kind: 'sessions-ended', sub: 'ana', at: ago(10) })
    await here.signIn('ana', { roles: ['officers'] })
    expect([await here.toDo(), await here.press()]).toEqual(['ana', 'ana'])
  })

  it('does the same for somebody whose last sign-in was before any of this was kept', async () => {
    const [before, since, again] = [browser(), browser(), browser()]
    await before.signIn('ben', { iat: seconds() - 60, roles: ['officers'] })
    await since.signIn('bo', { iat: seconds() - 10, roles: ['officers'] })
    await again.signIn('cy', { iat: seconds() - 10, roles: ['officers'] })
    await database.pool.query(`update delivery_people set told = '{}' where sub in ('ben', 'bo')`)
    // Or since, while the release before was there again.
    await database.pool.query(`update delivery_people set told = jsonb_build_object('membership', $1::bigint) where sub = 'cy'`, [ago(60).getTime()])
    // It was told the id service days ago, say, and that is only heard now.
    for (const sub of ['ben', 'bo', 'cy']) await tell({ kind: 'sessions-ended', sub, at: ago(30) })
    expect([await before.known(), await before.press(), await since.press(), await again.press()]).toEqual([{ over: true }, undefined, 'bo', 'cy'])
    expect(await people.standingOf(TENANT, 'ben')).toEqual({ sub: 'ben', ...NOBODY })
  })

  it('does so too where something else about them was heard since', async () => {
    const here = browser()
    await here.signIn('abe', { iat: seconds() - 60, roles: ['officers'] })
    await tell({ kind: 'claims-changed', sub: 'abe', at: ago(20), claims: { name: 'Abe Lin' } })
    await tell({ kind: 'sign-in-ended', sub: 'abe', at: ago(10), sid: 'another' })
    await tell({ kind: 'sessions-ended', sub: 'abe', at: ago(30) })
    expect(await people.standingOf(TENANT, 'abe')).toEqual({ sub: 'abe', ...NOBODY })
  })

  it('ends one from the same second, since there is no telling which was first', async () => {
    const here = browser()
    const iat = seconds() - 5
    await here.signIn('dot', { iat })
    await tell({ kind: 'sessions-ended', sub: 'dot', at: new Date(iat * 1000 + 1) })
    expect(await here.known()).toEqual({ over: true })
    expect(await here.signIn('dot', { iat })).toBe(ENDED)
    expect(await here.signIn('dot', { iat: iat + 1 })).toBe(SENT)
  })
})

describe('the id service saying that one sign-in is over', () => {
  it('ends its sessions, and none of another browser, where they are what they were', async () => {
    const [one, same, other] = [browser(), browser(), browser()]
    await one.signIn('cas', { sid: 'first', roles: ['officers'] })
    await same.signIn('cas', { sid: 'first', roles: ['officers'] })
    await other.signIn('cas', { sid: 'second', roles: ['officers'] })
    for (let time = 0; time < 2; time += 1) await tell({ kind: 'sign-in-ended', sub: 'cas', at: new Date(), sid: 'first' })
    expect(await reads(one, same, other)).toEqual([false, false, true])
    expect([await one.toDo(), await one.press(), await other.toDo(), await other.press()]).toEqual(['/auth/login?returnTo=%2F', undefined, 'cas', 'cas'])
    // And the next one leaves what was over before it.
    await tell({ kind: 'sign-in-ended', sub: 'cas', at: new Date(), sid: 'second' })
    expect(await reads(one, same, other)).toEqual([false, false, false])
  })

  it('ends that of somebody who is no member as well', async () => {
    const here = browser()
    await here.signIn('gus', { member: false, sid: 'gus-at-id' })
    // Of whom nothing is kept.
    expect(await rowOf('gus')).toBeUndefined()
    expect(await here.known()).toMatchObject({ outsider: { sub: 'gus' } })
    await tell({ kind: 'sign-in-ended', sub: 'gus', at: new Date(), sid: 'gus-at-id' })
    expect(await here.known()).toEqual({ over: true })
    expect(await rowOf('gus')).toMatchObject({ member: false, name: null })
  })
})

describe('what is over', () => {
  it.each([
    ['all of somebody’s', () => tell({ kind: 'sessions-ended', sub: 'dee', at: new Date() })],
    ['that sign-in', () => tell({ kind: 'sign-in-ended', sub: 'dee', at: new Date(), sid: 'dee-at-id' })],
    ['what the organization knew of them', () => membersSay('dee')],
  ])('never begins: %s, while somebody who was never here is on the way', async (_what, end) => {
    const here = browser()
    way.meanwhile = end
    expect(await here.signIn('dee', { sid: 'dee-at-id', iat: seconds() - 2, roles: ['officers'] })).toBe(ENDED)
    expect([...here.cookies.keys()]).toEqual(['fg_delivery_wanted'])
    // Nothing of what it said is taken, either.
    expect(await people.standingOf(TENANT, 'dee')).toEqual({ sub: 'dee', ...NOBODY })
    expect(await here.signIn('dee', { iat: seconds() + 1 })).toBe(SENT)
    expect(await reads(here)).toEqual([true])
    expect(await rowOf('dee')).toMatchObject({ member: true, forget_at: null })
  })

  it('is kept for as long as a session can last, and for no longer of somebody who was never let in', async () => {
    const [{ sweep }, { listedPeople }] = await Promise.all([import('@fairgarden/delivery/lib/deliveries'), import('@fairgarden/delivery/lib/preferences')])
    await tell({ kind: 'sign-in-ended', sub: 'max', at: new Date(), sid: 'max-at-id' })
    await tell({ kind: 'sessions-ended', sub: 'mia', at: new Date() })
    for (const sub of ['max', 'mia']) expect((Number((await rowOf(sub)).forget_at) - Date.now()) / 3_600_000, sub).toBeCloseTo(13, 1)
    await browser().signIn('nan', { sid: 'nan-at-id' })
    await tell({ kind: 'sign-in-ended', sub: 'nan', at: new Date(), sid: 'nan-at-id' })
    // Whom the release before let in after that, which knows nothing of when somebody is to be forgotten.
    for (const sub of ['moe', 'mol']) await tell({ kind: 'sign-in-ended', sub, at: new Date(), sid: `${sub}-at-id` })
    await database.pool.query(`update delivery_people set member = true, name = 'Moe' where sub in ('moe', 'mol')`)
    // One of the two is no member by the time it is asked.
    await membersSay('mol')
    await database.pool.query(`update delivery_people set forget_at = now() - interval '1 minute' where sub in ('max', 'moe')`)
    expect((await listedPeople(TENANT, { limit: 10, offset: 0 })).map(({ account }) => account).sort()).toEqual(['moe', 'mol', 'nan'])
    await sweep()
    expect([await rowOf('max'), await rowOf('mia'), await rowOf('nan')]).toEqual([undefined, expect.anything(), expect.objectContaining({ forget_at: null })])
    expect([await rowOf('moe'), await rowOf('mol')]).toMatchObject([{ member: true }, { member: false, forget_at: null }])
    // A sign-in goes from somebody's own row with the next that is over.
    await database.pool.query(`update delivery_people set ended_sign_ins = '{"long-ago": 1}' where sub = 'nan'`)
    await tell({ kind: 'sign-in-ended', sub: 'nan', at: new Date(), sid: 'another' })
    expect(Object.keys((await rowOf('nan')).ended_sign_ins)).toEqual(['another'])
  })

  it('takes nothing from anybody who is away: what they are is only asked of whoever is here', () => {
    const files = ['lib', 'app'].flatMap((folder) =>
      readdirSync(path.join(ROOT, folder), { recursive: true, encoding: 'utf8' }).flatMap((name) => (/\.tsx?$/.test(name) && !/\.ftl\.d\.ts$/.test(name) ? [path.join(folder, name)] : []))
    )
    const asking = files.filter((file) => /standingOf\(|people\.roles|\bfrom delivery_people\b/.test(readFileSync(path.join(ROOT, file), 'utf8')))
    expect(asking.sort()).toEqual(['lib/viewer.ts'])
  })
})

describe('an ID token from later than now', () => {
  it('lets nobody in, since nothing that is said until then could end what it begins', async () => {
    const here = browser()
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await here.signIn('pia', { iat: seconds() + 120 })).toBe(`${SITE_URL}/?error=sign_in_failed`)
    expect([await here.known(), await rowOf('pia')]).toEqual([{}, undefined])
    expect(String(logged.mock.calls[0])).toContain('The clock of the id service is more than 60 seconds ahead of this one')
    // As far as two clocks can be apart, it is taken, as an event is.
    expect(await here.signIn('pia', { iat: seconds() + 50 })).toBe(SENT)
  })
})

describe('the members service saying that what somebody is has changed', () => {
  it('still ends every session, and all that they were', async () => {
    const [here, elsewhere] = [browser(), browser()]
    const iat = seconds()
    await here.signIn('zed', { iat, roles: ['officers'] })
    await membersSay('zed')
    expect(await here.known()).toEqual({ over: true })
    expect(await people.standingOf(TENANT, 'zed')).toEqual({ sub: 'zed', ...NOBODY })
    // They are told anew, be it in the second of the last time.
    await elsewhere.signIn('zed', { iat, roles: ['stewards'] })
    expect(await reads(here, elsewhere)).toEqual([false, true])
    expect((await people.standingOf(TENANT, 'zed')).roles).toEqual(['stewards'])
  })

  it.runIf(isServer)('ends one that began while it waited for its turn', async () => {
    const waiting = (how: number) =>
      vi.waitFor(async () => expect((await database.pool.query(`select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`)).rows).toEqual([{ n: how }]), { timeout: 5_000 })
    const another = new pg.Client({ connectionString: database.url })
    await another.connect()
    try {
      const turn = `hashtextextended('delivery:person:${TENANT}:yan', 0)`
      await another.query(`select pg_advisory_lock(${turn})`)
      const said = membersSay('yan')
      await waiting(1)
      const back = browser().signIn('yan', { roles: ['officers'] })
      await waiting(2)
      await another.query(`select pg_advisory_unlock(${turn})`)
      await said
      expect(await back).toBe(ENDED)
      expect(await people.standingOf(TENANT, 'yan')).toEqual({ sub: 'yan', ...NOBODY })
    } finally {
      await another.end()
    }
  })
})

describe('what somebody lets this service know', () => {
  const change = (sub: string, claims: Record<string, string | boolean | null>, s = 0) => tell({ kind: 'claims-changed', sub, at: ago(s), claims })
  const nameOf = async (sub: string) => (await people.namesOf(TENANT, [sub])).get(sub)

  it('is changed at once wherever it is shown, each by itself, and never by what is older', async () => {
    const here = browser()
    await here.signIn('fay', { iat: seconds() - 60 })
    await change('fay', { name: 'Fay Reed' }, 40)
    expect((await here.known()).session).toMatchObject({ name: 'Fay Reed', email: 'fay@example.com' })
    expect(await nameOf('fay')).toBe('Fay Reed')
    await change('fay', { name: 'Fay Stone' }, 50)
    expect(await nameOf('fay')).toBe('Fay Reed')
    // Which address it is now is kept nowhere, so none is shown until they sign in again.
    await change('fay', { email: 'fay@reed.example', email_verified: true }, 10)
    await change('fay', { name: 'Fay R.' }, 20)
    expect((await here.known()).session).toMatchObject({ name: 'Fay R.', email: null, emailVerified: false })
    expect(JSON.stringify(await rowOf('fay'))).not.toContain('@')
    await here.signIn('fay', { name: 'Fay R.' })
    expect((await here.known()).session).toMatchObject({ email: 'fay@example.com', emailVerified: true })
  })

  it('is not put back by a sign-in from before it changed', async () => {
    const here = browser()
    way.meanwhile = () => change('ivy', { name: 'Ivy Lane' })
    await here.signIn('ivy', { iat: seconds() - 5, roles: ['officers'] })
    expect((await here.known()).session).toMatchObject({ name: 'Ivy Lane', email: 'ivy@example.com' })
    expect((await people.standingOf(TENANT, 'ivy')).roles).toEqual(['officers'])
    // Nor is what they are, where the older of two sign-ins is the last to be done.
    const [slow, quick] = [browser(), browser()]
    way.meanwhile = () => quick.signIn('ivy', { iat: seconds() - 1 })
    await slow.signIn('ivy', { iat: seconds() - 3, roles: ['officers'] })
    expect(await reads(slow, quick)).toEqual([true, true])
    expect((await people.standingOf(TENANT, 'ivy')).roles).toEqual([])
  })

  it('is let go where they share it no more, but for the name beside what they did here', async () => {
    const here = browser()
    await here.signIn('gil', { iat: seconds() - 60, roles: ['officers'] })
    await change('gil', { name: null, email: null, email_verified: null }, 30)
    expect(await nameOf('gil')).toBe('gil')
    expect((await here.known()).session).toMatchObject({ email: null })
    // So it is as they sign in, and it is what they are called here too.
    await here.signIn('gil', { iat: seconds() - 20, name: null, roles: ['officers'] })
    expect((await here.known()).session).toMatchObject({ name: 'gil' })
    // The membership is one of these: with that they are let in no more.
    await change('gil', { membership: null }, 10)
    expect(await here.known()).toMatchObject({ outsider: { sub: 'gil' } })
    expect(await people.standingOf(TENANT, 'gil')).toEqual({ sub: 'gil', ...NOBODY })
  })

  it('of somebody who is no member is only for a session of theirs, and in no list', async () => {
    const { listedPeople, somebodyAt } = await import('@fairgarden/delivery/lib/preferences')
    const here = browser()
    await here.signIn('kit', { member: false, iat: seconds() - 60 })
    await change('kit', { name: 'Kit Moss' }, 30)
    expect((await here.known()).outsider).toMatchObject({ name: 'Kit Moss' })
    expect([await listedPeople(TENANT, { limit: 10, offset: 0 }), await somebodyAt(TENANT, 'kit')]).toEqual([[], undefined])
    // Nothing that is kept here: so nothing is.
    await change('lou', { phone_number: '+1 555 0100' })
    expect(await rowOf('lou')).toBeUndefined()
  })

  it('is the latest of several that come at once', async () => {
    await browser().signIn('ora', { iat: seconds() - 60 })
    const order = [4, 9, 1, 7, 3, 8, 2, 6, 5, 10]
    await Promise.all(order.map((s) => change('ora', { name: `Ora ${s}` }, s)))
    expect(await nameOf('ora')).toBe('Ora 1')
  })
})

describe('an event', () => {
  it('from anybody else is refused, with nobody asked for keys because of it', async () => {
    const { serverMetadata } = await import('@fairgarden/delivery/lib/auth')
    vi.mocked(serverMetadata).mockClear()
    const asked = vi.spyOn(globalThis, 'fetch')
    const forged = await new SignJWT({ sub_id: { format: 'iss_sub', iss: world.id.url, sub: 'eli' }, events: {} })
      .setProtectedHeader({ alg: 'ES256', kid: 'id', typ: EVENT_TYPE })
      .setIssuer('https://id.example.net')
      .setAudience(SITE_URL)
      .setJti('one')
      .setIssuedAt()
      .sign(world.id.privateKey)
    const refused = await answer(`${SITE_URL}${EVENTS_PATH}`, { method: 'POST', headers: { 'content-type': EVENT_CONTENT_TYPE }, body: forged })
    expect([refused.status, await refused.json()]).toEqual([400, expect.objectContaining({ err: 'invalid_issuer' })])
    expect(asked).not.toHaveBeenCalled()
    expect(serverMetadata).not.toHaveBeenCalled()
  })

  it('that says it is from the id service has to be signed by its keys', async () => {
    const here = browser()
    await here.signIn('eli', { iat: seconds() - 5 })
    const forged = sendEvent({ issuer: world.id.url, key: { ...keyOf('app'), kid: 'id' }, to: SITE_URL, fetch: answer }, { kind: 'sessions-ended', sub: 'eli', at: new Date(), jti: 'two' })
    await expect(forged).rejects.toThrow('authentication_failed')
    expect(await reads(here)).toEqual([true])
  })

  it('that could not be written down is not taken, and is to be sent again', async () => {
    const here = browser()
    await here.signIn('sal', { iat: seconds() - 5 })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await database.pool.query('alter table delivery_people rename to delivery_people_away')
    try {
      await expect(tell({ kind: 'sessions-ended', sub: 'sal', at: new Date() })).rejects.toThrow('503')
      await expect(membersSay('sal')).rejects.toThrow('503')
    } finally {
      await database.pool.query('alter table delivery_people_away rename to delivery_people')
    }
    expect(JSON.stringify(logged.mock.calls)).not.toContain('sal')
    await tell({ kind: 'sessions-ended', sub: 'sal', at: new Date() })
    expect(await here.known()).toEqual({ over: true })
  })
})

// Last: it takes the columns away for a while.
it('is let go of by going back, with whoever was never let in and nobody else', async () => {
  await browser().signIn('ana')
  for (const sub of ['max', 'moe']) await tell({ kind: 'sign-in-ended', sub, at: new Date(), sid: `${sub}-at-id` })
  await database.pool.query(`update delivery_people set member = true where sub = 'moe'`)
  const migrations = declaredMigrations(ROOT)!
  await rollback(database.pool, migrations.directory, migrations, { to: '0007_scheduled' })
  try {
    expect((await database.pool.query('select sub from delivery_people order by sub')).rows).toEqual([{ sub: 'ana' }, { sub: 'moe' }])
  } finally {
    await migrate(database.pool, migrations.directory, migrations)
  }
})
