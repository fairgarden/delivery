import { importJWK, SignJWT } from 'jose'
import { randomUUID } from 'node:crypto'
import { signingKey } from './client-keys.ts'
import { getConfig } from './config.ts'
import type { Method, PostalAddress } from './schema.ts'
import type { Site } from './site.ts'

/**
 * How to reach somebody, which only the id service knows. It is asked each time
 * something is to go to them, for that way of reaching them alone, and says so
 * to them in their account. Nothing of what it says is kept but their name.
 * They are not asked whether it may: an organization writes to its members, and
 * what it writes with is told where to, and nothing else about them.
 *
 * It does not take this service's word for whose letter it is. The request is
 * signed with the key this service signs in with, for one account, once; and has
 * in it what the app signed itself, so that nobody who gets in here can look up
 * people whom no app has written to. No other app is told any of it. The
 * contract, `ContactReview`, is the id service's.
 */

const VERSION = 'id.fairgarden.org/v1alpha1'
const TOKEN_TYPE = 'fg-contact-review+jwt'
const PATIENCE_MS = 5_000

export interface Contact {
  /** What they go by. */
  name: string | null
  /** For an email: one they have proven is theirs. */
  email?: string
  /** For anything on paper: where they get their mail, or, for something that is brought to them, where they live. */
  address?: PostalAddress
}

/** The id service could not be asked. */
export class ContactsUnavailable extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'ContactsUnavailable'
  }
}

/** The organization's documents do not let that app write to them, or its proof that it does is no good. */
export class NotAllowed extends Error {
  constructor() {
    super('The id service does not tell where they are for this')
    this.name = 'NotAllowed'
  }
}

/** Whom it is for, and what their app signed about that: see `proofs.ts`. */
export interface Whom {
  account: string
  proof: string | null
  proofExpiresAt: Date | null
}

/** Whether there is anything left to look somebody up with. */
export const canLookUp = ({ proof, proofExpiresAt }: Pick<Whom, 'proof' | 'proofExpiresAt'>): boolean => proof !== null && proofExpiresAt !== null && proofExpiresAt.getTime() > Date.now()

/** How to reach somebody one way. Undefined where nobody has that account. Throws `NotAllowed` and `ContactsUnavailable`. */
export const contactOf = async (site: Site, { account, proof, proofExpiresAt }: Whom, method: Method): Promise<Contact | undefined> => {
  if (!canLookUp({ proof, proofExpiresAt })) throw new NotAllowed()
  const jwk = await signingKey(site.tenant)
  const token = await new SignJWT({ method })
    .setProtectedHeader({ alg: jwk.alg, kid: jwk.kid, typ: TOKEN_TYPE })
    .setIssuer(getConfig().clientId)
    .setAudience(site.issuer)
    .setSubject(account)
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime('60s')
    .sign(await importJWK(jwk, jwk.alg))
  let response: Response
  try {
    response = await fetch(`${site.issuer}/api/v1alpha1/contactreviews`, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ apiVersion: VERSION, kind: 'ContactReview', spec: { account, method, proof } }),
      signal: AbortSignal.timeout(PATIENCE_MS),
      redirect: 'error',
    })
  } catch (error) {
    throw new ContactsUnavailable('The id service could not be reached', { cause: error })
  }
  // In as many words: an id service that has no such thing to ask answers 404 too, and whatever stands before it may answer 403, and neither is a reason to give up on anybody.
  if (response.status === 404 || response.status === 403) {
    const { kind, reason, details } = (await response.json().catch(() => ({}))) as { kind?: string; reason?: string; details?: { kind?: string } }
    // It says the same of a site it does not know, which is for whoever set that up to see to.
    if (kind === 'Status' && response.status === 404 && reason === 'NotFound' && details?.kind === 'accounts') return undefined
    if (kind === 'Status' && response.status === 403 && reason === 'Forbidden') throw new NotAllowed()
  }
  // Nothing of what it said: it may quote whom it was asked about.
  if (!response.ok) throw new ContactsUnavailable(`The id service answered ${response.status}`)
  // A page that says something else, as whatever stands before it may have: that they have no address is only what this says in as many words.
  const { status } = ((await response.json().catch(() => undefined)) ?? {}) as { status?: { name?: string | null; email?: string | null; address?: PostalAddress | null } }
  if (typeof status !== 'object' || status === null) throw new ContactsUnavailable(`The id service answered ${response.status}, and nothing of anybody`)
  return { name: status.name ?? null, ...(status.email ? { email: status.email } : {}), ...(status.address ? { address: status.address } : {}) }
}
