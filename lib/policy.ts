import { lt, sql } from 'drizzle-orm'
import { createPolicy, jsonLinesLogger, PolicyUnavailableError, type DecisionLogger, type Policy, type PolicyOptions, type PolicySource } from '@fairgarden/policy'
import { drizzleRevisions, toRow } from '@fairgarden/policy/drizzle'
import { getConfig } from './config.ts'
import { db } from './db.ts'
import { logError, withoutValuesFrom } from './log.ts'
import type { Standing } from './people.ts'
import { policies, receivingAt } from './policy-deliveries.ts'
import { policyDecisions, policyRevisions } from './schema.ts'
import type { Site } from './site.ts'

/**
 * Who looks after deliveries: reads what was sent, prints it, sees people's
 * addresses, and says that it is on its way.
 *
 * That is the organization's to say, in its documents, as it is for every app:
 * the policy there that answers `procedure.fairgarden.org/policies/administering`
 * is asked about this one, `delivery`, with the roles somebody has. It names the
 * secretary, or a delivery committee where there is one. They decide as they are
 * now, where procedure has delivered them, or else as this service was deployed
 * with them. Where they say nothing of it, an officer does.
 *
 * An app that sends something is not asked about here: it proves which it is.
 * Every decision that lets somebody do something is recorded in
 * `delivery_policy_decisions`. What a page shows is decided by asking too, and
 * is not: opening what somebody was sent is in that delivery's own history.
 */

type Purpose = 'Show' | 'Act'

type Decisions = {
  administer: {
    input: { tenant: string; user: { name: string }; purpose: Purpose; facts: { roles: string[]; 'which-app': 'delivery' } }
    result: { allow?: boolean; reasons?: Record<string, string>; missing?: string[] }
  }
}

const STANDARDS = { administer: 'procedure.fairgarden.org/policies/administering' } as const

/** Where the documents say nothing. */
const builtIn: PolicyOptions<Decisions>['builtIn'] = {
  administer: ({ facts: { roles } }) => ({ allow: roles.some((role) => /^(?:the\s+)?officers?$/i.test(role.trim())), reasons: {} }),
}

const DAY_MS = 24 * 60 * 60 * 1000
let sweptAt = 0

/** With the first decision here and then once a day, forget what was decided longer ago than it is kept. */
const sweeping: DecisionLogger = async () => {
  if (Date.now() - sweptAt < DAY_MS) return
  sweptAt = Date.now()
  const { retentionDays } = getConfig().policyLog
  await (await db()).delete(policyDecisions).where(lt(policyDecisions.decidedAt, sql`now() - ${retentionDays} * interval '1 day'`))
}

const decisionLog: DecisionLogger = async (entry) => {
  const { tenant, purpose } = (entry.input ?? {}) as { tenant?: unknown; purpose?: unknown }
  if (purpose === 'Show' && entry.error === undefined) return
  if (typeof tenant !== 'string') throw new Error(`The ${entry.path} decision names no tenant`)
  await (await db()).insert(policyDecisions).values({ ...toRow(entry), tenant })
}

const revisions = drizzleRevisions(db, policyRevisions)

const policyFrom = (source: PolicySource | undefined): Policy<Decisions> =>
  createPolicy<Decisions>({
    name: 'fairgarden/delivery',
    standards: STANDARDS,
    source,
    builtIn,
    loggers: [withoutValuesFrom(decisionLog), withoutValuesFrom(sweeping), ...(getConfig().policyLog.stdout ? [jsonLinesLogger()] : [])],
    labels: { service: 'delivery' },
    onRevision: withoutValuesFrom(revisions.record),
  })

let deployed: Policy<Decisions> | undefined
/** What this service was deployed with. */
const asDeployed = (): Policy<Decisions> => (deployed ??= policyFrom(getConfig().policy.source))

const delivered = new WeakMap<PolicySource, Policy<Decisions>>()

/** What a site goes by: the organization's documents as they are now, where procedure has delivered them since this service was deployed. */
const policyAt = async (site: Site): Promise<Policy<Decisions>> => {
  const source = await policies.sourceFor(receivingAt(site))
  if (!source) return asDeployed()
  const policy = delivered.get(source) ?? policyFrom(source)
  delivered.set(source, policy)
  return policy
}

/** Whether somebody looks after deliveries here. Where that cannot be decided, nobody does. */
export const looksAfter = async (site: Site, { sub, member, roles }: Standing, purpose: Purpose): Promise<boolean> => {
  // It is by what somebody is to the organization, so nobody without a role does, whatever it says.
  if (!member || roles.length === 0) return false
  try {
    const { allow } = await (await policyAt(site)).decide('administer', { tenant: site.tenant, user: { name: sub }, purpose, facts: { roles, 'which-app': 'delivery' } })
    return allow === true
  } catch (error) {
    if (!(error instanceof PolicyUnavailableError)) throw error
    logError('[delivery] policy could not be evaluated', error.cause)
    return false
  }
}
