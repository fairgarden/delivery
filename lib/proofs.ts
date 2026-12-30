import { errors, jwtVerify, type JWTPayload } from 'jose'
import { keysOf, type Service } from './services.ts'
import type { Site } from './site.ts'

/**
 * What an app signs so that something can reach somebody: that it is this app,
 * and that it writes to this person. It is meant for the id service, which knows
 * where they are and tells nobody on this service's word alone: it asks for the
 * app's signature beside this one's, and for the organization's documents to let
 * that app write to people.
 *
 * So no address is kept here. What is kept is the proof, for as long as there is
 * anything to look up with it, and it is looked at as it comes: an app is to
 * hear at once that one is of no use, and not some weeks later.
 */

/** What the header of one says, so that it is good for nothing else an app signs. */
export const PROOF_TOKEN_TYPE = 'fg-recipient+jwt'

const DAY_MS = 24 * 60 * 60_000
/** As long as one may be good for: the id service takes none that is older. */
export const MOST_DAYS = 60
/** As long as one has to be, where a digest may bring what it is for: until the next month's, and some days for that to be sent. And as far ahead as something can have a time to go at. */
export const DIGEST_DAYS = 40
/** How long after its time something is still looked up by one, where it has a time to go at: it goes within minutes of that, or is tried again where the id service does not answer. */
const AFTER_ITS_TIME_MS = DAY_MS
/** How far the clock of an app may be from this one's. */
const CLOCKS_APART_S = 60

/** It does not show that the app writes to this person, or not for as long as that takes. */
export class NotProven extends Error {
  readonly field: string
  constructor(field: string, message: string) {
    super(message)
    this.name = 'NotProven'
    this.field = field
  }
}

/** Until when one has to be good, by what it is for: news and notices wait for a digest, what has a time to go at waits for that, and nothing longer than it is of use. */
export const neededUntil = ({ category, readBy, expiresAt, sendAt }: { category: string; readBy?: string; expiresAt?: string; sendAt?: string }, now = Date.now()): number => {
  const at = sendAt === undefined ? now : Date.parse(sendAt)
  const goes = at > now ? at + AFTER_ITS_TIME_MS : now
  const waits = category === 'CanWait' || (category === 'Required' && readBy !== undefined) ? Math.max(goes, now + DIGEST_DAYS * DAY_MS) : goes
  return Math.min(waits, ...[readBy, expiresAt].flatMap((by) => (by === undefined ? [] : [Math.max(now, Date.parse(by))])))
}

/** Until when a proof is good, once it is shown to be this app's and for this person. Throws `NotProven`. */
export const provenUntil = async (site: Site, service: Service, { account, proof }: { account: string; proof: string }, field: string, until: number): Promise<Date> => {
  let payload: JWTPayload
  try {
    ;({ payload } = await jwtVerify(proof, await keysOf(site, service), {
      issuer: service.url,
      audience: site.issuer,
      subject: account,
      typ: PROOF_TOKEN_TYPE,
      maxTokenAge: `${MOST_DAYS}d`,
      clockTolerance: CLOCKS_APART_S,
      requiredClaims: ['exp', 'iat', 'jti'],
    }))
  } catch (error) {
    // Whose keys could not be read has shown nothing either way.
    if (!(error instanceof errors.JOSEError) || error instanceof errors.JWKSTimeout || error.code === 'ERR_JOSE_GENERIC') throw error
    throw new NotProven(field, `This is no proof that you write to them. Sign one with the key you signed this request with: a JWT typed ${PROOF_TOKEN_TYPE}, with iss ${service.url}, aud ${site.issuer}, sub the account, iat, exp and a jti.`)
  }
  const good = payload.exp! * 1000
  if (good > (payload.iat! + CLOCKS_APART_S) * 1000 + MOST_DAYS * DAY_MS) throw new NotProven(field, `A proof is good for ${MOST_DAYS} days at most.`)
  if (good < until) throw new NotProven(field, `This has to be good until ${new Date(until).toISOString()}: where they are is looked up as it goes to them, which may be at a time you gave, or with their digest.`)
  return new Date(good)
}
