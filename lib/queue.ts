import { and, count, eq, inArray, isNotNull, not, sql, type SQL } from 'drizzle-orm'
import { answerTo, writerAt } from './addresses.ts'
import { withChoices } from './at-its-foot.ts'
import { getConfig, isPreview } from './config.ts'
import { ContactsUnavailable, contactOf, NotAllowed, type Contact } from './contacts.ts'
import { db, TO_CHANGE } from './db.ts'
import { filesUnder, inFull, isForALetter, isPaper, letterInstead, moveTo, ofAttempt, ofDelivery, record, sentToMark, today, whole, type Attempt, type Delivery } from './deliveries.ts'
import { carrierAt, NotSent, patternAt, sendEmail, type Provider } from './email.ts'
import { filesOf } from './files.ts'
import { endTurn, heldAmong, hold, keepTurn, letThrough, placeInLine, slowDown, takeTurn } from './gates.ts'
import { logError } from './log.ts'
import { DEFAULT_LANGUAGE } from './languages.ts'
import { withDot } from './opens.ts'
import { isForPaper, isLeftToThem, isUnwanted } from './preferences.ts'
import { proofsIn, putBack } from './put-back.ts'
import { attempts, deliveries, mailings, OWN_NAME, type Act, type HeldFor } from './schema.ts'
import { servicesOf } from './services.ts'
import { isDomestic } from './settings.ts'
import { onlySite, siteToDo, type Site } from './site.ts'
import { stopUrl } from './unsubscribe.ts'

/**
 * The queue. Postgres is all there is of it: whatever has a `next_try_at` is
 * still to go, and is taken by whoever finds it due, one process each. No
 * process has to remember any of it, so one that stops in the middle loses
 * nothing: what it had taken is due again some minutes later.
 *
 * What is for one person is gone at as it comes, while the app waits. The rest,
 * and whatever did not go, is worked through by whoever comes next: a schedule
 * that calls every few minutes, above all, and anybody who opens a page or
 * sends something in between.
 *
 * What has a time to go at is taken up twice. As it comes, whoever gets it on
 * paper has a letter to be printed, and what can go nowhere fails while there is
 * time to do something about that; an email is due again at its time, and goes
 * then. By the database's clock alone, as every process has that one.
 *
 * An email fails for what is wrong with it, or with its address. That its
 * provider has had enough for a day, or turns the account away, is nothing it
 * can help: they all wait then, uncounted, until something gets through again.
 */

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
/** How long until an email that nobody answered for is tried again, by how often it has been: for three days, near enough. */
const AGAIN_AFTER_MS = [5_000, MINUTE_MS, 5 * MINUTE_MS, 30 * MINUTE_MS, 2 * HOUR_MS, 6 * HOUR_MS, 12 * HOUR_MS, 24 * HOUR_MS, 24 * HOUR_MS]
/** After so many of those, which is a day at most, what every member is to have goes in a letter to somebody whose address alone doesn't take it: everybody's days can count from when the last of them had it. */
const MOST_BEFORE_A_LETTER = 7
/** What somebody took and never said what came of: longer than any one of them can take. */
const GIVEN_UP_AFTER = '3 minutes'
/** How long nobody tries, by what is wrong. Amazon has it that a quota is asked after every ten minutes. */
const HELD_FOR_MS: Record<HeldFor, number> = { Quota: 10 * MINUTE_MS, Account: 5 * MINUTE_MS, Domain: 5 * MINUTE_MS, Away: 30_000, Contacts: 30_000 }
/** Longer than this in line, and it is somebody else's to take up. */
const LONGEST_IN_LINE_MS = 20_000

/** Less than the five minutes a function has, by more than the last of them can take: to be looked up, to wait in line, and to be sent. */
export const WORKS_FOR_MS = 3 * MINUTE_MS
/** What is due within this is waited for, rather than left to the next time around. */
const WAITS_FOR_MS = 75_000
const LOOKS_UP_EVERY_MS = 1_000
const AT_ONCE = 8

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const domainOf = (address: string) => address.slice(address.lastIndexOf('@') + 1).toLowerCase()
/** What nothing gets through, by name: a preview's are its own, as it may have the site's database with other keys to its provider. How fast they go is for both of them, as a provider counts them together. */
const apart = (name: string) => `${isPreview() ? 'preview ' : ''}${name}`
const contactsAt = (tenant: string) => apart(`contacts ${tenant}`)
const carrierNamed = (carrier: Provider | 'none') => apart(carrier)
const domainAt = (carrier: Provider, address: string) => apart(`${carrier} ${domainOf(address)}`)

/** How long the database may be away before what went is taken not to have: less than what is left of whoever has it. */
const INSISTS_FOR_MS = 45_000

/** Have it written down, whatever else is at the same rows, and once the database is there again: an email that went, and is not said to have, goes again. */
const insist = async (write: () => Promise<void>): Promise<void> => {
  const until = Date.now() + INSISTS_FOR_MS
  for (let wait = 150; ; wait = Math.min(2 * wait, 5_000)) {
    try {
      return await write()
    } catch (error) {
      if (Date.now() + wait > until) throw error
      await pause(wait)
    }
  }
}

/** Write down what came of an attempt. Not where that is settled, or somebody else has taken it up since this one was given up on: only that it went is said all the same, as it did. */
const moved = async (attempt: Attempt, delivery: Delivery, to: Parameters<typeof moveTo>[2], act?: Act): Promise<void> =>
  (await db()).transaction(async (tx) => {
    await tx.select({ id: deliveries.id }).from(deliveries).where(ofDelivery(delivery)).for(TO_CHANGE)
    const [now] = await tx.select({ phase: attempts.phase, tries: attempts.tries }).from(attempts).where(ofAttempt(attempt)).for(TO_CHANGE)
    const isMine = now?.phase === 'Sending' && now.tries === attempt.tries
    if (!isMine && !(to.phase === 'Sent' && (now?.phase === 'Sending' || now?.phase === 'Waiting'))) return
    await moveTo(tx, attempt, to)
    if (act) await record(tx, delivery, act, { method: attempt.method })
    if (to.phase === 'Failed') await letterInstead(tx, delivery, { method: attempt.method, reason: to.reason })
  })

/** Put down what did not go, for a reason that may pass: it is taken up again later each time, and given up on after some days; or sooner, where it is only `theirs` that is in the way, and it is for a letter then. Whether they have an address for one is found out with that: with none, somebody here sees to it, and nobody else waits for them. */
const again = (attempt: Attempt, delivery: Delivery, { theirs = false }: { theirs?: boolean } = {}): Promise<void> => {
  const wait = theirs && attempt.tries >= MOST_BEFORE_A_LETTER && isForALetter(delivery) ? undefined : AGAIN_AFTER_MS[attempt.tries]
  const tries = attempt.tries + 1
  return wait === undefined ? moved(attempt, delivery, { phase: 'Failed', reason: 'NotReached', tries }, 'failed') : moved(attempt, delivery, { phase: 'Waiting', tries, nextTryAt: new Date(Date.now() + wait) })
}

/** One go at an attempt: where it is to go, and, for an email, sending it there, unless it is `early`. One that is `wanted` now goes even where the rest wait, and finds out whether they still have to. */
const goAt = async (site: Site, siteName: string, { attempt, delivery, early }: Taken, wanted: boolean): Promise<void | 'PutBack'> => {
  const { tenant } = site
  const database = await db()
  const is = (to: Parameters<typeof moveTo>[2], act?: Act) => moved(attempt, delivery, to, act)
  /** Somebody is there waiting for it, with nothing else to do: a code, sent as they asked for it. */
  const isAwaited = wanted && !early && delivery.censored && delivery.category === 'AtOnce'
  /** It is no fault of its own. But a code that does not go within a minute is said not to have gone, for its app to tell them so, and is not sent after that. */
  const later = (ms: number) => (isAwaited && ms > MINUTE_MS ? is({ phase: 'Failed', reason: 'NotReached' }, 'failed') : is({ phase: 'Waiting', nextTryAt: new Date(Date.now() + ms) }))

  if (delivery.expiresAt && delivery.expiresAt.getTime() <= Date.now()) return is({ phase: 'Failed', reason: 'Expired' }, 'failed')

  // Taken so often, and never once put down: it is what stops whoever has it.
  if (attempt.tries > AGAIN_AFTER_MS.length) return is({ phase: 'Failed', reason: 'NotReached' }, 'failed')

  const contactsHeld = await heldAmong([contactsAt(tenant)])
  /** Where they are, as the id service has it, or why that is not to be had. Their name is written down, and nothing else. */
  const look = async (account: string, { proof, proofExpiresAt }: Pick<Delivery, 'proof' | 'proofExpiresAt'> = delivery): Promise<Contact | 'NoAccount' | 'NotAllowed' | 'Unavailable'> => {
    try {
      const contact = await contactOf(site, { account, proof, proofExpiresAt }, attempt.method)
      if (contactsHeld.length > 0) await letThrough([contactsAt(tenant)])
      if (contact) await database.update(deliveries).set({ recipientName: contact.name }).where(ofDelivery(delivery))
      return contact ?? 'NoAccount'
    } catch (error) {
      if (error instanceof NotAllowed) return 'NotAllowed'
      if (!(error instanceof ContactsUnavailable)) throw error
      logError(`[delivery] ${delivery.id} from ${delivery.service} waits for the id service`, error)
      await hold(contactsAt(tenant), 'Contacts', HELD_FOR_MS.Contacts)
      return 'Unavailable'
    }
  }
  if (early && delivery.sendAt) {
    const { account, sendAt } = delivery
    const [untilAsked, untilItGoes] = [Math.max(0, ...contactsHeld.map(({ forMs }) => forMs)), sendAt.getTime() - Date.now()]
    if (account && untilAsked > 0 && !wanted) return later(Math.min(untilAsked, untilItGoes))
    const found = account ? await look(account) : undefined
    // It is no fault of its own, and there is time: it is asked again, uncounted, until it is due.
    if (found === 'Unavailable') return later(Math.min(HELD_FOR_MS.Contacts, untilItGoes))
    if (found === 'NoAccount' || found === 'NotAllowed') return is({ phase: 'Failed', reason: found }, 'failed')
    if (await isLeftToThem(attempt, delivery, { early })) return
    // Unless a digest on paper brings it, which is asked about once more as it is due.
    if (account && !found?.email && !(await isForPaper(attempt, delivery))) return is({ phase: 'Failed', reason: 'NoAddress' }, 'failed')
    return is({ phase: 'Waiting', nextTryAt: sendAt })
  }

  // Whether its app may write to them at all is found out as it comes, and not when their digest is due. Where that cannot be asked now, the digest asks. Not of what they turned off: they are shown who had something sent to them, and nothing was.
  let known: Contact | 'NoAccount' | 'NotAllowed' | 'Unavailable' | undefined
  if (delivery.account && delivery.recipientName === null && (delivery.category === 'CanWait' || delivery.category === 'Required') && contactsHeld.every(({ forMs }) => forMs === 0) && !(await isUnwanted(delivery))) known = await look(delivery.account)
  if (known === 'NoAccount' || known === 'NotAllowed') return is({ phase: 'Failed', reason: known }, 'failed')
  // News waits for whoever would rather have it all together, and is not sent to whoever would rather not.
  if (await isLeftToThem(attempt, delivery)) return

  const [carrier, pattern] = [carrierAt(site), patternAt(site)]
  const from = pattern && writerAt(pattern, tenant, delivery, siteName)
  const paper = isPaper(attempt.method)
  // Nothing is set up to send it with, or it has nobody to be from: its turn comes once somebody has seen to that.
  if (!paper && (!carrier || !from)) return later(HELD_FOR_MS.Account)
  const ways = paper || !carrier || !from ? [] : [carrierNamed(carrier), domainAt(carrier, from.address)]
  const held = [...(await heldAmong(ways)), ...(delivery.account ? contactsHeld : [])]
  const still = Math.max(0, ...held.map(({ forMs }) => forMs))
  if (still > 0 && !wanted) return later(still)

  let { email } = attempt
  let address: Contact['address']
  if (delivery.account) {
    if (delivery.category === 'Digest') {
      // Several apps' in one, and the documents may no longer let one of them write: the rest is not to be lost with that, nor that to go along with the rest.
      const refused: string[] = []
      for (const { service, ...proven } of await proofsIn(delivery)) {
        const found = await look(delivery.account, proven)
        if (found === 'Unavailable') return again(attempt, delivery)
        if (found === 'NotAllowed') refused.push(service)
        else known ??= found
      }
      // One that cannot be taken apart does not go either: it has words in it that are not to be said. Where another process has it by now, this changes nothing.
      if (refused.length > 0) return (await putBack(attempt, delivery, refused)) ? 'PutBack' : is({ phase: 'Failed', reason: 'NotAllowed' }, 'failed')
    }
    known ??= await look(delivery.account)
    if (known === 'Unavailable') return again(attempt, delivery)
    if (known === 'NoAccount' || known === 'NotAllowed') return is({ phase: 'Failed', reason: known }, 'failed')
    email = known.email ?? null
    address = known.address
  }
  if (paper) {
    // Something can be handed to somebody wherever they are: only the post needs an address.
    if (!address && attempt.method !== 'InPerson') return is({ phase: 'Failed', reason: 'NoAddress' }, 'failed')
    // From here on it is a person's to do, and where it goes is looked up again for the envelope.
    return is({ phase: 'Waiting', abroad: address ? !isDomestic(address) : null, tries: attempt.tries + 1 })
  }
  if (!email) return is({ phase: 'Failed', reason: 'NoAddress' }, 'failed')
  const own = await inFull(delivery)
  if (!own) return is({ phase: 'Failed', reason: 'Unreadable' }, 'failed')
  const words = delivery.category === 'CanWait' ? await withChoices(own, site, attempt.id, DEFAULT_LANGUAGE) : own
  const files = await filesOf(tenant, filesUnder(delivery), delivery.files)

  if (carrier !== 'mock') {
    const { isTaken, waitMs } = await placeInLine(carrier!, getConfig().email.perSecond, LONGEST_IN_LINE_MS)
    if (!isTaken) return later(waitMs)
    await pause(waitMs)
  }
  try {
    const sent = await sendEmail(site, {
      id: attempt.id,
      from: from!,
      to: email,
      replyTo: answerTo(pattern!, tenant, delivery, siteName, delivery.id),
      files,
      ...words,
      unsubscribe: words.unsubscribe ?? stopUrl(site, delivery, attempt.id),
      html: delivery.trackOpens ? withDot(words.html, site, attempt.id) : words.html,
    })
    await insist(() => is({ phase: 'Sent', sentTo: delivery.account ? sentToMark(tenant, email) : null, ...sent, tries: attempt.tries + 1, sentOn: today() }, 'sent'))
    await letThrough(held.flatMap(({ name }) => (ways.includes(name) ? [name] : [])))
  } catch (error) {
    if (!(error instanceof NotSent)) throw error
    logError(`[delivery] ${delivery.id} from ${delivery.service} was not sent`, error)
    const { why, forMs } = error
    if (why === 'Refused') return is({ phase: 'Failed', reason: 'Refused', tries: attempt.tries + 1 }, 'failed')
    if (why === 'NoInbox') return is({ phase: 'Failed', reason: 'Bounced', tries: attempt.tries + 1 }, 'failed')
    if (why === 'Rate') {
      await slowDown(carrier!, forMs ?? 2_000)
      return later(forMs ?? 2_000)
    }
    if (why === 'NotNow') return again(attempt, delivery, { theirs: true })
    const wait = Math.max(forMs ?? 0, HELD_FOR_MS[why])
    await hold(why === 'Domain' ? ways[1] : ways[0], why, wait)
    // No answer may be to this one alone, which is not tried for ever, nor before every other. Where nothing has got through since the last time either, whoever waits for a code is told.
    if (why === 'Away' && !(isAwaited && held.some(({ name }) => ways.includes(name)))) return again(attempt, delivery)
    return later(isAwaited ? Math.max(wait, HELD_FOR_MS.Account) : wait)
  }
}

/**
 * What is this deployment's to send. Another may keep what is its own in the
 * same database, for a site this one does not serve, or as a preview of the same
 * one: that is not to be taken, put off, or waited for. Least of all by a
 * preview, whose email goes to nobody.
 */
const ofOurs = (): SQL => {
  const only = onlySite()
  const isOurs = sql`(select preview from ${deliveries} where ${deliveries.tenant} = ${attempts.tenant} and ${deliveries.id} = ${attempts.deliveryId}) = ${isPreview()}`
  return only === undefined ? isOurs : sql`${attempts.tenant} = ${only} and ${isOurs}`
}

/** Whether something is an email that waits for its time. */
const isBeforeItsTime = sql<boolean>`(${attempts.method} = 'Email' and coalesce((select send_at from ${deliveries} where ${deliveries.tenant} = ${attempts.tenant} and ${deliveries.id} = ${attempts.deliveryId}) > now(), false))`

interface Taken {
  attempt: Attempt
  delivery: Delivery
  /** Whether it was before its time as it was taken up: then it does not go, however long this takes. */
  early: boolean
}

/** The next that is due, for whoever asks first: what is for one person before what is for many. Without `email`, only what is not to be sent now. One that was taken before, and never put down, has been tried once more. */
const take = async ({ email = true, only }: { email?: boolean; only?: Pick<Delivery, 'tenant' | 'id'> } = {}): Promise<Taken | undefined> => {
  const database = await db()
  const {
    rows: [one],
  } = await database.execute<{ tenant: string; id: string; early: boolean }>(sql`
    with due as materialized (
      select tenant, id from ${attempts}
      where next_try_at <= now() and phase in ('Waiting', 'Sending')
        ${email ? sql`` : sql`and (method <> 'Email' or ${isBeforeItsTime})`}
        ${only ? sql`and tenant = ${only.tenant} and delivery_id = ${only.id}` : sql``}
        and ${ofOurs()}
      order by bulk, next_try_at limit 1 for update skip locked
    )
    update ${attempts} set phase = 'Sending', next_try_at = now() + ${GIVEN_UP_AFTER}::interval, updated_at = now(),
      tries = tries + case when phase = 'Sending' then 1 else 0 end
    from due where ${attempts.tenant} = due.tenant and ${attempts.id} = due.id
    returning ${attempts.tenant} as tenant, ${attempts.id} as id, ${isBeforeItsTime} as early`)
  if (!one) return undefined
  const [{ attempt, delivery, mailing, early }] = await database
    .select({ attempt: attempts, delivery: deliveries, mailing: mailings, early: isBeforeItsTime })
    .from(attempts)
    .innerJoin(deliveries, and(eq(deliveries.tenant, attempts.tenant), eq(deliveries.id, attempts.deliveryId)))
    .leftJoin(mailings, and(eq(mailings.tenant, deliveries.tenant), eq(mailings.id, deliveries.mailingId)))
    .where(ofAttempt(one))
  // Or since: it was given another time just as it was due.
  return { attempt, delivery: whole(delivery, mailing), early: one.early || early }
}

const seeTo = async (site: Site, siteName: string, taken: Taken, wanted = false): Promise<void | 'PutBack'> => {
  const { attempt, delivery } = taken
  try {
    return await goAt(site, siteName, taken, wanted)
  } catch (error) {
    logError(`[delivery] ${attempt.deliveryId} could not be seen to`, error)
    // Its files could not be read, say. Where not even that can be written down, its turn comes again all the same: see GIVEN_UP_AFTER.
    await again(attempt, delivery).catch((error: unknown) => logError(`[delivery] ${attempt.deliveryId} could not be put down`, error))
  }
}

/** One delivery, now, while whoever asked for it waits. */
export const sendNow = async (site: Site, siteName: string, id: string): Promise<void> => {
  const taken = await take({ only: { tenant: site.tenant, id } })
  if (taken) await seeTo(site, siteName, taken, true)
}

/** How long until something is due, in milliseconds. Undefined where nothing ever is. */
const nextIn = async (carrier: Provider | 'none'): Promise<number | undefined> => {
  const { rows } = await (await db()).execute<{ wait: string | null }>(sql`
    select extract(epoch from (min(next_try_at) - now())) * 1000 as wait from ${attempts} where next_try_at is not null and phase in ('Waiting', 'Sending') and ${ofOurs()}`)
  if (rows[0]?.wait == null) return undefined
  const [held] = await heldAmong([carrierNamed(carrier)])
  return Math.max(0, Number(rows[0].wait), held?.forMs ?? 0)
}

/**
 * Work through whatever is due, on every site this deployment serves, until
 * there is no more or there is no more time: then the rest is there for whoever
 * comes next. Returns how many it took up; none, where somebody else is at it.
 * `whenPutBack` is done as soon as a digest was taken apart: the rest of it is
 * due again, to be put together once more, and what comes of that goes as well.
 */
export const workThrough = async (site: Site | undefined, nameOf: (site: Site) => Promise<string>, { worksFor = WORKS_FOR_MS, waitsFor = WAITS_FOR_MS, whenPutBack = async () => {} }: { worksFor?: number; waitsFor?: number; whenPutBack?: () => Promise<unknown> } = {}): Promise<number> => {
  const until = Date.now() + worksFor
  const carrier = carrierAt(site) ?? 'none'
  const sites = new Map<string, Promise<{ site: Site; name: string } | undefined>>()
  const siteOf = (tenant: string) => {
    if (!sites.has(tenant)) {
      const other = siteToDo(site, tenant)
      sites.set(tenant, other ? nameOf(other).then((name) => ({ site: other, name })) : Promise.resolve(undefined))
    }
    return sites.get(tenant)!
  }
  /** Whether something is due soon enough to be waited for, in the time there is. */
  const isWaitedFor = (wait: number | undefined): wait is number => wait !== undefined && wait <= waitsFor && Date.now() + wait <= until
  let done = 0
  // Somebody else's came while this one was finishing, and they left it to whoever had the turn: so it is asked for once more.
  while (Date.now() < until && (await nextIn(carrier)) !== undefined && (await takeTurn())) {
    const going = new Set<Promise<void>>()
    let keptAt = Date.now()
    try {
      while (Date.now() < until) {
        if (Date.now() - keptAt > 15_000) {
          await keepTurn()
          keptAt = Date.now()
        }
        if (going.size >= AT_ONCE) await Promise.race(going)
        const [held] = await heldAmong([carrierNamed(carrier)])
        const taken = await take({ email: !held || held.forMs === 0 })
        if (taken) {
          done += 1
          const at = await siteOf(taken.attempt.tenant)
          // Of no site there could be: it is there still, for whoever wonders.
          if (!at) continue
          const one: Promise<void> = seeTo(at.site, at.name, taken)
            .then(async (came) => void (came === 'PutBack' && (await whenPutBack())))
            .catch((error: unknown) => logError('[delivery] the rest of a digest that was taken apart could not be seen to', error))
            .finally(() => going.delete(one))
          going.add(one)
          continue
        }
        // Looking up now and then: whoever came with something new left it to this one, which has the turn.
        if (going.size > 0) {
          await Promise.race([...going, pause(LOOKS_UP_EVERY_MS)])
          continue
        }
        const wait = await nextIn(carrier)
        if (!isWaitedFor(wait)) break
        await pause(Math.min(wait + 20, LOOKS_UP_EVERY_MS))
      }
      await Promise.all(going)
    } finally {
      await endTurn()
    }
    if (!isWaitedFor(await nextIn(carrier))) break
  }
  return done
}

/** Longer than this without an answer is more than a hiccup. */
const HICCUP_MS = 10 * MINUTE_MS

/** What keeps a site's email from going out, for whoever looks after it, and how many wait for that. */
export const heldUp = async (site: Site): Promise<{ why: HeldFor; waiting: number } | undefined> => {
  const [carrier, pattern] = [carrierAt(site), patternAt(site)]
  if (!carrier || !pattern) return undefined
  // And its own, for the digests.
  const domains = [...servicesOf(site).map(({ name }) => name), OWN_NAME].map((name) => domainAt(carrier, writerAt(pattern, site.tenant, { service: name, fromName: null, mailbox: null }, '').address))
  const held = (await heldAmong([carrierNamed(carrier), ...new Set(domains), contactsAt(site.tenant)])).filter(({ why, sinceMs }) => (why !== 'Away' && why !== 'Contacts') || sinceMs > HICCUP_MS)
  if (held.length === 0) return undefined
  const [{ waiting }] = await (await db())
    .select({ waiting: count() })
    .from(attempts)
    .where(and(eq(attempts.tenant, site.tenant), isNotNull(attempts.nextTryAt), inArray(attempts.phase, ['Waiting', 'Sending']), not(isBeforeItsTime), ofOurs()))
  return waiting > 0 ? { why: held[0].why, waiting } : undefined
}
