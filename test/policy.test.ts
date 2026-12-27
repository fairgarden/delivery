import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { useDatabase } from './helpers/database'

/** Who looks after deliveries, as an organization's documents say, and where they do not. */

const database = useDatabase()

beforeAll(() => {
  vi.stubEnv('FG_DELIVERY_ID_URL', 'https://{tenant}/id')
  vi.stubEnv('FG_DELIVERY_SECRET', 'a test secret')
})
afterAll(() => {
  vi.unstubAllEnvs()
})

const asked = async (roles: string[], { member = true, purpose = 'Act' as const } = {}) => {
  const [{ looksAfter }, { resolveSite }] = await Promise.all([import('@fairgarden/delivery/lib/policy'), import('@fairgarden/delivery/lib/site')])
  return looksAfter(resolveSite('host~11th.garden', new Headers({ host: '11th.garden' }))!, { sub: 'ana', member, roles } as Parameters<typeof looksAfter>[1], purpose)
}

describe('where the documents say nothing', () => {
  it('is an officer, and nobody else', async () => {
    expect(await asked(['Officer'])).toBe(true)
    expect(await asked(['Officers', 'Garden Committee'])).toBe(true)
    expect(await asked(['Garden Committee'])).toBe(false)
    expect(await asked([])).toBe(false)
    expect(await asked(['Officer'], { member: false })).toBe(false)
  })

  it('keeps each decision to act', async () => {
    await database.pool.query('truncate delivery_policy_decisions')
    await asked(['Officer'])
    const { rows } = await database.pool.query('select tenant from delivery_policy_decisions')
    expect(rows).toEqual([{ tenant: '11th.garden' }])
  })
})
