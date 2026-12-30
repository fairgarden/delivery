'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { href, type Place } from '@fairgarden/delivery/lib/href'
import { putAway } from '@fairgarden/delivery/lib/scheduled'
import { siteOf } from '@fairgarden/delivery/lib/site-request'
import { overseerActing, turnedAway } from '@fairgarden/delivery/lib/viewer'

/** Letters that were printed in vain are off the desk: nobody has to be told of them any more. */
export async function markPutAway(place: Place): Promise<void> {
  const site = await siteOf(place.tenant)
  const overseer = await overseerActing(site)
  if (!overseer) return turnedAway(site, place, '/')
  const count = await putAway(site.tenant, overseer.sub)
  revalidatePath(href('/', place), 'layout')
  redirect(href(count > 0 ? '/?said=put-away' : '/', place))
}
