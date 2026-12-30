import { and, eq } from 'drizzle-orm'
import { canLookUp } from './contacts.ts'
import { db, TO_CHANGE } from './db.ts'
import { moveTo, ofDelivery, record, type Attempt, type Delivery } from './deliveries.ts'
import { attempts, deliveries } from './schema.ts'

/**
 * Taking a digest apart that has yet to go, as one of the apps in it may not
 * write to people: the organization's documents changed since, say. Its own
 * fails, and what the others wrote is held again as it was, for another digest
 * without that.
 */

/** What each app in a digest signed, the one of them that is good for longest. Not one that has run out: whether that app may was found out as it came. */
export const proofsIn = async ({ tenant, id }: Pick<Delivery, 'tenant' | 'id'>): Promise<(Pick<Delivery, 'service'> & { proof: string; proofExpiresAt: Date })[]> => {
  const items = await (await db())
    .select({ service: deliveries.service, proof: deliveries.proof, proofExpiresAt: deliveries.proofExpiresAt })
    .from(deliveries)
    .where(and(eq(deliveries.tenant, tenant), eq(deliveries.digestId, id), eq(deliveries.phase, 'Held')))
  const best = new Map<string, { service: string; proof: string; proofExpiresAt: Date }>()
  for (const { service, proof, proofExpiresAt } of items) {
    if (!proof || !proofExpiresAt || !canLookUp({ proof, proofExpiresAt })) continue
    const other = best.get(service)
    if (!other || proofExpiresAt > other.proofExpiresAt) best.set(service, { service, proof, proofExpiresAt })
  }
  return [...best.values()].sort((one, other) => other.proofExpiresAt.getTime() - one.proofExpiresAt.getTime())
}

/**
 * Have what these apps wrote fail, and the rest go in another digest. A digest
 * that did not arrive and was sent again can be taken apart as well, as nobody
 * has it. False, with nothing changed, where this one is somebody else's to see
 * to by now, or they have had it: it is not to go like this all the same.
 * `phase` is where whoever asks left it: a letter waits for a person.
 */
export const putBack = async (attempt: Attempt, digest: Delivery, refused: readonly string[], phase: 'Sending' | 'Waiting' = 'Sending'): Promise<boolean> =>
  (await db()).transaction(async (tx) => {
    const { tenant, id } = digest
    // For good, unlike any other row here: it goes in the end.
    await tx.select({ id: deliveries.id }).from(deliveries).where(ofDelivery(digest)).for('update')
    const tried = await tx.select({ id: attempts.id, phase: attempts.phase, tries: attempts.tries }).from(attempts).where(and(eq(attempts.tenant, tenant), eq(attempts.deliveryId, id))).orderBy(attempts.id).for(TO_CHANGE)
    const ours = tried.find((one) => one.id === attempt.id)
    if (ours?.phase !== phase || ours.tries !== attempt.tries) return false
    if (tried.some((one) => one !== ours && one.phase !== 'Cancelled' && one.phase !== 'Failed')) return false
    const items = await tx
      .select({ attempt: attempts, delivery: { tenant: deliveries.tenant, id: deliveries.id, service: deliveries.service } })
      .from(deliveries)
      .innerJoin(attempts, and(eq(attempts.tenant, deliveries.tenant), eq(attempts.deliveryId, deliveries.id), eq(attempts.phase, 'Held')))
      .where(and(eq(deliveries.tenant, tenant), eq(deliveries.digestId, id), eq(deliveries.phase, 'Held')))
      .orderBy(deliveries.id)
      .for(TO_CHANGE, { of: [deliveries, attempts] })
    for (const item of items) {
      const mayNot = refused.includes(item.delivery.service)
      // Each is due as it was, and goes in the next that is written.
      await tx.update(deliveries).set({ digestId: null, ...(mayNot ? { heldUntil: null } : {}) }).where(ofDelivery(item.delivery))
      if (!mayNot) continue
      await moveTo(tx, item.attempt, { phase: 'Failed', reason: 'NotAllowed' })
      await record(tx, item.delivery, 'failed', { method: item.attempt.method })
    }
    // Nobody has it, and it says what is not to be said: its attempts go with it.
    await tx.delete(deliveries).where(ofDelivery(digest))
    return true
  })
