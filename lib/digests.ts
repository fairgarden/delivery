import { randomBytes, randomUUID } from 'node:crypto'
import { and, desc, eq, gt, inArray, isNotNull, isNull, lte, min, notExists, notInArray, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { isPreview } from './config.ts'
import { db, TO_CHANGE } from './db.ts'
import type { Words } from './censor.ts'
import { moveTo, ofDelivery, ofThisOne, record, type Delivery } from './deliveries.ts'
import { writeDigest, type Digest, type Entry } from './digest-email.tsx'
import { DEFAULT_LANGUAGE } from './languages.ts'
import { logError } from './log.ts'
import { oftenOf, type Choices } from './often.ts'
import { choicesIn, goBy, heldFor, holdStillNow } from './preferences.ts'
import { attempts, deliveries, OWN_NAME } from './schema.ts'
import { BY_POST_DAYS, TO_MAIL_DAYS } from './send-at.ts'
import { digestOf } from './services.ts'
import { linesOf, paperDigestsOf, returnToOf } from './settings.ts'
import { onlySite, siteToDo, type Site } from './site.ts'

/**
 * Digests: what could wait, all together, as often as each person likes to
 * hear from the organization.
 *
 * What is held for somebody says when it is due (`held_until`). Whoever comes
 * by then, a schedule above all, writes one email of it, or one letter, and
 * that is a delivery like any other from there on: it is in the queue, says
 * what became of it, and is tried again. What is in it is as far along as it
 * is. One that nobody has written yet is still held, so nothing is lost by a
 * process that stops in the middle.
 */

/** Stands for the digest's own attempt in what is written, as many people's say the same. No app can know it: one that wrote it in a link of its own would be sent what stops somebody's news. */
const THIS_ONE = randomUUID()
const AT_ONCE = 4
const WORKS_FOR_MS = 60_000
/** How long until it looks again whether somebody was let go of, and how many times. */
const [LOOKS_AGAIN_MS, LOOKS_AGAIN] = [100, 50]

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

interface Known {
  site: Site
  name: string
  address: readonly string[]
  paper: boolean
}

const entryOf = ({ category, inShort, subject, text, fromName, createdAt, readBy }: Delivery, named: string): Entry => ({
  required: category === 'Required',
  title: inShort?.title ?? subject,
  summary: inShort?.summary,
  html: inShort?.html,
  url: inShort?.url ?? '',
  text: text ?? inShort?.summary ?? '',
  from: fromName ?? named,
  on: createdAt,
  readBy,
})

/** How often it comes, where that is one thing: from one group weekly and another monthly, a day may have both. */
const oneOftenOf = (choices: Choices, items: readonly Delivery[]): Digest['often'] => {
  const all = new Set(items.map((item) => oftenOf(choices, item)))
  const [one] = all
  return all.size === 1 && (one === 'Weekly' || one === 'Monthly') ? one : undefined
}

/** One person's, of whatever is due for them `now`, by the database's clock. `Busy` where something else has hold of them, which need not write a digest: it may save what they chose, or look at another email of theirs. */
const gatherFor = async ({ site, name, address, paper }: Known, account: string, now: Date, write: (digest: Digest) => Promise<Words>): Promise<'Gathered' | 'Nothing' | 'Busy'> =>
  (await db()).transaction(async (tx) => {
    const { tenant } = site
    if (!(await holdStillNow(tx, tenant, account))) return 'Busy'
    const due = (await heldFor(tx, tenant, account)).filter(({ delivery }) => delivery.heldUntil && delivery.heldUntil <= now && delivery.preview === isPreview())
    if (due.length === 0) return 'Nothing'
    // It is late, and some of it is over by now: news is left out, and what every member is to have says that it never went.
    const over = due.filter(({ delivery }) => delivery.expiresAt && delivery.expiresAt <= now)
    for (const { attempt, delivery } of over) await goBy(tx, attempt, delivery, delivery.category === 'Required' ? { go: 'now' } : { go: 'nowhere' })
    const items = due.flatMap((each) => (over.includes(each) ? [] : [each.delivery]))
    if (items.length === 0) return 'Gathered'

    const choices = await choicesIn(tx, tenant, account)
    const method = paper && choices.method === 'Mail' ? ('Mail' as const) : ('Email' as const)
    const [id, attemptId] = [randomBytes(10).toString('hex'), randomUUID()]
    const words = await write({
      name,
      address,
      entries: items.map((item) => entryOf(item, name)),
      often: oneOftenOf(choices, items),
      on: new Date(now.toISOString().slice(0, 10)),
      locale: DEFAULT_LANGUAGE,
      paper: method === 'Mail',
      chooseUrl: `${site.url}/preferences`,
      stopUrl: `${site.url}/preferences/stop/${THIS_ONE}`,
    })
    const own = (said: string) => said.replaceAll(THIS_ONE, attemptId)
    // The digest goes on what the app signed that is good for longest: there is nothing of this service's own that says where anybody is.
    const { proof = null, proofExpiresAt = null } = items.reduce<Partial<Delivery>>((best, item) => ((item.proofExpiresAt?.getTime() ?? 0) > (best.proofExpiresAt?.getTime() ?? 0) ? item : best), {})
    const digest = { tenant, id, recipientName: items.findLast(({ recipientName }) => recipientName)?.recipientName ?? null }
    await tx.insert(deliveries).values({
      ...digest,
      service: OWN_NAME,
      digest: digestOf(items.map((item) => item.id).join(' ')),
      account,
      proof,
      proofExpiresAt,
      mailbox: 'digest',
      subject: words.subject,
      html: own(words.html),
      text: words.text && own(words.text),
      files: [],
      censored: false,
      category: 'Digest',
      method,
      phase: 'Waiting',
      preview: isPreview(),
    })
    await tx.insert(attempts).values({ tenant, id: attemptId, deliveryId: id, method, phase: 'Waiting', bulk: true, nextTryAt: sql`now()` })
    await tx
      .update(deliveries)
      .set({ digestId: id, updatedAt: sql`now()` })
      .where(and(eq(deliveries.tenant, tenant), inArray(deliveries.id, items.map((item) => item.id))))
    await record(tx, { tenant, id }, 'gathered', { method })
    return 'Gathered'
  })

/** Write every digest that is due, on every site this deployment serves. Returns how many people had something due. */
export const gatherDue = async (site: Site | undefined, nameOf: (site: Site) => Promise<string>, { worksFor = WORKS_FOR_MS } = {}): Promise<number> => {
  const until = Date.now() + worksFor
  const database = await db()
  const knowns = new Map<string, Promise<Known | undefined>>()
  const knownOf = (tenant: string) => {
    if (!knowns.has(tenant)) {
      const at = siteToDo(site, tenant)
      knowns.set(
        tenant,
        at
          ? Promise.all([nameOf(at), returnToOf(tenant), paperDigestsOf(tenant)]).then(([name, back, paper]) => ({ site: at, name, address: back.address ? [...(back.name ? [back.name] : []), ...linesOf(back.address)] : [], paper }))
          : Promise.resolve(undefined)
      )
    }
    return knowns.get(tenant)!
  }
  // Most people's say the same as somebody else's: it is drawn once.
  const written = new Map<string, Promise<Words>>()
  const write = (digest: Digest) => {
    const key = digestOf(JSON.stringify(digest))
    if (!written.has(key)) {
      if (written.size > 200) written.clear()
      written.set(key, writeDigest(digest))
    }
    return written.get(key)!
  }

  // Of sites this deployment no longer serves: what is held there stays, and is in nobody's way.
  const strangers = new Set<string>()
  // Whose could not be written: the next to come by tries again, as what it was to have is held still.
  const failed = new Set<string>()
  const personOf = ({ tenant, account }: { tenant: string; account: string | null }) => `${tenant} ${account}`
  let [done, known, looks] = [0, 0, 0]
  while (Date.now() < until) {
    const due = await database
      .select({ tenant: deliveries.tenant, account: deliveries.account, now: sql<string>`now()` })
      .from(deliveries)
      .where(and(eq(deliveries.phase, 'Held'), isNull(deliveries.digestId), lte(deliveries.heldUntil, sql`now()`), ofThisOne(), ...(strangers.size > 0 ? [notInArray(deliveries.tenant, [...strangers])] : [])))
      .groupBy(deliveries.tenant, deliveries.account)
      .orderBy(min(deliveries.heldUntil))
      .limit(100)
    let [some, busy] = [0, 0]
    const line = due.filter((one) => !failed.has(personOf(one)))
    const works = async () => {
      for (let next = line.shift(); next && Date.now() < until; next = line.shift()) {
        const { tenant, account, now } = next
        try {
          const at = await knownOf(tenant)
          if (!at) strangers.add(tenant)
          else if (account) {
            const came = await gatherFor(at, account, new Date(now), write)
            if (came === 'Gathered') some += 1
            else if (came === 'Busy') busy += 1
          }
        } catch (error) {
          failed.add(personOf(next))
          logError('[delivery] a digest could not be written', error)
        }
      }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, works))
    done += some
    // Nobody is left, or only those something else has hold of. That is over in a moment, and need not have seen to what is due: so it looks again.
    if (some === 0 && strangers.size === known) {
      if (busy === 0 || looks === LOOKS_AGAIN) break
      looks += 1
      await pause(LOOKS_AGAIN_MS)
    }
    known = strangers.size
  }
  return done
}

const HOUR_MS = 60 * 60_000
const DAY_MS = 24 * HOUR_MS

/**
 * When something every member is to have waits no longer for the digest it is in:
 * a day before it is to be read, or five where the digest is a letter, which is
 * some days in the post; and a day before there is nothing left to look them up
 * with, as it could not go by itself after that. Not before that digest has had
 * its time, though: an hour for an email to go out, and two days for somebody to
 * print a letter and mail it, or half of what there is.
 */
export const waitsUntil = ({ readBy, proofExpiresAt }: { readBy: Date; proofExpiresAt: Date }, { method, createdAt }: Pick<Delivery, 'method' | 'createdAt'>): Date => {
  const [before, time] = method === 'Mail' ? [BY_POST_DAYS * DAY_MS, TO_MAIL_DAYS * DAY_MS] : [DAY_MS, HOUR_MS]
  const [written, over] = [createdAt.getTime(), proofExpiresAt.getTime()]
  return new Date(Math.max(Math.min(readBy.getTime() - before, over - DAY_MS), written + Math.min(time, (over - written) / 2)))
}

/**
 * Have what every member is to have go by itself, where the digest it is in has
 * not gone and would be too late: that is held up, or nobody has mailed it. It
 * goes by email, before anything else that is for many, and is in the digest all
 * the same, which is written. Not where that digest went once and came back, or
 * somebody has it go another way than it waited to: it is theirs to see to. Returns
 * how many went.
 */
export const letGoOfLate = async (): Promise<number> => {
  const database = await db()
  const only = onlySite()
  const digest = alias(deliveries, 'digest')
  const isWritten = and(eq(digest.tenant, deliveries.tenant), eq(digest.id, deliveries.digestId), eq(digest.phase, 'Waiting'))
  const wentBefore = database.select({ id: attempts.id }).from(attempts).where(and(eq(attempts.tenant, digest.tenant), eq(attempts.deliveryId, digest.id), or(eq(attempts.phase, 'Cancelled'), and(eq(attempts.phase, 'Failed'), isNotNull(attempts.sentOn)))))
  const within = (days: number) => new Date(Date.now() + days * DAY_MS)
  const some = await database
    .select({ tenant: deliveries.tenant, id: deliveries.id, readBy: deliveries.readBy, proofExpiresAt: deliveries.proofExpiresAt, digest: { tenant: digest.tenant, id: digest.id, method: digest.method, createdAt: digest.createdAt } })
    .from(deliveries)
    .innerJoin(digest, isWritten)
    .where(and(...(only === undefined ? [] : [eq(deliveries.tenant, only)]), notExists(wentBefore), eq(deliveries.category, 'Required'), eq(deliveries.phase, 'Held'), isNotNull(deliveries.digestId), gt(deliveries.proofExpiresAt, sql`now()`), or(lte(deliveries.readBy, within(BY_POST_DAYS)), lte(deliveries.proofExpiresAt, within(TO_MAIL_DAYS))), ofThisOne()))
    .orderBy(sql`least(${deliveries.readBy}, ${deliveries.proofExpiresAt})`)
    .limit(2_000)
  let done = 0
  for (const one of some.filter(({ readBy, proofExpiresAt, digest: its }) => readBy && proofExpiresAt && waitsUntil({ readBy, proofExpiresAt }, its) <= new Date())) {
    const went = await database.transaction(async (tx) => {
      // Going out this very moment, it is not late.
      const [its] = await tx.select({ phase: deliveries.phase }).from(deliveries).where(ofDelivery(one.digest)).for(TO_CHANGE)
      const [going] = await tx.select({ id: attempts.id }).from(attempts).where(and(eq(attempts.tenant, one.tenant), eq(attempts.deliveryId, one.digest.id), eq(attempts.phase, 'Sending'))).limit(1)
      if (its?.phase !== 'Waiting' || going) return false
      const [delivery] = await tx.select().from(deliveries).where(ofDelivery(one)).for(TO_CHANGE)
      if (delivery?.phase !== 'Held' || delivery.digestId !== one.digest.id) return false
      const [attempt] = await tx.select().from(attempts).where(and(eq(attempts.tenant, one.tenant), eq(attempts.deliveryId, one.id))).orderBy(desc(attempts.createdAt)).limit(1).for(TO_CHANGE)
      await moveTo(tx, attempt, { phase: 'Cancelled' })
      // Another attempt, as one that somebody has sent again: how they like to hear from the organization has had its say.
      await tx.insert(attempts).values({ tenant: one.tenant, id: randomUUID(), deliveryId: one.id, method: 'Email', phase: 'Waiting', bulk: attempt.bulk, nextTryAt: one.digest.createdAt })
      await tx.update(deliveries).set({ phase: 'Waiting', reason: null, method: 'Email', digestId: null, heldUntil: null, updatedAt: sql`now()` }).where(ofDelivery(one))
      await record(tx, one, 'by_itself', { method: 'Email' })
      return true
    })
    if (went) done += 1
  }
  return done
}
