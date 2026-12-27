import { addressFrom, readAddress, type Pattern } from './address-pattern.ts'
import { getConfig } from './config.ts'
import { indicators } from './indicators.ts'

/**
 * Who email is from, and where an answer to it goes: see `address-pattern.ts`
 * for the three ways an organization can have it. An app says what its email is
 * signed with and what it is about, and is not told which of the three it is.
 *
 * Where mail comes in here, an answer goes to the same address with which
 * delivery it answers after a plus sign, as in `members+3f9c…@example.org`.
 * Where it does not, it goes to the address itself, which is an inbox that
 * somebody at the organization opens.
 */

export interface Mailbox {
  /** "Membership Committee": who is writing, to whoever gets it. */
  name: string
  address: string
}

/** Who is writing, as an app says it. */
export interface Writer {
  service: string
  fromName: string | null
  mailbox: string | null
}

/** What an app's email is from when it does not say what it is about. */
const ANY_MAILBOX = 'mail'

/** What each app is called in an address. The id service has a name that nobody outside knows. */
const inAddress = (service: string): string => (service === 'id' ? 'account' : service)

const ID = '[0-9a-f]{20}'

/** Who something is from. `named` is what the organization is called, for an app that does not say who is writing. */
export const writerAt = (pattern: Pattern, tenant: string, { service, fromName, mailbox }: Writer, named: string): Mailbox => ({
  name: fromName ?? named,
  address: addressFrom(pattern, { app: inAddress(service), mailbox: mailbox ?? ANY_MAILBOX, tenant }),
})

/** Where an answer to one delivery goes. Undefined where no mail comes in here: then it goes to whoever it is from. */
export const answerTo = (pattern: Pattern, tenant: string, { service, fromName, mailbox }: Writer, named: string, deliveryId: string): Mailbox | undefined =>
  getConfig().inbound.through && {
    name: fromName ?? named,
    address: addressFrom(pattern, { app: inAddress(service), mailbox: mailbox ?? ANY_MAILBOX, tenant }, deliveryId),
  }

export interface Meant {
  tenant: string
  /** What it answers, if it answers anything. */
  deliveryId: string | null
  /** The app that the address is, and what is before the `@` where the app has a domain of its own. */
  app: string | null
  mailbox: string | null
}

const deliveryIn = (address: string): string | null => new RegExp(`\\+(${ID})@`, 'i').exec(address)?.[1].toLowerCase() ?? null

/** As long as one may be, so that nobody has a long one read for minutes. */
const isAddress = (address: string) => address.length <= 320 && /^[^\s@]+@[^\s@]+$/.test(address)

/** Whose an address is, by what the organization's look like. Undefined for one that is not. */
export const ownAddress = (written: string): Meant | undefined => {
  const address = written.trim()
  const pattern = getConfig().email.address
  if (!pattern || !isAddress(address)) return undefined
  const found = readAddress(pattern, address)
  const tenant = indicators.config.tenant?.single ?? found?.tenant
  return found && tenant ? { tenant, deliveryId: deliveryIn(address), app: found.app, mailbox: found.mailbox } : undefined
}

/**
 * Whose a message is, by an address it was handed over for. What comes in on a
 * deployment for one organization is that one's, whatever address brought it: an
 * inbox may pass what it gets on to another. Undefined for one that is no site's.
 */
export const meantFor = (recipient: string): Meant | undefined => {
  const single = indicators.config.tenant?.single
  return ownAddress(recipient) ?? (single !== undefined && isAddress(recipient.trim()) ? { tenant: single, deliveryId: deliveryIn(recipient), app: null, mailbox: null } : undefined)
}
