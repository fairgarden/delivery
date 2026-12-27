import { eq, sql } from 'drizzle-orm'
import { db, type Executor } from './db.ts'
import { settings, type PostalAddress } from './schema.ts'

/** What goes in the corner of every envelope: who a letter is from, and where it comes back to. */
export interface ReturnTo {
  name: string | null
  address: PostalAddress | null
}

export const returnToOf = async (tenant: string): Promise<ReturnTo> => {
  const [kept] = await (await db()).select().from(settings).where(eq(settings.tenant, tenant))
  return { name: kept?.returnName ?? null, address: kept?.returnAddress ?? null }
}

export const saveReturnTo = async (tenant: string, by: string, { name, address }: ReturnTo): Promise<void> => {
  const values = { returnName: name, returnAddress: address, updatedBy: by }
  await (await db())
    .insert(settings)
    .values({ tenant, ...values })
    .onConflictDoUpdate({ target: settings.tenant, set: { ...values, updatedAt: sql`now()` } })
}

/** Whether somebody here prints a digest for whoever would rather have it on paper. */
export const paperDigestsOf = async (tenant: string, database?: Executor): Promise<boolean> => {
  const [kept] = await (database ?? (await db())).select({ paper: settings.paperDigests }).from(settings).where(eq(settings.tenant, tenant))
  return kept?.paper ?? false
}

export const savePaperDigests = async (tenant: string, by: string, paperDigests: boolean): Promise<void> => {
  const values = { paperDigests, updatedBy: by }
  await (await db())
    .insert(settings)
    .values({ tenant, ...values })
    .onConflictDoUpdate({ target: settings.tenant, set: { ...values, updatedAt: sql`now()` } })
}

/** An address as it is written on an envelope, a line at a time: the post office's own way, capitals aside. */
export const linesOf = ({ street_address, locality, region, postal_code, country }: PostalAddress): string[] =>
  [
    ...(street_address ?? '').split(/\r?\n/),
    [[locality, region].filter(Boolean).join(', '), postal_code].filter(Boolean).join(' '),
    // Said only where the letter leaves the country it is written in.
    country && !isDomestic({ country }) ? country : '',
  ].flatMap((line) => line.trim() || [])

/** Whether it is in the United States, which is as far as Certified Mail goes. One that names no country is taken to be. */
export const isDomestic = ({ country }: Pick<PostalAddress, 'country'>): boolean => !country || /^(?:usa?|u\.s\.(?:a\.)?|(?:the\s+)?united states(?: of america)?)$/i.test(country.trim())
