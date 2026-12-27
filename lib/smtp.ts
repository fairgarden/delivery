import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { SMTPServer } from 'smtp-server'
import { meantFor } from './addresses.ts'
import { MOST_BYTES, takeIn } from './incoming.ts'
import { logError } from './log.ts'

/**
 * `pnpm mail listen`: takes mail in from a mail server that hands it over, as
 * the one an MX record names does, or that one's own relay. It is a program of
 * its own, beside the site: a site on Vercel has no port to listen on.
 *
 * It only ever takes mail in, for this deployment's own addresses, and passes
 * none on. What it does not do is what the mail server in front of it is for:
 * turning junk away, checking who a message is from, and encrypting what comes
 * over the internet. So it is reached by that one alone, over a network that is
 * the organization's. What it found out is read from the headers it wrote.
 * While this is down, or cannot keep something, that one still has it, and tries
 * again: it is only told that a message was taken once it is kept.
 *
 * Loaded natively by the CLI, so it keeps to syntax Node can strip.
 */

/** An answer in SMTP's own numbers: 4xx has the other end try again, 5xx has it give up. */
const answer = (code: number, message: string) => Object.assign(new Error(message), { responseCode: code })

export const listen = async ({ host, port }: { host: string; port: number }, /** Something came in: the site has it to pass on. */ tell = () => {}): Promise<{ port: number; close(): Promise<void> }> => {
  const server = new SMTPServer({
    name: 'delivery',
    banner: 'FairGarden Delivery',
    authOptional: true,
    // Neither is any use to a relay on the same network: there is nobody to sign in, and no certificate of its own.
    disabledCommands: ['AUTH', 'STARTTLS'],
    // The mail server in front knows who called: looking this one up says nothing.
    disableReverseLookup: true,
    size: MOST_BYTES,
    onRcptTo: ({ address }, _session, callback) => callback(meantFor(address) ? null : answer(550, 'There is no such address here')),
    onData: (stream, { envelope }, callback) => {
      const pieces: Buffer[] = []
      let size = 0
      stream.on('data', (piece: Buffer) => {
        size += piece.length
        // The rest is let go by: the other end only listens once it has said all of it.
        if (size <= MOST_BYTES) pieces.push(piece)
      })
      stream.on('error', callback)
      stream.on('end', () => {
        if (stream.sizeExceeded || size > MOST_BYTES) return callback(answer(552, 'That is more than can be taken'))
        takeIn({ source: 'smtp', sourceId: randomUUID(), recipients: envelope.rcptTo.map(({ address }) => address), raw: Buffer.concat(pieces) }).then(
          () => {
            callback(null)
            tell()
          },
          (error: unknown) => {
            logError('[delivery] a message could not be taken in', error)
            callback(answer(451, 'Not now. Try again later.'))
          }
        )
      })
    },
  })
  // Somebody hanging up in the middle is not the end of it.
  server.on('error', (error) => logError('[delivery] taking mail in', error))
  await new Promise<void>((resolve, reject) => {
    server.server.once('error', reject)
    server.listen(port, host, resolve)
  })
  return { port: (server.server.address() as AddressInfo).port, close: () => new Promise((resolve) => server.close(() => resolve())) }
}
