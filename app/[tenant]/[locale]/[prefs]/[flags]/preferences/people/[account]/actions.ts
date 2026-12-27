'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { choicesFrom } from '@fairgarden/delivery/lib/choices-form'
import { seeToTheRest } from '@fairgarden/delivery/lib/deliveries-api'
import { href, type Place } from '@fairgarden/delivery/lib/href'
import { choicesOf, saveChoices, somebodyAt, writersTo } from '@fairgarden/delivery/lib/preferences'
import { paperDigestsOf } from '@fairgarden/delivery/lib/settings'
import { siteOf } from '@fairgarden/delivery/lib/site-request'
import { overseerActing } from '@fairgarden/delivery/lib/viewer'

/** What somebody said when they were asked, as whoever asked them writes it down. */
export async function saveTheirs(place: Place, account: string, form: FormData): Promise<void> {
  const site = await siteOf(place.tenant)
  const overseer = await overseerActing(site)
  if (!overseer) redirect(href('/', place))
  const { tenant } = site
  if (!(await somebodyAt(tenant, account))) redirect(href('/preferences/people', place))
  const [kept, paper] = await Promise.all([choicesOf(tenant, account), paperDigestsOf(tenant)])
  await saveChoices(tenant, account, overseer.sub, choicesFrom(form, await writersTo(tenant, account, kept), paper))
  seeToTheRest(site)
  revalidatePath(href('/', place), 'layout')
  redirect(href(`/preferences/people/${encodeURIComponent(account)}?said=saved`, place))
}
