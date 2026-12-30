'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { choicesFrom } from '@fairgarden/delivery/lib/choices-form'
import { seeToTheRest } from '@fairgarden/delivery/lib/deliveries-api'
import { href, type Place } from '@fairgarden/delivery/lib/href'
import { choicesOf, heardBy, saveChoices, stopFrom } from '@fairgarden/delivery/lib/preferences'
import { currentSession } from '@fairgarden/delivery/lib/session'
import { paperDigestsOf } from '@fairgarden/delivery/lib/settings'
import { siteOf } from '@fairgarden/delivery/lib/site-request'
import { STAYS, type Unsent } from '@fairgarden/delivery/lib/unsent'
import { orStays } from '@fairgarden/delivery/lib/viewer'

/** How they like to hear from the organization, as they say it themselves. */
export async function saveMine(place: Place, /** Whose page it was as they opened it: somebody else may have signed in here since. */ whose: string, _before: Unsent | null, form: FormData): Promise<Unsent> {
  const site = await siteOf(place.tenant)
  const session = await currentSession(site)
  if (!session) return orStays(site, place, '/preferences', form)
  if (session.sub !== whose) {
    if (form.has(STAYS)) return 'someone-else'
    redirect(href('/preferences', place))
  }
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
