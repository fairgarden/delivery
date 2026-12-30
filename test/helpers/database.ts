import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import pg from 'pg'
import { afterAll, beforeAll } from 'vitest'
import { declaredMigrations, migrate } from '@fairgarden/distribution/migrations'

export const ROOT = path.resolve(import.meta.dirname, '..', '..')

const SERVER = process.env.FG_DELIVERY_TEST_DATABASE_URL
/** Whether it is one on a server: only there do two wait for each other. */
export const isServer = Boolean(SERVER)

/**
 * A fresh in-memory Postgres for one test file, reached the way production
 * reaches Neon: `FG_DELIVERY_DATABASE_URL`, through `pg`. Migrated with the real
 * migrations unless `migrated` is false.
 *
 * That is one session, whoever asks, so no two ever wait for each other in it.
 * With `FG_DELIVERY_TEST_DATABASE_URL`, a database of its own on that server,
 * which is let go of again, and as many connections as a deployment has.
 */
export const useDatabase = ({ migrated = true } = {}) => {
  const database = { url: '', pool: undefined as unknown as pg.Pool }
  const name = `fg_delivery_test_${randomBytes(6).toString('hex')}`
  let pglite: PGlite | undefined
  let server: PGLiteSocketServer | undefined

  const onServer = async (said: string) => {
    const client = new pg.Client({ connectionString: SERVER })
    await client.connect()
    await client.query(said).finally(() => client.end())
  }

  beforeAll(async () => {
    if (SERVER) {
      await onServer(`create database ${name}`)
      database.url = Object.assign(new URL(SERVER), { pathname: `/${name}` }).href
    } else {
      pglite = await PGlite.create()
      server = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1', maxConnections: 8 })
      await server.start()
      database.url = `postgres://postgres:postgres@${server.getServerConn()}/postgres?sslmode=disable`
    }
    process.env.FG_DELIVERY_DATABASE_URL = database.url
    // One connection, as with the embedded database: PGlite is one session.
    process.env.FG_DELIVERY_DATABASE_POOL_SIZE = SERVER ? '10' : '1'
    database.pool = new pg.Pool({ connectionString: database.url, max: 1 })
    if (migrated) {
      const migrations = declaredMigrations(ROOT)!
      await migrate(database.pool, migrations.directory, migrations)
    }
  })

  afterAll(async () => {
    await database.pool?.end()
    const key = Symbol.for('@fairgarden/delivery/db')
    const holder = globalThis as Record<symbol, Promise<{ close(): Promise<void> }> | undefined>
    await (await holder[key]?.catch(() => undefined))?.close()
    delete holder[key]
    await server?.stop()
    await pglite?.close()
    if (SERVER) await onServer(`drop database if exists ${name} with (force)`)
  })

  return database
}
