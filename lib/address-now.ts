import { contactOf, ContactsUnavailable, NotAllowed, type Contact } from './contacts.ts'
import { db } from './db.ts'
import { findDelivery, isPaper, record } from './deliveries.ts'
import { logError } from './log.ts'
import { proofsIn, putBack } from './put-back.ts'
import type { PostalAddress } from './schema.ts'
import type { Site } from './site.ts'

/** Why there is no envelope: nobody can say where they are at the moment, nobody has written it down, or there is nothing left to look it up with. Or the letter was a digest that is put together again, as an app in it may not write to them any more; or is that, and may have been mailed already. */
export type NoEnvelope = 'not-now' | 'no-address' | 'not-allowed' | 'put-back' | 'opened-before'

/** Where a letter goes, as the id service has it now, for an envelope: it is kept nowhere here, and it may have been some days since this came. Undefined where there is no letter to go. */
export const addressNow = async (site: Site, id: string, by: string): Promise<{ name: string | null; address: PostalAddress } | NoEnvelope | undefined> => {
  const found = await findDelivery(site.tenant, id)
  const attempt = found?.attempts[0]
  if (!found || !attempt || !isPaper(attempt.method)) return undefined
  if (attempt.phase === 'Failed' && attempt.reason === 'NotAllowed') return 'not-allowed'
  if (attempt.phase !== 'Waiting') return undefined
  const { delivery } = found
  const [account, method] = [delivery.account, attempt.method]
  if (account === null) return 'no-address'
  // A digest is asked about for each app in it, as it is when it goes by email.
  const each = delivery.category === 'Digest' ? await proofsIn(delivery) : []
  const refused: string[] = []
  let contact: Contact | undefined
  try {
    for (const { service, ...proven } of each) {
      try {
        const known = await contactOf(site, { account, ...proven }, method)
        contact ??= known
      } catch (error) {
        if (!(error instanceof NotAllowed)) throw error
        refused.push(service)
      }
    }
    // With an envelope printed it may be in the mail, and nobody has written that down yet: a page is opened again by reloading it, too.
    if (refused.length > 0 && found.events.some(({ act, doneAt }) => act === 'envelope' && doneAt >= attempt.createdAt)) return 'opened-before'
    if (refused.length > 0) return (await putBack(attempt, delivery, refused, 'Waiting')) ? 'put-back' : 'not-allowed'
    if (each.length === 0) contact = await contactOf(site, { account, proof: delivery.proof, proofExpiresAt: delivery.proofExpiresAt }, method)
  } catch (error) {
    if (error instanceof NotAllowed) return 'not-allowed'
    if (!(error instanceof ContactsUnavailable)) throw error
    logError('[delivery] an address could not be looked up for an envelope', error)
    return 'not-now'
  }
  if (!contact?.address) return 'no-address'
  await record(await db(), delivery, 'envelope', { by, method })
  return { name: contact.name, address: contact.address }
}
