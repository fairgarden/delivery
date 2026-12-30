import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveSite } from '@fairgarden/delivery/lib/site'
import { forgetWhatWasLeft, whatWasLeft } from './helpers/after'
import { useDatabase } from './helpers/database'
import { fresh, type Service } from './helpers/fresh'
import { TENANT, useWorld } from './helpers/world'

/**
 * What one organization's is, as somebody of another asks for it by its name:
 * an app on that one's site, or whoever looks after what that one sends.
 */

const THERE = 'other.garden'
const siteAt = (segment: string) => {
  const tenant = segment.replace('host~', '')
  return resolveSite(segment, new Headers({ host: tenant }))!
}

vi.mock('next/server', async (original) => (await import('./helpers/after')).nextServer(original))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
// Ana looks after both, so it is the page alone that keeps them apart.
vi.mock('@fairgarden/delivery/lib/site-request', () => ({ siteOf: async (segment: string) => siteAt(segment) }))
vi.mock('@fairgarden/delivery/lib/viewer', () => ({
  overseerOf: async (params: Promise<{ tenant: string; locale: string }>) => ({ site: siteAt((await params).tenant), place: await params, sub: 'ana' }),
  overseerActing: async () => ({ sub: 'ana' }),
  overseerAsking: async (_request: Request, segment: string) => ({ site: siteAt(segment), sub: 'ana' }),
}))

const database = useDatabase()
const world = useWorld()
let service: Service
let name: string

/** Everything that is kept of what was sent. */
const everything = async () => {
  const kept = await Promise.all(['delivery_mailings', 'delivery_deliveries', 'delivery_attempts', 'delivery_events'].map((table) => database.pool.query(`select * from ${table} order by tenant, id`)))
  return kept.map(({ rows }) => rows)
}
/** What Next is told of by an act or a page that ends in an error: another page to go to, or that there is none. */
const ends = (act: Promise<unknown>): Promise<string | undefined> =>
  act.then(
    () => undefined,
    (error: { digest?: string }) => error.digest
  )
const leadsTo = async (act: Promise<unknown>) => (await ends(act))?.match(/^NEXT_REDIRECT;[^;]*;([^;]*);/)?.[1]

beforeAll(async () => {
  service = await fresh({ FG_DELIVERY_MOCK_EMAIL: 'true', FG_DELIVERY_EMAIL_ADDRESS: '{app}@{tenant}', FG_DELIVERY_SECRET: 'a test secret', FG_TENANT: undefined })
  world.accounts.set('rosa', { name: 'Rosa Ortiz', email: 'rosa@example.org' })
  world.accounts.set('may', { name: 'May Ito', address: { street_address: '1 Main St' } })
  world.accounts.set('kim', { name: 'Kim Ito' })
})
beforeEach(async () => {
  forgetWhatWasLeft()
  await database.pool.query('truncate delivery_mailings, delivery_deliveries, delivery_mock_messages, delivery_preferences, delivery_settings, delivery_people cascade')
  await service.savePaperDigests(TENANT, 'ana', true)
  await service.saveChoices(TENANT, 'may', 'may', { often: 'Weekly', method: 'Mail', groups: [], tags: [] })
  // One that waits for its time, one on paper, and one that can reach nobody.
  const spec = { recipients: ['rosa', 'may', 'kim'].map((account) => ({ account })), from: { name: 'Secretary' }, subject: 'Notice', html: '<p>Come.</p>', text: 'Come.', category: 'Required', sendAt: new Date(Date.now() + 3 * 86_400_000).toISOString(), files: [{ name: 'agenda.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF-1.7').toString('base64') }] }
  const response = await service.takeMailing(await world.signed('POST', 'mailings', { spec }), `host~${TENANT}`)
  expect(response.status, await response.clone().text()).toBe(201)
  name = (await response.json()).metadata.name
  await whatWasLeft()
  const { counts } = (await service.findMailing(TENANT, name))!
  expect(counts).toMatchObject({ total: 3, waiting: 2, toMail: 1, failed: 1 })
})

describe('a mailing of another organization', () => {
  it.each([
    ['read', 'GET', '', undefined],
    ['read, person by person', 'GET', '/deliveries', undefined],
    ['given another time', 'PATCH', '', { spec: { sendAt: new Date(Date.now() + 5 * 86_400_000).toISOString() } }],
    ['taken back', 'DELETE', '', undefined],
  ] as const)('is not %s by the very app that sent it, on another’s site', async (_what, method, after, body) => {
    const answer = async (tenant: string) => {
      const request = await world.signed(method, `mailings/${name}${after}`, body && { metadata: { name }, ...body }, { tenant })
      const by = after ? service.describeMailingDeliveries : { GET: service.describeMailing, PATCH: service.changeMailing, DELETE: service.takeBackMailing }[method]
      return (await by(request, `host~${tenant}`, name)).status
    }
    const before = await everything()
    expect(await answer(THERE)).toBe(404)
    await whatWasLeft()
    expect(await everything()).toEqual(before)
    expect(await answer(TENANT)).toBe(200)
  })

  it('is on no page', async () => {
    const { default: MailingPage } = await import('../app/[tenant]/[locale]/[prefs]/[flags]/mailings/[mailing]/page')
    const open = (tenant: string) => MailingPage({ params: Promise.resolve({ tenant: `host~${tenant}`, locale: 'en', prefs: '-', flags: '-', mailing: name }), searchParams: Promise.resolve({}) })
    expect(await ends(open(THERE))).toBe('NEXT_HTTP_ERROR_FALLBACK;404')
    // Drawing one takes the whole of Next: here it is only not missing.
    expect(await ends(open(TENANT))).toBeUndefined()
  })

  it('has no letters to print there, and no file to look at', async () => {
    const [letters, files] = await Promise.all([
      import('../app/[tenant]/[locale]/[prefs]/[flags]/mailings/[mailing]/letters/route'),
      import('../app/[tenant]/[locale]/[prefs]/[flags]/mailings/[mailing]/files/[place]/route'),
    ])
    const request = new Request(`https://${THERE}/`)
    const params = (tenant: string) => Promise.resolve({ tenant: `host~${tenant}`, locale: 'en', prefs: '-', flags: '-', mailing: name, place: '0' })
    const before = await everything()
    expect(await leadsTo(letters.GET(request, { params: params(THERE) }))).toBe(`/mailings/${name}`)
    expect((await files.GET(request, { params: params(THERE) })).status).toBe(404)
    expect(await everything()).toEqual(before)
    expect((await files.GET(request, { params: params(TENANT) })).status).toBe(200)
    expect(await (await letters.GET(request, { params: params(TENANT) })).text()).toContain('Come.')
  })

  it.each([
    ['sendNow', 'nothing-waits', 'now-or-digest'],
    ['stopWaiting', 'moved-on', 'stopped'],
    ['sendNoMore', 'moved-on', 'stopped'],
    ['sendToRest', 'moved-on', 'again'],
    ['setAside', 'moved-on', 'cancelled'],
  ] as const)('is not changed by %s', async (act, said, otherwise) => {
    const actions = await import('../app/[tenant]/[locale]/[prefs]/[flags]/mailings/[mailing]/actions')
    const done = (tenant: string) => leadsTo(actions[act]({ tenant: `host~${tenant}`, locale: 'en' }, name, new FormData()))
    const before = await everything()
    expect(await done(THERE)).toBe(`/mailings/${name}?said=${said}`)
    expect(await everything()).toEqual(before)
    // As it is by those whose it is.
    expect(await done(TENANT)).toBe(`/mailings/${name}?said=${otherwise}`)
    expect(await everything()).not.toEqual(before)
  })
})
