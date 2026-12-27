import { beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { forgetWhatWasLeft, whatWasLeft } from './helpers/after'
import { useDatabase } from './helpers/database'
import { fresh, type Service } from './helpers/fresh'
import { TENANT, useWorld } from './helpers/world'

vi.mock('next/server', async (original) => (await import('./helpers/after')).nextServer(original))

const database = useDatabase()
const world = useWorld()
const segment = `host~${TENANT}`
const PAGE = { limit: 25, offset: 0 }
let service: Service

const letter = { subject: 'Come and join us', html: '<p>Come.</p>', text: 'Come.' }
const one = async (spec: object) => service.takeRequest(await world.signed('POST', 'deliveries', { spec: { recipient: { account: 'rosa' }, ...letter, ...spec } }), segment)
const many = async (spec: object) => service.takeMailing(await world.signed('POST', 'mailings', { spec: { recipients: [{ account: 'rosa' }, { account: 'sam' }, { account: 'nobody' }], ...letter, ...spec } }), segment)
const made = async (response: Response) => {
  expect(response.status, await response.clone().text()).toBe(201)
  return (await response.json()) as { metadata: { name: string }; spec: Record<string, unknown> }
}

beforeAll(async () => {
  service = await fresh({ FG_DELIVERY_MOCK_EMAIL: 'true', FG_DELIVERY_EMAIL_ADDRESS: '{app}@11th.garden', FG_DELIVERY_SECRET: 'a test secret' })
  world.accounts.set('rosa', { name: 'Rosa Ortiz', email: 'rosa@example.org' })
  world.accounts.set('sam', { name: 'Sam Lee', email: 'sam@example.org' })
})
beforeEach(async () => {
  forgetWhatWasLeft()
  await database.pool.query('truncate delivery_mailings, delivery_deliveries, delivery_mock_messages, delivery_gates, delivery_preferences cascade')
})

it('has a campaign together, whether it went to one or to many, with how much of it arrived', async () => {
  expect(await service.isAnyTogether(TENANT)).toBe(false)
  await made(await one({ subject: 'By itself' }))
  expect(await service.isAnyTogether(TENANT)).toBe(false)

  const campaign = 'Membership drive 2027'
  const mailing = await made(await many({ campaign, tags: ['Membership'] }))
  const single = await made(await one({ campaign, tags: ['Membership', 'Reminder'], subject: 'You asked about joining' }))
  await made(await one({ tags: ['Reminder'], subject: 'Your dues' }))
  await whatWasLeft()
  for (const { spec } of [mailing, single]) expect(spec).toMatchObject({ campaign, tags: expect.arrayContaining(['Membership']) })

  expect(await service.isAnyTogether(TENANT)).toBe(true)
  const { campaigns, tags } = await service.listedTogether(TENANT)
  expect(campaigns).toEqual([{ name: campaign, total: 4, latest: expect.any(Date) }])
  expect(tags.map(({ name, total }) => [name, total])).toEqual([['Membership', 4], ['Reminder', 2]])

  const found = await service.findTogether(TENANT, 'campaign', campaign, PAGE)
  expect(found.counts).toMatchObject({ total: 4, sent: 3, failed: 1, waiting: 0, tracked: false })
  expect(found.letters.map(({ id, total }) => [id, total])).toEqual([[mailing.metadata.name, 3]])
  expect(found.single.map(({ id }) => id)).toEqual([single.metadata.name])
  const reminders = await service.findTogether(TENANT, 'tag', 'Reminder', PAGE)
  expect([reminders.counts.total, reminders.letters.length, reminders.single.length, await service.countSingle(TENANT, 'tag', 'Reminder')]).toEqual([2, 0, 2, 2])
  expect((await service.findTogether('another.garden', 'campaign', campaign, PAGE)).counts).toMatchObject({ total: 0, tracked: false })
})

it('is in nothing that anybody is sent', async () => {
  await made(await one({ campaign: 'Membership drive 2027', tags: ['Lapsed'] }))
  expect(JSON.stringify(await service.mailbox())).not.toMatch(/Membership drive|Lapsed/)
})

it.each([
  ['an address for a name', { campaign: 'a/b' }],
  ['one that is no name', { campaign: '..' }],
  ['two lines', { tags: ['a\nb'] }],
  ['the same twice', { tags: ['Dues', 'Dues'] }],
  ['more than ten', { tags: Array.from({ length: 11 }, (_, place) => `Tag ${place}`) }],
  ['a secret', { campaign: 'Code 481516', html: '<p>481516</p>', text: '481516', secrets: ['481516'] }],
])('is not %s', async (_, spec) => {
  expect((await one(spec)).status).toBe(422)
})

it('is a part of what was asked, by the same name', async () => {
  const asked = { idempotencyKey: 'join', campaign: 'Membership drive 2027' }
  await made(await one(asked))
  expect([(await one(asked)).status, (await one({ ...asked, campaign: 'Another' })).status]).toEqual([200, 409])
})
