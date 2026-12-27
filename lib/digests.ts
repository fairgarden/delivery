import { randomBytes, randomUUID } from 'node:crypto'
import { and, eq, inArray, isNull, lte, min, notInArray, sql } from 'drizzle-orm'
import { db } from './db.ts'
import type { Words } from './censor.ts'
import { record, type Delivery } from './deliveries.ts'
import { writeDigest, type Digest, type Entry } from './digest-email.tsx'
import { DEFAULT_LANGUAGE } from './languages.ts'
import { logError } from './log.ts'
import { oftenFrom, type Choices } from './often.ts'
import { choicesIn, goBy, heldFor, holdStillNow } from './preferences.ts'
import { attempts, deliveries, OWN_NAME } from './schema.ts'
import { digestOf } from './services.ts'
import { linesOf, paperDigestsOf, returnToOf } from './settings.ts'
import { siteToDo, type Site } from './site.ts'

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
const oftenOf = (choices: Choices, items: readonly Delivery[]): Digest['often'] => {
  const all = new Set(items.map(({ fromName }) => oftenFrom(choices, fromName)))
  const [one] = all
  return all.size === 1 && (one === 'Weekly' || one === 'Monthly') ? one : undefined
}

/** One person's, of whatever is due for them. False where somebody else is at it, or nothing is. */
const gatherFor = async ({ site, name, address, paper }: Known, account: string, write: (digest: Digest) => Promise<Words>): Promise<boolean> =>
  (await db()).transaction(async (tx) => {
    const { tenant } = site
    if (!(await holdStillNow(tx, tenant, account))) return false
    const now = new Date()
    const due = (await heldFor(tx, tenant, account)).filter(({ delivery }) => delivery.heldUntil && delivery.heldUntil <= now)
    if (due.length === 0) return false
    // It is late, and some of it is over by now: news is left out, and what every member is to have says that it never went.
    const over = due.filter(({ delivery }) => delivery.expiresAt && delivery.expiresAt <= now)
    for (const { attempt, delivery } of over) await goBy(tx, attempt, delivery, delivery.category === 'Required' ? { go: 'now' } : { go: 'nowhere' })
    const items = due.flatMap((each) => (over.includes(each) ? [] : [each.delivery]))
    if (items.length === 0) return true

    const choices = await choicesIn(tx, tenant, account)
    const method = paper && choices.method === 'Mail' ? ('Mail' as const) : ('Email' as const)
    const [id, attemptId] = [randomBytes(10).toString('hex'), randomUUID()]
    const words = await write({
      name,
      address,
      entries: items.map((item) => entryOf(item, name)),
      often: oftenOf(choices, items),
      on: new Date(now.toISOString().slice(0, 10)),
      locale: DEFAULT_LANGUAGE,
      paper: method === 'Mail',
      chooseUrl: `${site.url}/preferences`,
      stopUrl: `${site.url}/preferences/stop/${THIS_ONE}`,
    })
    const own = (said: string) => said.replaceAll(THIS_ONE, attemptId)
    const digest = { tenant, id, recipientName: items.findLast(({ recipientName }) => recipientName)?.recipientName ?? null }
    await tx.insert(deliveries).values({
      ...digest,
      service: OWN_NAME,
      digest: digestOf(items.map((item) => item.id).join(' ')),
      account,
      mailbox: 'digest',
      subject: words.subject,
      html: own(words.html),
      text: words.text && own(words.text),
      files: [],
      censored: false,
      category: 'Digest',
      method,
      phase: 'Waiting',
    })
    await tx.insert(attempts).values({ tenant, id: attemptId, deliveryId: id, method, phase: 'Waiting', bulk: true, nextTryAt: sql`now()` })
    await tx
      .update(deliveries)
      .set({ digestId: id, updatedAt: sql`now()` })
      .where(and(eq(deliveries.tenant, tenant), inArray(deliveries.id, items.map((item) => item.id))))
    await record(tx, { tenant, id }, 'gathered', { method })
    return true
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
  let [done, known] = [0, 0]
  while (Date.now() < until) {
    const due = await database
      .select({ tenant: deliveries.tenant, account: deliveries.account })
      .from(deliveries)
      .where(and(eq(deliveries.phase, 'Held'), isNull(deliveries.digestId), lte(deliveries.heldUntil, sql`now()`), ...(strangers.size > 0 ? [notInArray(deliveries.tenant, [...strangers])] : [])))
      .groupBy(deliveries.tenant, deliveries.account)
      .orderBy(min(deliveries.heldUntil))
      .limit(100)
    let some = 0
    const line = [...due]
    const works = async () => {
      for (let next = line.shift(); next && Date.now() < until; next = line.shift()) {
        const { tenant, account } = next
        try {
          const at = await knownOf(tenant)
          if (!at) strangers.add(tenant)
          else if (account && (await gatherFor(at, account, write))) some += 1
        } catch (error) {
          // The next to come by tries again: what it was to have is held still.
          logError('[delivery] a digest could not be written', error)
        }
      }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, works))
    done += some
    // Nobody left, or only those somebody else is at.
    if (some === 0 && strangers.size === known) break
    known = strangers.size
  }
  return done
}
