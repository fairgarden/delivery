'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { href, type Place } from '@fairgarden/delivery/lib/href'
import { isDomestic, savePaperDigests, saveReturnTo } from '@fairgarden/delivery/lib/settings'
import { siteOf } from '@fairgarden/delivery/lib/site-request'
import { overseerActing } from '@fairgarden/delivery/lib/viewer'

/** What was typed, given back when it was not saved: nobody types an address twice. */
export type Typed = Partial<Record<'name' | 'street' | 'city' | 'state' | 'zip' | 'country', string>>

/** Where a letter comes back to, for every envelope from now on. Goes back to the page once it is saved. */
export async function saveAddress(place: Place, _before: Typed | null, form: FormData): Promise<Typed> {
  const site = await siteOf(place.tenant)
  const overseer = await overseerActing(site)
  if (!overseer) redirect(href('/', place))
  const said = (name: keyof Typed) => String(form.get(name) ?? '').trim().slice(0, 300) || undefined
  const typed: Typed = { name: said('name'), street: said('street'), city: said('city'), state: said('state'), zip: said('zip'), country: said('country') }
  // Elsewhere there may be no state, and no code.
  if (!typed.street || !typed.city || (isDomestic(typed) && !(typed.state && typed.zip))) return typed
  await saveReturnTo(site.tenant, overseer.sub, { name: typed.name ?? null, address: { street_address: typed.street, locality: typed.city, region: typed.state, postal_code: typed.zip, country: typed.country } })
  revalidatePath(href('/', place), 'layout')
  redirect(href('/settings?said=saved', place))
}

/** Whether somebody here prints a digest for whoever would rather have theirs on paper. */
export async function saveDigests(place: Place, form: FormData): Promise<void> {
  const site = await siteOf(place.tenant)
  const overseer = await overseerActing(site)
  if (!overseer) redirect(href('/', place))
  await savePaperDigests(site.tenant, overseer.sub, form.get('paper') === 'yes')
  revalidatePath(href('/', place), 'layout')
  redirect(href('/settings?said=digests', place))
}
