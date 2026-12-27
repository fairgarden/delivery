'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { sendDigestsNow } from '@fairgarden/delivery/lib/deliveries-api'
import { providerAt } from '@fairgarden/delivery/lib/email'
import { href, type Place } from '@fairgarden/delivery/lib/href'
import { mayShowMailbox } from '@fairgarden/delivery/lib/preview'
import { siteOf } from '@fairgarden/delivery/lib/site-request'

/** Has every digest go today. Nobody has to be signed in, as for the page it is on, and it does nothing where email goes any further. */
export async function sendWhatWaits(place: Place): Promise<void> {
  const site = await siteOf(place.tenant)
  if (providerAt(site) === 'mock' && (await mayShowMailbox())) await sendDigestsNow(site)
  revalidatePath(href('/', place), 'layout')
  redirect(href('/dev/mailbox', place))
}
