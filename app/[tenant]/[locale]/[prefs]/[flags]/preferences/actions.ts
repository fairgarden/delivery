'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { choicesFrom } from '@fairgarden/delivery/lib/choices-form'
import { seeToTheRest } from '@fairgarden/delivery/lib/deliveries-api'
import { href, signInHref, type Place } from '@fairgarden/delivery/lib/href'
import { choicesOf, heardBy, saveChoices, stopFrom } from '@fairgarden/delivery/lib/preferences'
import { currentSession } from '@fairgarden/delivery/lib/session'
import { paperDigestsOf } from '@fairgarden/delivery/lib/settings'
import { siteOf } from '@fairgarden/delivery/lib/site-request'

/** How they like to hear from the organization, as they say it themselves. */
export async function saveMine(place: Place, form: FormData): Promise<void> {
  const site = await siteOf(place.tenant)
  const session = await currentSession(site)
  if (!session) redirect(signInHref(place, '/preferences'))
  const { tenant } = site
  const [kept, paper] = await Promise.all([choicesOf(tenant, session.sub), paperDigestsOf(tenant)])
  await saveChoices(tenant, session.sub, session.sub, choicesFrom(form, await heardBy(tenant, session.sub, kept), paper))
  seeToTheRest(site)
  revalidatePath(href('/', place), 'layout')
  redirect(href('/preferences?said=saved', place))
}

/** They want no more of it, by the link in an email: whoever has that is who got it, signed in or not. With `topic`, of what is about that alone. */
export async function stopIt(place: Place, attempt: string, topic: string | null): Promise<void> {
  const site = await siteOf(place.tenant)
  await stopFrom(site.tenant, attempt, topic ?? undefined)
  // What was held only for as long as they wanted news goes now.
  seeToTheRest(site)
  redirect(href(`/preferences/stop/${encodeURIComponent(attempt)}?said=stopped`, place))
}
