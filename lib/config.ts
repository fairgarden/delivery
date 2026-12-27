import { createHash } from 'node:crypto'
import path from 'node:path'
import { secretsOf } from '@fairgarden/distribution/secrets'
import { policySourceFromEnv, type PolicySource } from '@fairgarden/policy'
import { readPattern, type Pattern } from './address-pattern.ts'
import type { Source } from './schema.ts'
import type { SealingSecrets } from './sealing.ts'

/**
 * What the delivery service is told by its environment. Read on first use, so
 * a build does not need it. Loaded natively by the CLI too, so it keeps to
 * syntax Node can strip.
 */

const PACKAGE_NAME = '@fairgarden/delivery'

export interface Config {
  /** The monolith mount point, or `''` when running on its own. */
  mount: string
  /** Who it is to the id service, which it proves with a key of its own: see `client-keys.ts`. */
  clientId: string
  /**
   * `FG_DELIVERY_SECRET`, the one in use and the ones either side of it: what
   * the keys in the database are encrypted with, see `sealing.ts`, and the
   * session cookie's keys are made from.
   */
  secrets: SealingSecrets
  /** `FG_OPERATOR_TOKEN`: what whoever runs the deployment has it do something with, once. See `operator.ts`. */
  operatorToken: string | undefined
  /**
   * Encrypt the session cookie: the first seals, and every one opens, so
   * rotating the secret signs nobody out.
   */
  sessionKeys: Uint8Array[]
  databaseUrl: string | undefined
  dataDir: string
  embeddedDatabasePort: number
  /** What email goes out through: see `email.ts`. */
  email: {
    /** `FG_DELIVERY_EMAIL_ADDRESS`: what it is from, and comes back to. Without it none is sent: it has to be one that somebody reads, and only the organization knows which that is. */
    address: Pattern | undefined
    smtpUrl: string | undefined
    ses: SesSettings | undefined
    resendApiKey: string | undefined
    /** `FG_DELIVERY_EMAIL_RATE`: how many go out in a second, all told. */
    perSecond: number
    /** What Resend signs what it says of an email with, and the SNS topic SES says it on. */
    resendWebhookSecret: string | undefined
    sesTopicArn: string | undefined
    /** `FG_DELIVERY_MOCK_EMAIL=true`: the mock mailbox even on a public host. */
    forceMock: boolean
    /** Whether email gets to anybody: on a preview, only with `FG_DELIVERY_PREVIEW_EMAIL=true`. */
    isReal: boolean
  }
  /**
   * Where what goes with a delivery is kept: Vercel Blob when the project has a
   * store, else a bucket on S3, else an embedded S3 in development.
   */
  storage: { blob: boolean; s3: S3Settings | undefined; embeddedPort: number }
  /** How mail for the organization comes in: see `incoming.ts`. */
  inbound: {
    /** `FG_DELIVERY_INBOUND`: what brings it. Without it an answer goes to an inbox of the organization's own, and none comes here. */
    through: Source | undefined
    /** The bucket SES puts it in, and the topic it says so on. */
    sesBucket: string | undefined
    /** Anything else that speaks S3, in its place: for tests. */
    sesEndpoint: string | undefined
    sesTopicArn: string | undefined
    /** Where `pnpm mail listen` waits for a mail server to hand it over. */
    listen: { host: string; port: number }
    /** The site that is told once something came in that way. */
    siteUrl: string | undefined
  }
  /** The organization's policy (`FG_POLICY_*`, shared by every service), or undefined for the built-in rules. */
  policy: { source: PolicySource | undefined }
  /** How long decisions are kept, and whether they also go to standard output. */
  policyLog: { retentionDays: number; stdout: boolean }
  /** How long what was sent is kept, from when it was settled. */
  retentionDays: number
}

/** A bucket on S3, or on anything that speaks it. */
export interface S3Settings {
  bucket: string
  /** Absent for AWS itself. */
  endpoint: string | undefined
  region: string
  accessKeyId: string
  secretAccessKey: string
  sessionToken?: string
}

/** Amazon SES, by its own API. */
export interface SesSettings {
  region: string
  accessKeyId: string
  secretAccessKey: string
  sessionToken?: string
  /** What has SES say what became of each email, where that is set up. */
  configurationSet?: string
}

/** The environment says something that cannot be, in words for whoever set it. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConfigError'
  }
}

export const env = (name: string): string | undefined => process.env[name]?.trim() || undefined
export const trimSlash = (value: string) => value.replace(/\/+$/, '')

/** One app a monolith mounts, as `MONOLITH_APPS` describes it. */
export interface MountedApp {
  mount: string
  /** Whether its routes sit under a tenant segment, so a preview has the tenant after its mount. */
  tenant?: boolean
  /** What its package.json says for the others: here, who it is to the id service, which is what an app that sends anything is. */
  fairgarden?: { policyDeliveries?: boolean; idClient?: { clientId?: string; name?: string | Record<string, string> } }
}

/**
 * Where a monolith mounted each app it serves, this one included, and
 * whether each serves many tenants; empty on its own. Written out in full:
 * a monolith passes these through its `env` config, which Next substitutes
 * only for a literal member access.
 */
export const mountedApps = (): Record<string, MountedApp> => {
  try {
    const apps = JSON.parse(process.env.MONOLITH_APPS ?? '{}') as Record<string, MountedApp>
    const mounts = JSON.parse(process.env.MONOLITH_MOUNTS ?? '{}') as Record<string, string>
    for (const [pkg, mount] of Object.entries(mounts)) apps[pkg] ??= { mount }
    return apps
  } catch {
    return {}
  }
}

export const ID_PACKAGE = '@fairgarden/id'
export const PROCEDURE_PACKAGE = '@fairgarden/procedure'

/**
 * The public URL before any mount, for a deployment serving one tenant:
 * `FG_DELIVERY_URL`, else the Vercel deployment's domain, else localhost.
 * Serving many, each site's is the one its request came to.
 */
export const publicUrl = (): string => {
  const configured = env('FG_DELIVERY_URL')
  if (configured) return trimSlash(configured)
  const production = env('VERCEL_PROJECT_PRODUCTION_URL')
  if (env('VERCEL_ENV') === 'production' && production) return `https://${production}`
  const deployment = env('VERCEL_URL')
  if (deployment) return `https://${deployment}`
  return `http://localhost:${env('PORT') ?? '3050'}`
}

export const isLocal = (url: string): boolean => /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(url)

export const isLocalHost = (hostname: string): boolean =>
  hostname === 'localhost' ||
  hostname.endsWith('.localhost') ||
  hostname === '127.0.0.1' ||
  hostname === '[::1]'

/**
 * Whether this is on a computer it is being worked on, by what it was told: a
 * request can say that it came to `localhost` wherever this is, and here that
 * would open the mock mailbox to whoever says so. One built for production is on
 * such a computer only where `FG_DELIVERY_URL` says that.
 */
export const isAtHome = (): boolean => isLocalHost(new URL(publicUrl()).hostname) && (process.env.NODE_ENV !== 'production' || env('FG_DELIVERY_URL') !== undefined)

/**
 * Whether this is a preview: a deployment of what is still being worked on,
 * beside the one that people use, and often on the same database as that.
 */
export const isPreview = (): boolean => env('VERCEL_ENV') === 'preview'

/**
 * Whether a host is one of this deployment's own, for a request that has its
 * tenant in the path: what is under it is where that tenant's id service and the
 * other apps are taken to be, so it is not for whoever asks to say. Vercel lets
 * nothing through but what is the project's.
 */
export const isOwnHost = (host: string): boolean => {
  const { hostname } = new URL(`http://${host}`)
  return isLocalHost(hostname) || env('VERCEL_ENV') !== undefined || hostname === new URL(publicUrl()).hostname
}

/**
 * Scheme, host and port of the site a request came to. Which port, and whether
 * it was https, is only what whoever sent it says, and what a site is called is
 * signed and kept: so anywhere but on a computer it is being worked on, that is
 * https on the usual port, unless `FG_DELIVERY_URL` is somewhere else.
 */
export const originAt = (host: string, scheme: string): string => {
  const { hostname } = new URL(`http://${host}`)
  if (isLocalHost(hostname) || process.env.NODE_ENV === 'development') return `${scheme}://${host}`
  const known = new URL(publicUrl())
  return isLocalHost(known.hostname) ? `https://${hostname}` : `${known.protocol}//${hostname}${known.port ? `:${known.port}` : ''}`
}

const sesSettings = (): SesSettings | undefined => {
  const region = env('FG_DELIVERY_SES_REGION')
  if (!region) return undefined
  // One pair or the other whole: a token belongs to the keys it came with.
  const own = env('FG_DELIVERY_SES_ACCESS_KEY_ID') ?? env('FG_DELIVERY_SES_SECRET_ACCESS_KEY')
  const accessKeyId = own ? env('FG_DELIVERY_SES_ACCESS_KEY_ID') : env('AWS_ACCESS_KEY_ID')
  const secretAccessKey = own ? env('FG_DELIVERY_SES_SECRET_ACCESS_KEY') : env('AWS_SECRET_ACCESS_KEY')
  const sessionToken = own ? undefined : env('AWS_SESSION_TOKEN')
  if (!accessKeyId || !secretAccessKey) throw new ConfigError('FG_DELIVERY_SES_REGION needs FG_DELIVERY_SES_ACCESS_KEY_ID and FG_DELIVERY_SES_SECRET_ACCESS_KEY')
  const configurationSet = env('FG_DELIVERY_SES_CONFIGURATION_SET')
  return { region, accessKeyId, secretAccessKey, ...(sessionToken ? { sessionToken } : {}), ...(configurationSet ? { configurationSet } : {}) }
}

const s3Settings = (): S3Settings | undefined => {
  const bucket = env('FG_DELIVERY_S3_BUCKET')
  if (!bucket) return undefined
  // One pair or the other whole: a token belongs to the keys it came with.
  const own = env('FG_DELIVERY_S3_ACCESS_KEY_ID') ?? env('FG_DELIVERY_S3_SECRET_ACCESS_KEY')
  const accessKeyId = own ? env('FG_DELIVERY_S3_ACCESS_KEY_ID') : env('AWS_ACCESS_KEY_ID')
  const secretAccessKey = own ? env('FG_DELIVERY_S3_SECRET_ACCESS_KEY') : env('AWS_SECRET_ACCESS_KEY')
  const sessionToken = own ? undefined : env('AWS_SESSION_TOKEN')
  if (!accessKeyId || !secretAccessKey) {
    throw new ConfigError(
      'FG_DELIVERY_S3_BUCKET needs FG_DELIVERY_S3_ACCESS_KEY_ID and FG_DELIVERY_S3_SECRET_ACCESS_KEY'
    )
  }
  const endpoint = env('FG_DELIVERY_S3_ENDPOINT')
  return {
    bucket,
    endpoint: endpoint ? trimSlash(endpoint) : undefined,
    region: env('FG_DELIVERY_S3_REGION') ?? env('AWS_REGION') ?? 'us-east-1',
    accessKeyId,
    secretAccessKey,
    ...(sessionToken ? { sessionToken } : {}),
  }
}

/** `host:port`, or a port alone. */
const listenIn = (name: string, otherwise: string): Config['inbound']['listen'] => {
  const [, host = '0.0.0.0', port] = /^(?:(.+):)?(\d{1,5})$/.exec(env(name) ?? otherwise) ?? []
  if (!port || Number(port) > 65_535) throw new ConfigError(`${name} is a port, or an address and a port: 0.0.0.0:2525`)
  return { host: host.replace(/^\[|\]$/g, ''), port: Number(port) }
}

const emailAddress = (): Pattern | undefined => {
  const written = env('FG_DELIVERY_EMAIL_ADDRESS')
  try {
    return written === undefined ? undefined : readPattern(written)
  } catch (error) {
    throw new ConfigError(`FG_DELIVERY_EMAIL_ADDRESS ${(error as Error).message}`)
  }
}

/** A bucket for it says enough. */
const inboundThrough = (): Source | undefined => {
  const through = env('FG_DELIVERY_INBOUND')?.toLowerCase() ?? (env('FG_DELIVERY_SES_INBOUND_BUCKET') ? 'ses' : undefined)
  if (through === undefined || through === 'smtp') return through
  if (through !== 'ses' && through !== 'resend') throw new ConfigError('FG_DELIVERY_INBOUND is ses, resend, or smtp')
  if (through === 'ses' && !env('FG_DELIVERY_SES_INBOUND_BUCKET')) throw new ConfigError('FG_DELIVERY_INBOUND=ses needs FG_DELIVERY_SES_INBOUND_BUCKET')
  if (through === 'resend' && !env('RESEND_API_KEY')) throw new ConfigError('FG_DELIVERY_INBOUND=resend needs RESEND_API_KEY')
  return through
}

const daysIn = (name: string, otherwise: number): number => {
  const days = Number(env(name) ?? otherwise)
  if (!Number.isFinite(days) || days <= 0) throw new ConfigError(`${name} is a number of days`)
  return days
}

/** Half of what Resend takes, and more than an SES account that is new does: that one says so, and is given less. */
const perSecond = (): number => {
  const rate = Number(env('FG_DELIVERY_EMAIL_RATE') ?? 5)
  if (!Number.isFinite(rate) || rate <= 0) throw new ConfigError('FG_DELIVERY_EMAIL_RATE is how many emails go out in a second: 5')
  return rate
}

let cached: Config | undefined

/**
 * What the whole deployment is told, whichever site a request is for. Where
 * a site is, and the id service it signs in with, are the request's: see
 * `site.ts`.
 */
export const getConfig = (): Config => {
  if (cached) return cached
  const mounted = mountedApps()
  const mount = mounted[PACKAGE_NAME]?.mount ?? ''

  // From its slots once rotated, or as set by hand.
  const { current, ...others } = secretsOf('FG_DELIVERY_SECRET')
  if (current === undefined && !isLocal(publicUrl())) throw new Error('Set FG_DELIVERY_SECRET to a long random value.')
  const secrets = { current: current ?? 'local development only', ...others }

  cached = {
    mount,
    clientId: env('FG_DELIVERY_CLIENT_ID') ?? 'delivery',
    secrets,
    operatorToken: env('FG_OPERATOR_TOKEN'),
    sessionKeys: [secrets.current, ...secrets.retired, ...secrets.upcoming].map((secret) =>
      createHash('sha256').update(secret).digest()
    ),
    databaseUrl: env('FG_DELIVERY_DATABASE_URL') ?? env('DATABASE_URL') ?? env('POSTGRES_URL'),
    // Only for the embedded development database; not traced into a build.
    dataDir: path.resolve(/* turbopackIgnore: true */ env('FG_DELIVERY_DATA_DIR') ?? path.join('.data', 'delivery')),
    embeddedDatabasePort: Number(env('FG_DELIVERY_EMBEDDED_DATABASE_PORT') ?? 54340),
    email: {
      address: emailAddress(),
      smtpUrl: env('FG_DELIVERY_SMTP_URL'),
      ses: sesSettings(),
      resendApiKey: env('RESEND_API_KEY'),
      perSecond: perSecond(),
      resendWebhookSecret: env('FG_DELIVERY_RESEND_WEBHOOK_SECRET'),
      sesTopicArn: env('FG_DELIVERY_SES_TOPIC_ARN'),
      forceMock: env('FG_DELIVERY_MOCK_EMAIL') === 'true',
      isReal: !isPreview() || env('FG_DELIVERY_PREVIEW_EMAIL') === 'true',
    },
    storage: {
      // What files-sdk looks for: a token, or a store read with the deployment's own identity.
      blob: Boolean(env('BLOB_READ_WRITE_TOKEN') ?? env('BLOB_STORE_ID')),
      s3: s3Settings(),
      embeddedPort: Number(env('FG_DELIVERY_EMBEDDED_S3_PORT') ?? 54341),
    },
    inbound: {
      through: inboundThrough(),
      sesBucket: env('FG_DELIVERY_SES_INBOUND_BUCKET'),
      sesEndpoint: env('FG_DELIVERY_SES_INBOUND_ENDPOINT'),
      sesTopicArn: env('FG_DELIVERY_SES_INBOUND_TOPIC_ARN') ?? env('FG_DELIVERY_SES_TOPIC_ARN'),
      listen: listenIn('FG_DELIVERY_SMTP_LISTEN', '0.0.0.0:2525'),
      siteUrl: env('FG_DELIVERY_SMTP_SITE_URL') ?? env('FG_DELIVERY_URL'),
    },
    policy: { source: policySourceFromEnv() },
    policyLog: { retentionDays: daysIn('FG_DELIVERY_POLICY_LOG_RETENTION_DAYS', 400), stdout: env('FG_DELIVERY_POLICY_LOG_STDOUT') === 'true' },
    retentionDays: daysIn('FG_DELIVERY_RETENTION_DAYS', 400),
  }
  return cached
}
