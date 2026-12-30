'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { href, type Place } from '@fairgarden/delivery/lib/href'
import { isDomestic, savePaperDigests, saveReturnTo } from '@fairgarden/delivery/lib/settings'
import { siteOf } from '@fairgarden/delivery/lib/site-request'
import type { Unsent } from '@fairgarden/delivery/lib/unsent'
import { orStays, overseerActing, turnedAway } from '@fairgarden/delivery/lib/viewer'

export type Typed = Partial<Record<'name' | 'street' | 'city' | 'state' | 'zip' | 'country', string>>

/** What there is still to type, and what was typed, given back: nobody types an address twice. */
export interface NotSaved {
  missing: (keyof Typed)[]
  typed: Typed
}

/** Where a letter comes back to, for every envelope from now on. Goes back to the page once it is saved. */
export async function saveAddress(place: Place, _before: NotSaved | Unsent | null, form: FormData): Promise<NotSaved | Unsent> {
  const site = await siteOf(place.tenant)
  const overseer = await overseerActing(site)
  if (!overseer) return orStays(site, place, '/settings', form)
  const said = (name: keyof Typed) => String(form.get(name) ?? '').trim().slice(0, 300) || undefined
  const typed: Typed = { name: said('name'), street: said('street'), city: said('city'), state: said('state'), zip: said('zip'), country: said('country') }
  const { name, street, city, state, zip, country } = typed
  // Elsewhere there may be no state, and no code.
  const needed: readonly (keyof Typed)[] = isDomestic(typed) ? ['street', 'city', 'state', 'zip'] : ['street', 'city']
  const missing = needed.filter((each) => !typed[each])
  if (!street || !city || missing.length > 0) return { missing, typed }
  await saveReturnTo(site.tenant, overseer.sub, { name: name ?? null, address: { street_address: street, locality: city, region: state, postal_code: zip, country } })
  revalidatePath(href('/', place), 'layout')
  redirect(href('/settings?said=saved', place))
}

/** Whether somebody here prints a digest for whoever would rather have theirs on paper. */
export async function saveDigests(place: Place, form: FormData): Promise<void> {
  const site = await siteOf(place.tenant)
  const overseer = await overseerActing(site)
  if (!overseer) return turnedAway(site, place, '/settings')
  await savePaperDigests(site.tenant, overseer.sub, form.get('paper') === 'yes')
  revalidatePath(href('/', place), 'layout')
  redirect(href('/settings?said=digests', place))
}
