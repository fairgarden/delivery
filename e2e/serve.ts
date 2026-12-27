import { spawn, spawnSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import path from 'node:path'

/**
 * The service as the browser tests see it: built for production (the bundle is
 * where the worst bugs hide) and served on its own port, with a fresh embedded
 * database and storage every run. `E2E_DEV=1` serves `next dev` instead, which
 * starts faster while writing tests, and `E2E_SKIP_BUILD=1` the build there is.
 */

const ROOT = path.resolve(import.meta.dirname, '..')
const PORT = process.env.DELIVERY_PORT ?? '3150'
const DATA = process.env.FG_DELIVERY_DATA_DIR ?? 'e2e/.data'
const dev = process.env.E2E_DEV === '1'

rmSync(path.join(ROOT, DATA), { recursive: true, force: true })

const next = path.join(ROOT, 'node_modules', '.bin', 'next')
if (!dev && process.env.E2E_SKIP_BUILD !== '1') {
  const { status } = spawnSync(next, ['build'], { cwd: ROOT, stdio: 'inherit' })
  if (status !== 0) process.exit(status ?? 1)
}

const server = spawn(next, [dev ? 'dev' : 'start', '-p', PORT], { cwd: ROOT, stdio: 'inherit' })
// What a mail server hands its mail to, beside the site as it is in production.
const mail = spawn('node', ['lib/cli.ts', 'mail', 'listen'], { cwd: ROOT, stdio: 'inherit' })
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    mail.kill(signal)
    server.kill(signal)
  })
}
server.on('exit', (code) => {
  mail.kill()
  process.exit(code ?? 0)
})
