'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { seeToTheRest } from '@fairgarden/delivery/lib/deliveries-api'
import { passTo } from '@fairgarden/delivery/lib/handoff'
import { href, type Place } from '@fairgarden/delivery/lib/href'
import { siteOf } from '@fairgarden/delivery/lib/site-request'
import { overseerActing, turnedAway } from '@fairgarden/delivery/lib/viewer'

/** Give a message to an app, as whoever is signed in: asked again as they act whether it is theirs to do. */
export async function pass(place: Place, id: string, form: FormData): Promise<void> {
  const site = await siteOf(place.tenant)
  if (!(await overseerActing(site))) return turnedAway(site, place, `/incoming/${encodeURIComponent(id)}`)
  const passed = await passTo(site, id, String(form.get('app') ?? ''))
  if (passed) seeToTheRest(site)
  revalidatePath(href('/', place), 'layout')
  redirect(href(`/incoming/${encodeURIComponent(id)}?said=${passed ? 'passed' : 'not-passed'}`, place))
}
