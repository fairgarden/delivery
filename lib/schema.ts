import { gunzipSync, gzipSync } from 'node:zlib'
import { sql } from 'drizzle-orm'
import { deliveredPolicyTable, revisionTable } from '@fairgarden/policy/drizzle'
import { bigint, boolean, check, customType, date, foreignKey, index, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, type AnyPgColumn } from 'drizzle-orm/pg-core'

/**
 * The delivery database. `pnpm db:generate` writes the next migration into
 * drizzle/ from this. Tables are prefixed `delivery_` so this can share a
 * database with the other services. Free of other imports but types:
 * drizzle-kit loads it on its own.
 *
 * Every row belongs to a tenant: the hostname of the site it was made on. It
 * leads every primary key and every index that finds a tenant's rows, so one
 * tenant's lookups never touch another's.
 *
 * A `delivery` is what an app has for somebody: the words, and how they are to
 * reach them. Each time it is sent, or somebody sets out with it, is an
 * `attempt`: an email that bounced and was then mailed is one delivery with two.
 *
 * The attempts are the queue, too. One with a `next_try_at` is due then, and
 * whichever process gets to it first takes it; nothing that is still to be sent
 * is known anywhere else. See `queue.ts`.
 */

/** The tenant a row belongs to: its site's hostname, lowercase. */
const tenant = () => text('tenant').notNull()
const at = (name: string) => timestamp(name, { withTimezone: true })
const createdAt = () => at('created_at').notNull().defaultNow()

/**
 * HTML, compressed. An email is tens of kilobytes of it, most of that the same
 * styles again and again, and Postgres would keep it half as large again with a
 * compression of its own; nor would that make it any smaller on its way there
 * and back, which one to many people goes once for each of them. The plain text
 * beside it is as it was written, for whoever reads the database.
 *
 * What was kept before this was, is as it was: no HTML begins as gzip does.
 */
const html = customType<{ data: string; driverData: Buffer }>({
  dataType: () => 'bytea',
  toDriver: (words) => gzipSync(words),
  fromDriver: (kept) => (kept[0] === 0x1f && kept[1] === 0x8b ? gunzipSync(kept) : kept).toString(),
})

/** One of a fixed set, which the database holds it to. */
const oneOf = (column: AnyPgColumn, values: readonly string[]) => sql`${column} in (${sql.raw(values.map((value) => `'${value}'`).join(', '))})`

/** How something reaches somebody. */
export const METHODS = ['Email', 'Mail', 'CertifiedMail', 'InPerson'] as const
export type Method = (typeof METHODS)[number]

/**
 * How far along it is. `Waiting` for a person to print and take it, or for an
 * email to be tried again. `Held` for whoever it is for to get with everything
 * else, in their digest. `Sent` once it is out of the organization's hands,
 * `Delivered` once something says it arrived. `Failed` when it did not, and
 * somebody has to say what becomes of it.
 */
export const PHASES = ['Waiting', 'Sending', 'Held', 'Sent', 'Delivered', 'Failed', 'Cancelled'] as const
export type Phase = (typeof PHASES)[number]

/** Why something did not arrive, for a page to say in words. `Unwanted` is no failure: they would rather not have it. Nor is `TakenBack`: it was before it went. */
export const REASONS = ['NoAddress', 'NoAccount', 'NotReached', 'Refused', 'Bounced', 'Complained', 'Returned', 'NotFound', 'Expired', 'Unreadable', 'NotAllowed', 'Unwanted', 'TakenBack'] as const
export type Reason = (typeof REASONS)[number]

/**
 * What something is, which says when it goes. `AtOnce` is for one person, now: a
 * code, an answer. `CanWait` is news, and goes as often as whoever gets it
 * likes to hear from the organization, or not at all. `Required` is what every
 * member is to have, for as long as they are one. A `Digest` is this service's
 * own: what could wait, all together.
 */
export const CATEGORIES = ['AtOnce', 'CanWait', 'Required', 'Digest'] as const
export type Category = (typeof CATEGORIES)[number]

/** What this service is known by to itself, for what it writes: digests. No app is called that. */
export const OWN_NAME = 'delivery'

/** How often somebody likes to hear from the organization. `Never` is only what every member is to have. */
export const OFTEN = ['AsItComes', 'Weekly', 'Monthly', 'Never'] as const
export type Often = (typeof OFTEN)[number]

/** What a digest has of something, and where all of it can be read: a sentence or two, or its app's own HTML for one (see `digest-html.ts`). */
export interface InShort {
  title: string
  summary?: string
  html?: string
  url: string
}

/** How often somebody likes to hear from one of those who write to them, or about one thing, where that is not as often as the rest. */
export interface Choice {
  /** As a group signs what it sends: "Garden Committee". Empty for the organization itself. Or as an app tags it: "Seed swaps". */
  name: string
  often: Often
}

/** Somebody's address, as the id service has it. */
export interface PostalAddress {
  street_address?: string
  locality?: string
  region?: string
  postal_code?: string
  country?: string
}

/** A file that goes with something, without what is in it: that is in the store, or in the message it came with. */
export interface AttachedFile {
  name: string | null
  type: string
  size: number
}

/** When the id service last said each of these of somebody, by its own clock, in milliseconds. */
export type Told = Partial<Record<'name' | 'email' | 'membership', number>>

/** Someone who has signed in here, or of whom the id service said something while they may be about to, keyed by the `sub` the id service gives them. */
export const people = pgTable(
  'delivery_people',
  {
    tenant: tenant(),
    sub: text('sub').notNull(),
    /** As of their last sign-in, or as the id service said since. */
    name: text('name'),
    /** A member in good standing, as the members service said at their last sign-in. */
    member: boolean('member').notNull().default(false),
    /** The positions and groups the members service says they have, in its words: the policy says what each may do. */
    roles: jsonb('roles').$type<string[]>().notNull().default([]),
    /** When the members service said that what they are has changed: a session from before is over. */
    sessionsEndedAt: at('sessions_ended_at'),
    /** When the id service said that every sign-in of theirs was over, by its own clock: a session by an ID token from before is over. */
    signedOutAt: at('signed_out_at'),
    /** Each sign-in there that is over, by its `sid`, and until when that matters, in milliseconds. */
    endedSignIns: jsonb('ended_sign_ins').$type<Record<string, number>>().notNull().default({}),
    /** Of an address there is only this: which it is, is kept nowhere. */
    told: jsonb('told').$type<Told>().notNull().default({}),
    /** Null of whoever was ever a member. Of anybody else, all this is only for a session of theirs to go by, and is forgotten then. */
    forgetAt: at('forget_at'),
    createdAt: createdAt(),
    /** When it was last written here whether they are a member, and with which roles. */
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.tenant, table.sub] })]
)

/**
 * The same letter for many people: what an app writes once, and has sent to
 * everybody on a list of its own. Each of them has a `delivery`, with what is
 * theirs alone in it; what it says is here, with a place for that.
 */
export const mailings = pgTable(
  'delivery_mailings',
  {
    tenant: tenant(),
    id: text('id').notNull(),
    service: text('service').notNull(),
    /** As a delivery's. */
    idempotencyKey: text('idempotency_key'),
    digest: text('digest').notNull(),
    fromName: text('from_name'),
    mailbox: text('mailbox'),
    /** As the app wrote them, with `{{name}}` wherever each person's own goes. */
    subject: text('subject').notNull(),
    html: html('html').notNull(),
    text: text('text').notNull(),
    unsubscribe: text('unsubscribe'),
    files: jsonb('files').$type<AttachedFile[]>().notNull().default([]),
    category: text('category').$type<Category>().notNull().default('AtOnce'),
    inShort: jsonb('in_short').$type<InShort>(),
    readBy: at('read_by'),
    /** As a delivery's, each of which has the same. */
    sendAt: at('send_at'),
    timeZone: text('time_zone'),
    campaign: text('campaign'),
    tags: text('tags').array().notNull().default([]),
    /** Which of those let somebody in, and are blacked out in what is kept. */
    secretValues: jsonb('secret_values').$type<string[]>().notNull().default([]),
    /** As a delivery's, each of which has the same. */
    preview: boolean('preview').notNull().default(false),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.tenant, table.id] }),
    uniqueIndex('delivery_mailings_key').on(table.tenant, table.service, table.idempotencyKey, table.preview),
    index('delivery_mailings_latest').on(table.tenant, table.createdAt.desc(), table.id),
    index('delivery_mailings_created_at').on(table.createdAt),
    check('delivery_mailings_category', oneOf(table.category, CATEGORIES)),
  ]
)

export const deliveries = pgTable(
  'delivery_deliveries',
  {
    tenant: tenant(),
    id: text('id').notNull(),
    /** The app it is from, by what it is called to the id service: `members`. */
    service: text('service').notNull(),
    /** The app's own name for it, so that asking twice sends it once; and a digest of what was asked, so that something else by the same name is refused. */
    idempotencyKey: text('idempotency_key'),
    digest: text('digest').notNull(),
    /** Whom it is for, by their account; null where the id service wrote to an address nobody has an account with yet. */
    account: text('account'),
    /**
     * What the id service tells where they are by: the app's own signature that it
     * writes to them, and until when that is good. Of no use without this service's
     * own key, and let go once there is nothing more to look up. See `proofs.ts`.
     */
    proof: text('proof'),
    proofExpiresAt: at('proof_expires_at'),
    /** What they go by, as the id service had it when this came. */
    recipientName: text('recipient_name'),
    /** Who is writing, as the app says it: "Membership Committee"; and what it is about, which is its address where the app has a domain of its own: `reminders`. */
    fromName: text('from_name'),
    mailbox: text('mailbox'),
    subject: text('subject').notNull(),
    /** What it says, as it is kept: with anything secret in it blacked out. Null for one of a mailing, which has it. */
    html: html('html'),
    text: text('text'),
    /** Whether anything was. */
    censored: boolean('censored').notNull().default(false),
    /**
     * What it says in full, for as long as that is needed to send it and no
     * longer: a compact JWE, which `FG_DELIVERY_SECRET` opens. Only for one with
     * something secret in it: any other is kept as it is.
     */
    sealed: text('sealed'),
    /** What goes with it, each in the store by its place here: see `fileKey`. Kept as it was sent, so nothing secret is in one. */
    files: jsonb('files').$type<AttachedFile[]>().notNull().default([]),
    /** The mailing it is one of, and what is this person's own in that: but for what is secret, which is sealed. */
    mailingId: text('mailing_id'),
    values: jsonb('values').$type<Record<string, string>>(),
    /** Where a mail program says that they want no more like it, in one press: the app's own address, for this person. */
    unsubscribe: text('unsubscribe'),
    /** Whether the app asked to know that it was opened. */
    trackOpens: boolean('track_opens').notNull().default(false),
    category: text('category').$type<Category>().notNull().default('AtOnce'),
    /** What a digest says of it. One of a mailing has it there. */
    inShort: jsonb('in_short').$type<InShort>(),
    /** By when they are to have it, for what every member is to have: a digest that comes later is too late. */
    readBy: at('read_by'),
    /** When it is to go, where that is not at once: no email goes before then, and a letter is there to print from the start. And whose time the pages here say that in. */
    sendAt: at('send_at'),
    timeZone: text('time_zone'),
    /** When the digest it waits for is due; and, once that is written, which it is in. That may be let go before this is, so it is not held to be there. */
    heldUntil: at('held_until'),
    digestId: text('digest_id'),
    /** What its app says it is a part of, and what kind of thing it is, for whoever looks after deliveries to have it with the rest of those: see `together.ts`. One of a mailing has its mailing's. */
    campaign: text('campaign'),
    tags: text('tags').array().notNull().default([]),
    /** Where it stands: the method and phase of its latest attempt. */
    method: text('method').$type<Method>().notNull(),
    phase: text('phase').$type<Phase>().notNull(),
    reason: text('reason').$type<Reason>(),
    /** After this it is of no use to anybody, and is not sent. */
    expiresAt: at('expires_at'),
    /** Whether a preview was given it. Then only a preview sends it, and never what anybody else was given, though they may all have this one database. */
    preview: boolean('preview').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.tenant, table.id] }),
    uniqueIndex('delivery_deliveries_key').on(table.tenant, table.service, table.idempotencyKey, table.preview),
    index('delivery_deliveries_latest').on(table.tenant, table.createdAt.desc(), table.id),
    index('delivery_deliveries_phase').on(table.tenant, table.phase, table.createdAt),
    index('delivery_deliveries_updated_at').on(table.updatedAt),
    index('delivery_deliveries_mailing').on(table.tenant, table.mailingId, table.id).where(sql`${table.mailingId} is not null`),
    foreignKey({
      name: 'delivery_deliveries_mailing_fk',
      columns: [table.tenant, table.mailingId],
      foreignColumns: [mailings.tenant, mailings.id],
    }).onDelete('cascade'),
    check('delivery_deliveries_says', sql`(${table.html} is null) = (${table.mailingId} is not null)`),
    // Which app writes under a name: mail to it is for that one.
    index('delivery_deliveries_from').on(table.tenant, sql`lower(${table.fromName})`),
    check('delivery_deliveries_method', oneOf(table.method, METHODS)),
    check('delivery_deliveries_phase_is', oneOf(table.phase, PHASES)),
    check('delivery_deliveries_reason', oneOf(table.reason, REASONS)),
    check('delivery_deliveries_sealed', sql`${table.sealed} is null or ${table.censored}`),
    check('delivery_deliveries_category', oneOf(table.category, CATEGORIES)),
    index('delivery_deliveries_account').on(table.tenant, table.account, table.createdAt.desc()),
    index('delivery_deliveries_held').on(table.heldUntil).where(sql`${table.heldUntil} is not null`),
    index('delivery_deliveries_late').on(table.readBy).where(sql`${table.category} = 'Required' and ${table.phase} = 'Held' and ${table.digestId} is not null`),
    index('delivery_deliveries_digest').on(table.tenant, table.digestId).where(sql`${table.digestId} is not null`),
    index('delivery_deliveries_campaign').on(table.tenant, table.campaign).where(sql`${table.campaign} is not null`),
    index('delivery_deliveries_tags').using('gin', table.tags),
    index('delivery_deliveries_proof').on(table.proofExpiresAt).where(sql`${table.proof} is not null`),
    check('delivery_deliveries_proof_is', sql`(${table.proof} is null) = (${table.proofExpiresAt} is null)`),
  ]
)

export const attempts = pgTable(
  'delivery_attempts',
  {
    tenant: tenant(),
    id: text('id').notNull(),
    deliveryId: text('delivery_id').notNull(),
    method: text('method').$type<Method>().notNull(),
    phase: text('phase').$type<Phase>().notNull(),
    reason: text('reason').$type<Reason>(),
    /** Where it is to go, only where nobody has an account there: the id service named the address, or it answers somebody who wrote in. Gone once the email is. */
    email: text('email'),
    /** What an address it went to can be told by, and not read from: whether whoever answers is who it was for. See `markOf`. */
    sentTo: text('sent_to'),
    /** Whether a letter leaves the country, which is another stamp and another way of mailing it. Null for one with no address. */
    abroad: boolean('abroad'),
    /** What carried an email, and what that calls it: `resend`, and its message ID. */
    provider: text('provider'),
    providerId: text('provider_id'),
    /** How often it was tried, and when it will be again. */
    tries: bigint('tries', { mode: 'number' }).notNull().default(0),
    nextTryAt: at('next_try_at'),
    /** Whether it is one of many alike: whatever is for one person goes before those. */
    bulk: boolean('bulk').notNull().default(false),
    /** When the picture in it was first asked for, where the app wanted to know. */
    openedAt: at('opened_at'),
    /** When somebody had it in hand: mailed it, or gave it to them. The day alone, as people remember it. */
    sentOn: date('sent_on'),
    /** Certified mail's number, by which the post office knows it. */
    tracking: text('tracking'),
    /** Who took it there, and who it was given to or signed for it, in the words of whoever wrote it down. */
    carriedBy: text('carried_by'),
    receivedBy: text('received_by'),
    receivedOn: date('received_on'),
    createdAt: createdAt(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.tenant, table.id] }),
    foreignKey({
      name: 'delivery_attempts_delivery_fk',
      columns: [table.tenant, table.deliveryId],
      foreignColumns: [deliveries.tenant, deliveries.id],
    }).onDelete('cascade'),
    index('delivery_attempts_delivery').on(table.tenant, table.deliveryId, table.createdAt),
    // What a provider says of an email names nothing but its own number for it.
    uniqueIndex('delivery_attempts_provider').on(table.provider, table.providerId),
    index('delivery_attempts_queue').on(table.bulk, table.nextTryAt).where(sql`${table.nextTryAt} is not null`),
    check('delivery_attempts_method', oneOf(table.method, METHODS)),
    check('delivery_attempts_phase', oneOf(table.phase, PHASES)),
    check('delivery_attempts_reason', oneOf(table.reason, REASONS)),
  ]
)

/**
 * Why email is held back: the provider has sent all it will for now (`Quota`),
 * turns the account away (`Account`), or a domain it does not know (`Domain`);
 * it does not answer (`Away`); or the id service does not (`Contacts`).
 */
export const HOLDS = ['Quota', 'Account', 'Domain', 'Away', 'Contacts'] as const
export type HeldFor = (typeof HOLDS)[number]

/**
 * What email goes out through, for the whole deployment, as every process that
 * sends any has to know it: when the next may go, and whether they wait. By
 * name: `resend`, `resend example.org` for one domain there, `contacts
 * example.org` for one site's id service, and `queue` for whoever is working
 * through it. See `queue.ts`.
 */
export const gates = pgTable(
  'delivery_gates',
  {
    name: text('name').primaryKey(),
    nextAt: at('next_at').notNull().defaultNow(),
    heldUntil: at('held_until'),
    heldFor: text('held_for').$type<HeldFor>(),
    /** Since when nothing has got through. */
    heldSince: at('held_since'),
  },
  (table) => [check('delivery_gates_held_for', sql`${table.heldFor} is null or ${oneOf(table.heldFor, HOLDS)}`)]
)

/** What was done with a delivery. `read` is somebody opening what it says, `printed` the whole of it, secrets and all. `held` is leaving it to how they like to hear from the organization, `gathered` putting it in a digest, and `by_itself` having it go without waiting for that any longer. Of what waits for its time, `another_time` is its app giving it another, `at_once` somebody here having it go now, and `taken_back` either of them having it not go at all. */
export const ACTS = ['received', 'sent', 'delivered', 'failed', 'returned', 'cancelled', 'read', 'printed', 'envelope', 'another_way', 'tried_again', 'held', 'gathered', 'on_paper', 'by_itself', 'another_time', 'at_once', 'taken_back'] as const
export type Act = (typeof ACTS)[number]

/** Everything done with each delivery, by whom: these are other people's letters. Null is the service itself. */
export const events = pgTable(
  'delivery_events',
  {
    tenant: tenant(),
    id: text('id').notNull(),
    deliveryId: text('delivery_id').notNull(),
    act: text('act').$type<Act>().notNull(),
    method: text('method').$type<Method>(),
    by: text('by'),
    doneAt: at('done_at').notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.tenant, table.id] }),
    foreignKey({
      name: 'delivery_events_delivery_fk',
      columns: [table.tenant, table.deliveryId],
      foreignColumns: [deliveries.tenant, deliveries.id],
    }).onDelete('cascade'),
    index('delivery_events_delivery').on(table.tenant, table.deliveryId, table.doneAt),
    check('delivery_events_act', oneOf(table.act, ACTS)),
  ]
)

/** How mail for the organization comes in: from a bucket SES puts it in, from Resend, or handed over by a mail server. */
export const SOURCES = ['ses', 'resend', 'smtp'] as const
export type Source = (typeof SOURCES)[number]

/** What became of a message that an app was to have. `NotTaken` where that app has no use for mail. */
export const HANDOFFS = ['Waiting', 'Taken', 'NotTaken', 'Failed'] as const
export type Handoff = (typeof HANDOFFS)[number]

/** Email that came in, most often in answer to something sent from here. */
export const incoming = pgTable(
  'delivery_incoming',
  {
    tenant: tenant(),
    id: text('id').notNull(),
    source: text('source').$type<Source>().notNull(),
    /** What it is called where it came from, so that being told of it twice is one message. */
    sourceId: text('source_id').notNull(),
    /** Where the whole of it is: its key in SES's bucket, or, for what a mail server handed over, in this service's own store. Resend finds it by `source_id`. */
    objectKey: text('object_key'),
    /** What it answers. That may be let go before this is, so it is not held to be there. */
    deliveryId: text('delivery_id'),
    /** Whose account it is from: known where it answers something, from the address that went to. */
    account: text('account'),
    fromName: text('from_name'),
    fromAddress: text('from_address'),
    /** Which of an app's addresses it came to, or what it answers was from: `reminders`. */
    mailbox: text('mailbox'),
    toAddresses: jsonb('to_addresses').$type<string[]>().notNull().default([]),
    subject: text('subject'),
    html: html('html'),
    text: text('text'),
    files: jsonb('files').$type<AttachedFile[]>().notNull().default([]),
    /** What was found out about it on the way: junk; from somebody else than it says; with a virus, and then nothing of it is kept here; or written by a machine, such as that somebody is away. */
    junk: boolean('junk').notNull().default(false),
    forged: boolean('forged').notNull().default(false),
    infected: boolean('infected').notNull().default(false),
    automatic: boolean('automatic').notNull().default(false),
    receivedAt: at('received_at').notNull().defaultNow(),
    /** The app it is for: the one that sent what it answers, or whose name it is addressed to, or that somebody passed it on to. And whether that has it yet. */
    service: text('service'),
    handoff: text('handoff').$type<Handoff>(),
    tries: bigint('tries', { mode: 'number' }).notNull().default(0),
    nextTryAt: at('next_try_at'),
    /** Whoever opened it first. */
    openedAt: at('opened_at'),
    openedBy: text('opened_by'),
  },
  (table) => [
    primaryKey({ columns: [table.tenant, table.id] }),
    uniqueIndex('delivery_incoming_source').on(table.tenant, table.source, table.sourceId),
    index('delivery_incoming_latest').on(table.tenant, table.receivedAt.desc(), table.id),
    index('delivery_incoming_delivery').on(table.tenant, table.deliveryId),
    index('delivery_incoming_received_at').on(table.receivedAt),
    index('delivery_incoming_service').on(table.tenant, table.service, table.receivedAt.desc()),
    index('delivery_incoming_due').on(table.nextTryAt).where(sql`${table.nextTryAt} is not null`),
    check('delivery_incoming_handoff_is', sql`${table.handoff} is null or ${oneOf(table.handoff, HANDOFFS)}`),
    check('delivery_incoming_source_is', oneOf(table.source, SOURCES)),
  ]
)

/**
 * Every message that was read, whatever came of it, so that none is twice.
 * SES and Resend keep what comes in whether or not this service is there to be
 * told, and what is not in here is looked for in theirs: see `catchUp`.
 */
export const readMessages = pgTable(
  'delivery_read_messages',
  {
    source: text('source').$type<Source>().notNull(),
    sourceId: text('source_id').notNull(),
    readAt: at('read_at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.source, table.sourceId] }), index('delivery_read_messages_read_at').on(table.readAt)]
)

/** What goes on every envelope a site sends: who from, and where it comes back to. */
export const settings = pgTable('delivery_settings', {
  tenant: tenant().primaryKey(),
  returnName: text('return_name'),
  returnAddress: jsonb('return_address').$type<PostalAddress>(),
  /** Whether somebody can have their digest on paper: each is then a letter for a person to print and mail. */
  paperDigests: boolean('paper_digests').notNull().default(false),
  updatedBy: text('updated_by'),
  updatedAt: at('updated_at').notNull().defaultNow(),
})

/**
 * How often somebody likes to hear from the organization, and how. It is theirs
 * to say, or somebody writes it down as they say it. No app is told, and nor is
 * anybody they would rather not hear from. Nobody is in here who has not said.
 */
export const preferences = pgTable(
  'delivery_preferences',
  {
    tenant: tenant(),
    account: text('account').notNull(),
    often: text('often').$type<Often>().notNull().default('Weekly'),
    /** What brings their digest: an email, or a letter. */
    method: text('method').$type<Method>().notNull().default('Email'),
    /** Each of those they would hear from more often than that, or less. */
    groups: jsonb('groups').$type<Choice[]>().notNull().default([]),
    /** The same of what news is about, by its tags. */
    tags: jsonb('tags').$type<Choice[]>().notNull().default([]),
    /** Who wrote it down, and when: themselves, or whoever asked them. Null until anybody has. */
    changedBy: text('changed_by'),
    changedAt: at('changed_at'),
    /** Somebody else who looked at it last: they are told. */
    openedBy: text('opened_by'),
    openedAt: at('opened_at'),
  },
  (table) => [
    primaryKey({ columns: [table.tenant, table.account] }),
    check('delivery_preferences_often', oneOf(table.often, OFTEN)),
    check('delivery_preferences_method', sql`${table.method} in ('Email', 'Mail')`),
  ]
)

/** Tokens that were used: each is good once. */
export const replays = pgTable(
  'delivery_replays',
  {
    tenant: tenant(),
    /** The token's `iss` and `jti`. */
    id: text('id').notNull(),
    expiresAt: at('expires_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.tenant, table.id] }), index('delivery_replays_expires_at').on(table.expiresAt)]
)

/**
 * Email that went nowhere, on a computer this is being worked on: whole, or a
 * sign-in could not be finished there. Never filled on a public host, unless
 * the deployment says so for a demo.
 */
export const mockMessages = pgTable(
  'delivery_mock_messages',
  {
    tenant: tenant(),
    id: text('id').notNull(),
    /** As it is in the header, with the name. */
    from: text('from').notNull(),
    to: text('to').notNull(),
    subject: text('subject').notNull(),
    html: text('html').notNull(),
    text: text('text'),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.tenant, table.id] }), index('delivery_mock_messages_latest').on(table.tenant, table.createdAt.desc())]
)

/** The keys this service signs in to each site's id service with: see `client-keys.ts`. */
export const clientKeys = pgTable(
  'delivery_client_keys',
  {
    tenant: tenant(),
    kid: text('kid').notNull(),
    /** A compact JWE, which `FG_DELIVERY_SECRET` opens. */
    sealed: text('sealed').notNull(),
    /** Which `FG_DELIVERY_SECRET` that is, as `secretId` names them. */
    sealedWith: text('sealed_with').notNull(),
    /** The next one is to be made before its time. */
    due: boolean('due').notNull().default(false),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.tenant, table.kid] }), index('delivery_client_keys_sealed_with').on(table.sealedWith)]
)

/** What was done with each `FG_OPERATOR_TOKEN`: each works once. See `operator.ts`. */
export const operations = pgTable('delivery_operations', {
  /** SHA-256 of it. */
  token: text('token').primaryKey(),
  operation: text('operation').notNull(),
  performedAt: at('performed_at').notNull().defaultNow(),
})

/** Every decision about who may see and send what is here. */
export const policyDecisions = pgTable(
  'delivery_policy_decisions',
  {
    tenant: tenant(),
    /** The entry's `decision_id`. */
    id: text('id').notNull(),
    path: text('path').notNull(),
    /** Whose decision it was: `input.user.name`. */
    subject: text('subject'),
    input: jsonb('input'),
    result: jsonb('result'),
    error: text('error'),
    labels: jsonb('labels').$type<Record<string, string>>().notNull(),
    erased: jsonb('erased').$type<string[]>(),
    evaluationNs: bigint('evaluation_ns', { mode: 'number' }).notNull(),
    decidedAt: at('decided_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.tenant, table.id] }),
    index('delivery_policy_decisions_subject').on(table.tenant, table.subject, table.decidedAt.desc()),
    // For forgetting what is past its retention, whichever tenant it belongs to.
    index('delivery_policy_decisions_decided_at').on(table.decidedAt),
  ]
)

/** Every revision of the policy this service has decided by. */
export const policyRevisions = revisionTable('delivery_policy_revisions')

/** The organization's policy as procedure last delivered it. */
export const deliveredPolicies = deliveredPolicyTable('delivery_delivered_policies')
