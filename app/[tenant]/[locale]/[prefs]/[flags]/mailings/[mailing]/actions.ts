'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { seeToTheRest } from '@fairgarden/delivery/lib/deliveries-api'
import { href, type Place } from '@fairgarden/delivery/lib/href'
import { sendRest, setRestAside, stop } from '@fairgarden/delivery/lib/mailings'
import { siteOf } from '@fairgarden/delivery/lib/site-request'
import { overseerActing } from '@fairgarden/delivery/lib/viewer'

/**
 * Do something with all of a mailing that it can be done with, as whoever is
 * signed in: asked again as they act whether it is theirs to do. Back to its
 * page, which says how that went by the `said` in its address: see `SAID` there.
 */
const doing = async (place: Place, id: string, said: string, act: (tenant: string, by: string) => Promise<number>): Promise<never> => {
  const site = await siteOf(place.tenant)
  const overseer = await overseerActing(site)
  if (!overseer) redirect(href('/', place))
  const done = await act(site.tenant, overseer.sub)
  if (done > 0 && said === 'again') seeToTheRest(site)
  revalidatePath(href('/', place), 'layout')
  redirect(href(`/mailings/${encodeURIComponent(id)}?said=${done > 0 ? said : 'moved-on'}`, place))
}

export async function sendNoMore(place: Place, id: string): Promise<void> {
  await doing(place, id, 'stopped', (tenant, by) => stop(tenant, id, by))
}

export async function sendToRest(place: Place, id: string, form: FormData): Promise<void> {
  await doing(place, id, 'again', (tenant, by) => sendRest(tenant, id, by, form.get('method') === 'Mail' ? 'Mail' : 'Email'))
}

export async function setAside(place: Place, id: string): Promise<void> {
  await doing(place, id, 'cancelled', (tenant, by) => setRestAside(tenant, id, by))
}
