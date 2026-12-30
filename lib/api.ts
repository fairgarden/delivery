import { z } from 'zod'
import { saysNoReply } from './address-pattern.ts'
import { has } from './censor.ts'
import { addressesIn, MOST_DIGEST_HTML, readDigestHtml } from './digest-html.ts'
import { holesIn, VALUE_NAME } from './fill.ts'
import { DIGEST_DAYS } from './proofs.ts'
import { isTimeZone } from './send-at.ts'

/**
 * What this service's API takes and says, as the other services' do:
 * Kubernetes-style resources at `/api/v1alpha1`. An app asks for a `Delivery`,
 * or for a `Mailing`, which is one to each of many people, and asks after it.
 */

export const API_VERSION = 'delivery.fairgarden.org/v1alpha1'

export const NO_STORE = { 'Cache-Control': 'no-store' }

export const failure = (code: number, reason: string, message: string): Response =>
  Response.json({ apiVersion: 'v1', kind: 'Status', metadata: {}, status: 'Failure', code, reason, message }, { status: code, headers: NO_STORE })

/** As many as one thing has, and as long: a link with a token in it is the longest of them. */
const Secret = z.string().min(4).max(4096)

/** Together, what most mail servers take. A site on Vercel takes less in one request: 4.5 MB, all told. */
const MOST_FILES = 15 * 1024 * 1024

const File = z.strictObject({
  name: z.string().trim().min(1).max(200).regex(/^[^\r\n/\\]*$/, 'A name, with no folder in it.'),
  contentType: z.string().max(200).regex(/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i, 'A media type: application/pdf').default('application/octet-stream'),
  content: z.base64().max(Math.ceil((MOST_FILES * 4) / 3) + 4).meta({ description: 'The file, in base64.' }),
})

/** What an app signs itself for each person: see `proofs.ts`. */
const Proof = z
  .string()
  .max(4096)
  .regex(/^[\w-]+\.[\w-]+\.[\w-]+$/, 'A JWT, signed.')
  .meta({ description: 'Your own signature that you write to them: a JWT typed `fg-recipient+jwt`, signed with the key you sign the request with. `iss` is your URL, `aud` the id service’s, `sub` the account, and `iat`, `exp` and `jti` as in any other. The id service tells where they are for that alone, each time it is looked up, so have it last: for as long as what you send is of use, up to 60 days, and at least 40 for anything a digest may bring. It is let go once they have what you sent.' })

const Recipient = z
  .strictObject({
    account: z.string().trim().min(1).max(255).optional().meta({ description: 'Whose account it is: the `sub` the id service signs them in with. Their address is looked up from it, and never told to the app that asked.' }),
    proof: Proof.optional(),
    email: z.email().max(254).optional().meta({ description: 'An address nobody has an account with yet. From the id service alone.' }),
    message: z.string().min(1).max(100).optional().meta({ description: 'An `IncomingMessage` this app was given, to answer it: it goes to whoever wrote that, whose address the app is not told.' }),
    name: z.string().trim().min(1).max(200).optional().meta({ description: 'What to call whoever has that address, with `email`.' }),
  })
  .refine((recipient) => [recipient.account, recipient.email, recipient.message].filter((each) => each !== undefined).length === 1, 'Say whose account it is for, or which message it answers.')
  .refine(({ account, proof }) => (account === undefined) === (proof === undefined), { path: ['proof'], message: 'With an account goes your own signature that you write to them, and with nothing else.' })

const From = z.strictObject({
  name: z.string().trim().min(1).max(100).regex(/^[^\p{Cc}"\\<>@]*$/u, 'A name, with no address in it.').optional().meta({ description: 'Who is writing, to whoever gets it: “Membership Committee”. It is the name before the address, whichever address the organization has for this app. Without one it is the organization’s own.' }),
  mailbox: z
    .string()
    .max(40)
    .regex(/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/, 'Small letters and numbers, with a - or a . between them: reminders')
    .refine((mailbox) => !saysNoReply(mailbox), 'People answer what they are sent, so no address says not to.')
    .optional()
    .meta({ description: 'What it is about, in a word: `reminders`. It is what comes before the @ where the organization has a domain for each app, and an answer says which it was wherever it does not.' }),
})

/** One line, as a mail server has it: anything else would be a header of its own. */
export const Subject = z.string().trim().min(1).max(500).regex(/^[^\r\n]*$/, 'A subject is one line.')

/** Where a mail program can say, by itself, that somebody wants no more. On a computer this is being worked on, that has no certificate. */
export const UnsubscribeUrl = z
  .string()
  .max(900)
  .regex(/^(?:https:\/\/|http:\/\/(?:[a-z0-9-]+\.)*localhost(?=[:/]))[\x21-\x3b\x3d\x3f-\x7e]+$/, 'A whole https:// address, with nothing in it but what an address has.')
  .refine((url) => URL.canParse(url), 'A whole https:// address.')

const Files = z
  .array(File)
  .max(10)
  .default([])
  .refine((files) => files.reduce((sum, { content }) => sum + content.length * 0.75, 0) <= MOST_FILES, 'Together they are more than can be sent.')

/** What says when something goes: see `often.ts`. */
const Category = z.enum(['AtOnce', 'CanWait', 'Required']).default('AtOnce').meta({
  description:
    'What it is, which says when it goes. `AtOnce` is for one person, now: a code, an answer, a change to their account. `CanWait` is news: it goes as often as each person likes to hear from the organization, or not at all, and `status.phase` is `Handled` whichever that is, and whatever comes of it. `Required` is what every member is to have for as long as they are one: nobody can turn it off, and it is in a digest only where that is in time for `readBy`.',
})
const ReadBy = z.iso.datetime({ offset: true }).optional().meta({ description: 'By when they are to have it, with `Required`: a digest before then may bring it. Without one it goes on its own.' })

const SendAt = z.iso.datetime({ offset: true })
const tooFarAhead = (sendAt: string): boolean => Date.parse(sendAt) > Date.now() + DIGEST_DAYS * 24 * 60 * 60_000
const TOO_FAR_AHEAD = `That is more than ${DIGEST_DAYS} days ahead.`
const Scheduled = SendAt.optional().meta({
  description: `When it is to go, where that is not at once: up to ${DIGEST_DAYS} days ahead, and before \`readBy\` and \`expiresAt\`. Not with \`CanWait\`. No email goes before then, and each goes within minutes of it. A letter, for whoever would rather have it on paper, is there to print as soon as this is taken, and to be mailed by that day at the latest. A time that has passed is now.`,
})
const TimeZone = z
  .string()
  .max(64)
  .refine(isTimeZone, 'A time zone by its name: America/New_York')
  .optional()
  .meta({ description: 'Whose time `sendAt` is: `America/New_York`. It is what the pages here say it in, and by which day a letter is to be mailed. Without one they say it in UTC.' })

/** One line, or a sentence or two with no lines in it. */
const Line = (most: number) => z.string().trim().min(1).max(most).regex(/^[^\r\n]*$/, 'It is one line, with none in it.')

/** Where all of it can be read. On a computer this is being worked on, that has no certificate. */
export const PageUrl = z
  .string()
  .max(2000)
  .regex(/^(?:https:\/\/|http:\/\/(?:[a-z0-9-]+\.)*localhost(?=[:/]))[\x21\x23-\x3b\x3d\x3f-\x7e]+$/, 'A whole https:// address, with nothing in it but what an address has.')
  .refine((url) => URL.canParse(url), 'A whole https:// address.')

/** What a digest has of something: its app's second version of it, to go in among the rest. */
const inDigest = (url: z.ZodType<string>, own = '') =>
  z
    .strictObject({
      title: Line(300).optional().meta({ description: `What it is called there${own}. Without one it is the subject.` }),
      summary: Line(600).optional().meta({ description: `A sentence or two${own}: enough to say whether to read the rest. This or \`html\`.` }),
      html: z
        .string()
        .min(1)
        .max(MOST_DIGEST_HTML)
        .optional()
        .meta({ description: `The app’s own, where a sentence or two will not do${own}: \`<p>\`, \`<br>\`, \`<strong>\`, \`<em>\`, \`<a href>\`, \`<ul>\`, \`<ol>\`, \`<li>\` and \`<img src alt width height>\`, and nothing else. It says what each thing is, and the digest how it looks, as it is in there with what others wrote.` }),
      url: url.meta({ description: `Where the rest is${own}. Whoever opens it may have to sign in there, so it lets nobody in by itself.` }),
    })
    .superRefine(({ summary, html }, context) => {
      const issue = (path: string[], message: string) => context.addIssue({ code: 'custom', path, message })
      if ((summary === undefined) === (html === undefined)) issue([], 'Give a summary or html, and not both.')
      if (html === undefined) return
      const { blocks, wrong } = readDigestHtml(html)
      for (const message of wrong) issue(['html'], message)
      const { links, pictures } = addressesIn(blocks)
      // One with a value in it is looked at with each person's own in there: see `mailings.ts`.
      const isWhole = (address: string) => PageUrl.safeParse(address).success
      if (links.some((link) => link !== '' && !isWhole(link) && !(own && holesIn(link).size > 0))) issue(['html'], 'A link in it is not a whole https:// address.')
      if (pictures.some((picture) => holesIn(picture).size > 0)) issue(['html'], 'A picture is the same for everybody: by one of their own, an app would learn who gets a digest.')
      else if (!pictures.every(isWhole)) issue(['html'], 'A picture in it is not at a whole https:// address.')
    })

/** What can be left to how somebody likes to hear from the organization, and what goes with that. */
const leftToThem = <Spec extends { category: 'AtOnce' | 'CanWait' | 'Required'; digest?: unknown; readBy?: string; sendAt?: string; timeZone?: string; expiresAt?: string; unsubscribe?: string; files: readonly unknown[] }>(spec: Spec, issue: (path: string, message: string) => void): void => {
  const { category, digest, readBy, sendAt, timeZone, expiresAt, unsubscribe, files } = spec
  if (category === 'AtOnce' && digest) issue('digest', 'What goes at once is in no digest: say whether it CanWait or is Required.')
  if (category === 'CanWait' && !digest) issue('digest', 'Say what a digest is to have of it: most people get what can wait in one.')
  if (readBy && category !== 'Required') issue('readBy', 'Only what is Required is to be had by a day. For news that is of no more use after one, give expiresAt.')
  if (readBy && !digest) issue('digest', 'Say what a digest is to have of it: with a day to be read by, one may bring it.')
  if (category === 'CanWait' && unsubscribe) issue('unsubscribe', 'Leave it out: how to get news less often, or not at all, is put in each email here, and no app is told who did.')
  if (category === 'Required' && unsubscribe) issue('unsubscribe', 'Nobody can choose not to have what every member is to have.')
  if (digest && files.length > 0) issue('files', 'A digest has no files with it: put them where digest.url goes.')
  if (timeZone && !sendAt) issue('timeZone', 'It says whose time sendAt is, and there is none.')
  if (!sendAt) return
  if (category === 'CanWait') issue('sendAt', 'News has no time of its own: it goes when each person likes to hear from the organization.')
  if (tooFarAhead(sendAt)) issue('sendAt', TOO_FAR_AHEAD)
  for (const [name, by] of Object.entries({ readBy, expiresAt })) if (by && Date.parse(sendAt) >= Date.parse(by)) issue('sendAt', `It has to be before ${name}.`)
}

/** What several things are together by. In words, as whoever looks after deliveries reads it, and in the address of the page that has them. */
const Together = (most: number) => Line(most).regex(/^[^/\\?#%]*[\p{L}\p{N}][^/\\?#%]*$/u, 'A name in words, with no / \\ ? # or % in it.')
const Campaign = Together(100).optional().meta({ description: 'What it is a part of: `Membership drive 2027`. Whoever looks after deliveries has everything with the same one together, from whichever app, with how much of it arrived. It is not in the email.' })
const Tags = z
  .array(Together(40))
  .max(10)
  .refine((tags) => new Set(tags).size === tags.length, 'One is there twice.')
  .default([])
  .meta({ description: 'What kind of thing it is, in a word or two each: `Dues`, `Reminder`. As `campaign`, for what is alike and in no campaign. Whoever gets news sees these, and can choose how often they hear of each.' })

const opens = 'Have an email say when it is opened, by a picture of one dot that is put at its end as it is sent: `status.openedAt`. Some mail programs load no pictures, and some load them all before anybody looks, so it says roughly how many read something, and never for certain that one person did. Links are left as they are written.'

export const DeliverySpec = z
  .strictObject({
    recipient: Recipient,
    method: z.enum(['Email', 'Mail', 'CertifiedMail', 'InPerson']).default('Email').meta({ description: 'How it is to reach them. An email is sent at once; anything else waits for a person to print it and take it.' }),
    from: From.default({}).meta({ description: 'Who is writing. The address itself is the organization’s to choose, and somebody reads what comes back to it.' }),
    subject: Subject,
    html: z.string().min(1).max(1_500_000).meta({ description: 'The whole of it, as an HTML document with its styles in it. The app’s own design, and sent as it is: nothing is put around it. At its end go the dot `trackOpens` asks for, and with `CanWait`, two links for whoever wants it less often, or not at all. On paper it is what is printed, by its own `@media print` where it has one.' }),
    text: z.string().max(500_000).refine((text) => text.trim() !== '', 'Say it in words.').optional().meta({ description: 'The same in plain text, for whoever’s mail program shows that. The app’s own words too, and sent as they are; an email has to have it, as none is made from the HTML.' }),
    files: Files.meta({ description: 'What goes with it: attached to an email, or printed with a letter. Whoever looks after deliveries can open each as it is, so nothing in one lets anybody in.' }),
    secrets: z.array(Secret).max(20).default([]).meta({ description: 'Whatever in it would let somebody else in: a code, a link with a token in it. Each is blacked out in what is kept, wherever it is written, and has to be found in `html`, and in `text` where there is one.' }),
    unsubscribe: UnsubscribeUrl.optional().meta({ description: 'The app’s own address for this person to get no more like it. A mail program shows a button for it, and sends it a `POST` with `List-Unsubscribe=One-Click` when they press that. For a list of the app’s own, whose email goes at once. Not with `CanWait`: that has a way to get less of it, or none, put in it here.' }),
    trackOpens: z.boolean().default(false).meta({ description: `${opens} Not with \`CanWait\`: whether one person opened that is not said.` }),
    category: Category,
    digest: inDigest(PageUrl).optional().meta({ description: 'The digest version of it: what somebody’s digest has, where they get one. Whoever gets each thing as it comes gets `html` and `text`. A digest on paper has the whole of `text`, as nobody can follow a link there.' }),
    readBy: ReadBy,
    sendAt: Scheduled,
    timeZone: TimeZone,
    campaign: Campaign,
    tags: Tags,
    expiresAt: z.iso.datetime({ offset: true }).optional().meta({ description: 'After this it is of no use, and is not sent. News that is over before somebody’s next digest is left out of it.' }),
    idempotencyKey: z.string().min(1).max(200).optional().meta({ description: 'The app’s own name for it. Asking again with the same one sends nothing twice.' }),
  })
  .refine(({ method, text }) => method !== 'Email' || text !== undefined, { path: ['text'], message: 'An email says the same in plain text.' })
  .refine(({ method, unsubscribe, trackOpens }) => method === 'Email' || (unsubscribe === undefined && !trackOpens), { path: ['method'], message: 'Only an email has a button to get no more, or says when it is opened.' })
  .superRefine((spec, context) => {
    const issue = (path: string, message: string) => context.addIssue({ code: 'custom', path: [path], message })
    leftToThem(spec, issue)
    if (spec.secrets.some((secret) => [spec.campaign, ...spec.tags].some((name) => name && has(name, secret)))) issue('secrets', 'One is in campaign, or in tags, which are kept as they are.')
    if (spec.category === 'AtOnce') return
    if (spec.category === 'CanWait' && spec.trackOpens) issue('trackOpens', 'No app is told whether one person opened its news, as that says how they chose to get it. A Mailing says how many did.')
    if (spec.method !== 'Email') issue('method', 'Send it as an email: whoever would rather have it on paper gets it so.')
    if (!spec.recipient.account) issue('recipient', 'Say whose account it is for: nobody else has said how they like to hear from the organization.')
    if (spec.digest && spec.secrets.length > 0) issue('secrets', 'A digest has nothing in it that lets anybody in: send that by itself, at once.')
  })
export type DeliverySpec = z.infer<typeof DeliverySpec>

/** More than any one of these organizations has members. A longer list is more than one mailing. */
export const MOST_RECIPIENTS = 5_000

const Name = z.string().regex(VALUE_NAME, 'A name of letters and numbers, that starts with a small letter: firstName')

export const MailingSpec = z.strictObject({
  recipients: z
    .array(
      z.strictObject({
        account: z.string().trim().min(1).max(255).meta({ description: 'Whose account it is, as for a Delivery.' }),
        proof: Proof,
        values: z.record(Name, z.string().max(4096)).default({}).meta({ description: 'What is theirs in it, by the name it has there: `{"firstName": "Rosa"}` for `{{firstName}}`.' }),
      })
    )
    .min(1)
    .max(MOST_RECIPIENTS)
    .refine((recipients) => new Set(recipients.map(({ account }) => account)).size === recipients.length, 'Somebody is in it twice.')
    .meta({ description: 'Everybody it goes to, one email each: none is told of the others. The list is the app’s own, and is not kept here for another time.' }),
  from: From.default({}).meta({ description: 'As for a Delivery.' }),
  subject: Subject.meta({ description: 'Wherever `{{name}}` is in it, or in `html`, `text`, `digest` or `unsubscribe`, each person’s own value by that name goes.' }),
  html: z.string().min(1).max(1_500_000).meta({ description: 'The whole of it, as an HTML document, as for a Delivery. A value is put in it as the words it is, and never as HTML.' }),
  text: z.string().max(500_000).refine((text) => text.trim() !== '', 'Say it in words.').meta({ description: 'The same in plain text.' }),
  files: Files.meta({ description: 'What is attached to each, the same for everybody.' }),
  secretValues: z.array(Name).max(20).default([]).meta({ description: 'Which of the values would let somebody else in. Each is blacked out in what is kept.' }),
  unsubscribe: z.string().min(1).max(900).optional().meta({ description: 'As for a Delivery, with `{{name}}` for what says whose it is. For a list of the app’s own, whose email goes at once: Gmail and Yahoo ask for one of whoever sends many.' }),
  trackOpens: z.boolean().default(false).meta({ description: `${opens} With \`CanWait\` it is only said how many did, \`status.opened\`, of ten people or more.` }),
  category: Category,
  digest: inDigest(z.string().min(1).max(2000), ', with `{{name}}` for each person’s own')
    .optional()
    .meta({ description: 'The digest version of it, as for a Delivery.' }),
  readBy: ReadBy,
  sendAt: Scheduled,
  timeZone: TimeZone,
  campaign: Campaign,
  tags: Tags,
  expiresAt: z.iso.datetime({ offset: true }).optional().meta({ description: 'Whoever it has not gone to by then is not sent it.' }),
  idempotencyKey: z.string().min(1).max(200).optional().meta({ description: 'The app’s own name for it. Asking again with the same one sends nothing twice.' }),
}).superRefine((spec, context) => {
  const issue = (path: string, message: string) => context.addIssue({ code: 'custom', path: [path], message })
  leftToThem(spec, issue)
  if (spec.digest && spec.secretValues.length > 0) issue('secretValues', 'A digest has nothing in it that lets anybody in: send that by itself, at once.')
})
export type MailingSpec = z.infer<typeof MailingSpec>

export const MailingRequest = z.strictObject({
  apiVersion: z.literal(API_VERSION).default(API_VERSION),
  kind: z.literal('Mailing').default('Mailing'),
  metadata: z.object({}).optional(),
  spec: MailingSpec,
})

/** What can be changed of one that is kept, while it waits for its time: when that is, and nothing else. */
export const MailingChange = z.strictObject({
  apiVersion: z.literal(API_VERSION).default(API_VERSION),
  kind: z.literal('Mailing').default('Mailing'),
  metadata: z.strictObject({ name: z.string().min(1).max(100).meta({ description: 'Which mailing it is, as the address has it: what is signed is this alone, so it says so too.' }) }),
  spec: z.strictObject({ sendAt: SendAt.refine((sendAt) => !tooFarAhead(sendAt), TOO_FAR_AHEAD).meta({ description: `When it is to go now, as for a new one: up to ${DIGEST_DAYS} days ahead, and before its \`readBy\` and \`expiresAt\`. A time that has passed is now.` }) }),
})

export const DeliveryRequest = z.strictObject({
  apiVersion: z.literal(API_VERSION).default(API_VERSION),
  kind: z.literal('Delivery').default('Delivery'),
  metadata: z.object({}).optional(),
  spec: DeliverySpec,
})

/** What is wrong with something sent here, by the field. Never what it said there: it may be a secret, and this goes into a log. */
export const wrongWith = ({ issues }: z.ZodError): string =>
  issues
    .slice(0, 5)
    .map(({ path, message }) => `${path.join('.') || 'The request'}: ${message}`)
    .join(' ')
