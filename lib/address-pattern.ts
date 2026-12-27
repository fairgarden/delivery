/**
 * What the organization's email is from, and comes back to, as whoever sets a
 * site up writes it. Which of the three an organization uses is a matter of
 * what it has:
 *
 * - `team@example.org`: one address for everything, and the name before it
 *   says who is writing: "Membership Committee" <team@example.org>. It takes
 *   one inbox.
 * - `{app}@example.org`: an address for each app: members@example.org. It takes
 *   a domain whose mail can all be sent to one place.
 * - `{mailbox}@{app}.example.org`: a domain for each app, which has as many
 *   addresses there as it likes: reminders@members.example.org. It takes the
 *   DNS records of each of those domains.
 *
 * In any of them `{tenant}` stands for a site's hostname. Somebody reads what
 * comes to every one: there is no address here that says not to answer.
 */

export type Form = 'name' | 'app' | 'domain'

export interface Pattern {
  form: Form
  /** What is before the `@`, and after it. */
  local: string
  domain: string
}

/** Any way of saying that nobody reads what comes back. */
export const saysNoReply = (local: string): boolean => /(?:^|[._-])(?:no|do[._-]?not|dont|never)[._-]?(?:reply|respond|answer)(?:$|[._-])|^(?:unmonitored|unattended)$/i.test(local)

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
const HOST = `${LABEL}(?:\\.${LABEL})+`

/** What it says, or an error in words for whoever wrote it. */
export const readPattern = (written: string): Pattern => {
  const [, local, domain] = /^([^\s@+<>"]+)@([^\s@<>"]+)$/.exec(written.toLowerCase()) ?? []
  if (!local || !domain) throw new Error('is one address, with no name and no + in it: team@example.org')
  if (saysNoReply(local)) throw new Error('is an address that somebody reads: people answer what they are sent')
  const byDomain = domain.startsWith('{app}.')
  const base = byDomain ? domain.slice('{app}.'.length) : domain
  if (!new RegExp(`^${HOST}$`).test(base.replace('{tenant}', 'example.org'))) throw new Error('has a whole domain after the @, where {app}. may come first and {tenant} stands for a hostname')
  if (local === '{app}' && !byDomain) return { form: 'app', local, domain }
  if (byDomain && (local === '{mailbox}' || !/[{}]/.test(local))) return { form: 'domain', local, domain }
  if (!byDomain && !/[{}]/.test(local)) return { form: 'name', local, domain }
  throw new Error('is team@example.org, {app}@example.org, or {mailbox}@{app}.example.org')
}

export interface Parts {
  app: string
  mailbox: string
  tenant: string
}

/** The address for one app. `tag` goes after a plus sign, which every mail program and provider brings back as it was. */
export const addressFrom = ({ local, domain }: Pattern, { app, mailbox, tenant }: Parts, tag?: string): string => {
  const filled = (words: string) => words.replace('{app}', app).replace('{mailbox}', mailbox).replace('{tenant}', tenant)
  return `${filled(local)}${tag ? `+${tag}` : ''}@${filled(domain)}`
}

const escaped = (words: string) => words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const matching = (domain: string) =>
  new RegExp(
    `^${escaped(domain)
      .replace('\\{app\\}', `(?<app>${LABEL})`)
      .replace('\\{tenant\\}', `(?<tenant>${HOST})`)}$`
  )

export interface Found {
  /** Undefined where the pattern has one domain for all of a deployment. */
  tenant: string | undefined
  app: string | null
  mailbox: string | null
}

/**
 * The other way around: what an address of that pattern says. Undefined for one
 * at another domain. One at the same domain that no email is from, as
 * `treasurer@` is, may still be an app by its name.
 */
export const readAddress = ({ form, local, domain }: Pattern, address: string): Found | undefined => {
  const at = address.toLowerCase().lastIndexOf('@')
  const before = address.slice(0, at).toLowerCase().split('+')[0]
  const after = address.slice(at + 1).toLowerCase()
  const match = matching(domain).exec(after)
  if (match) {
    // There are none where nothing in it stands for anything.
    const found: Record<string, string | undefined> = match.groups ?? {}
    if (form === 'domain') return { tenant: found.tenant, app: found.app ?? null, mailbox: before }
    return { tenant: found.tenant, app: before === local || !new RegExp(`^${LABEL}$`).test(before) ? null : before, mailbox: null }
  }
  // Beside the apps' own domains is the one they are all under. With one for each site there, nothing tells the two apart.
  const base = domain.slice('{app}.'.length)
  return form === 'domain' && after === base ? { tenant: undefined, app: new RegExp(`^${LABEL}$`).test(before) ? before : null, mailbox: null } : undefined
}
