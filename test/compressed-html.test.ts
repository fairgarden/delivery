import { describe, expect, it } from 'vitest'
import { declaredMigrations, migrate, rollback } from '@fairgarden/distribution/migrations'
import { openConnection } from '@fairgarden/delivery/lib/db'
import { deliveries, incoming, mailings } from '@fairgarden/delivery/lib/schema'
import { ROOT, useDatabase } from './helpers/database'

describe('the HTML of what is sent', () => {
  const database = useDatabase()
  const migrations = declaredMigrations(ROOT)!
  const tenant = '11th.garden'
  const styles = '<td style="font-family:sans-serif;font-size:16px;line-height:24px">'
  const said = { subject: 'Dues', html: `<!doctype html><p>They’re due 🌷, & <b>soon</b></p>${styles.repeat(500)}`, text: 'They’re due 🌷, & <soon>' }
  const of = (id: string) => ({ tenant, id, service: 'members', digest: 'd' })
  const delivery = (id: string, more: object = {}) => ({ ...of(id), ...said, method: 'Email' as const, phase: 'Sent' as const, ...more })
  const kept = async (table: string) => (await database.pool.query(`select id, html, pg_typeof(html)::text as type from ${table} order by id`)).rows

  it('is kept compressed, and is the same again when it is read; the plain text is as it was written', async () => {
    const connection = await openConnection({ autoMigrate: false })
    try {
      await connection.database.insert(deliveries).values(delivery('one'))
      await connection.database.insert(mailings).values({ ...of('many'), ...said })
      await connection.database.insert(incoming).values([
        { tenant, id: 'answer', source: 'smtp', sourceId: 'a', html: said.html },
        { tenant, id: 'words-alone', source: 'smtp', sourceId: 'b', text: 'Thanks' },
      ])
      expect(await connection.database.select({ html: deliveries.html, text: deliveries.text }).from(deliveries)).toEqual([{ html: said.html, text: said.text }])
      expect(await connection.database.select({ html: mailings.html }).from(mailings)).toEqual([{ html: said.html }])
      expect(await connection.database.select({ html: incoming.html }).from(incoming).orderBy(incoming.id)).toEqual([{ html: said.html }, { html: null }])
      for (const table of ['delivery_deliveries', 'delivery_mailings', 'delivery_incoming']) {
        const [{ html, type }] = await kept(table)
        expect(type).toBe('bytea')
        expect(html.length).toBeLessThan(Buffer.byteLength(said.html) / 20)
      }
      expect((await database.pool.query('select text from delivery_deliveries')).rows).toEqual([{ text: said.text }])
    } finally {
      await connection.close()
    }
  })

  it('is never emptied by going back: what is still to go with no plain text stops that', async () => {
    const connection = await openConnection({ autoMigrate: false })
    try {
      await connection.database.insert(deliveries).values(delivery('waiting', { phase: 'Waiting', text: null }))
      await expect(rollback(database.pool, migrations.directory, migrations, { to: '0001_mailings' })).rejects.toThrow(/going back would empty it/)
      expect((await kept('delivery_deliveries')).map(({ type }) => type)).toEqual(['bytea', 'bytea'])
    } finally {
      await connection.close()
    }
  })

  it('is its plain text after going back, and what was there before is as it was once it is compressed again', async () => {
    await database.pool.query("update delivery_deliveries set phase = 'Cancelled' where id = 'waiting'")
    await rollback(database.pool, migrations.directory, migrations, { to: '0001_mailings' })
    const plain = '<pre style="white-space:pre-wrap">They’re due 🌷, &amp; &lt;soon></pre>'
    expect(await kept('delivery_deliveries')).toEqual([
      { id: 'one', html: plain, type: 'text' },
      { id: 'waiting', html: '<pre style="white-space:pre-wrap"></pre>', type: 'text' },
    ])
    expect(await kept('delivery_mailings')).toEqual([{ id: 'many', html: plain, type: 'text' }])
    expect((await kept('delivery_incoming')).map(({ html }) => html)).toEqual([null, null])

    await database.pool.query("update delivery_deliveries set html = $1 where id = 'one'", [said.html])
    await migrate(database.pool, migrations.directory, migrations)
    const connection = await openConnection({ autoMigrate: false })
    try {
      expect(await connection.database.select({ id: deliveries.id, html: deliveries.html }).from(deliveries).orderBy(deliveries.id)).toEqual([
        { id: 'one', html: said.html },
        { id: 'waiting', html: '<pre style="white-space:pre-wrap"></pre>' },
      ])
    } finally {
      await connection.close()
    }
  })
})
