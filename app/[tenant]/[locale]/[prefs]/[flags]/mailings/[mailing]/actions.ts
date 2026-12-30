'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { seeToTheRest } from '@fairgarden/delivery/lib/deliveries-api'
import { href, type Place } from '@fairgarden/delivery/lib/href'
import { sendRest, setRestAside, stop } from '@fairgarden/delivery/lib/mailings'
import { sendAtOnce, stopEarly } from '@fairgarden/delivery/lib/scheduled'
import { siteOf } from '@fairgarden/delivery/lib/site-request'
import { overseerActing, turnedAway } from '@fairgarden/delivery/lib/viewer'

type Said = 'stopped' | 'now' | 'now-or-digest' | 'in-digests' | 'nothing-waits' | 'again' | 'cancelled' | 'moved-on'

/** That it was done, where it was to anybody. */
const where = async (said: Said, done: Promise<number>): Promise<Said | undefined> => ((await done) > 0 ? said : undefined)

/**
 * Do something with all of a mailing that it can be done with, as whoever is
 * signed in: asked again as they act whether it is theirs to do. Back to its
 * page, which says how that went by the `said` in its address: see `SAID` there.
 * What there was nothing left to do with has moved on, or is `otherwise`.
 */
const doing = async (place: Place, id: string, act: (tenant: string, by: string) => Promise<Said | undefined>, otherwise: Said = 'moved-on'): Promise<never> => {
  const site = await siteOf(place.tenant)
  const overseer = await overseerActing(site)
  if (!overseer) return turnedAway(site, place, `/mailings/${encodeURIComponent(id)}`)
  const said = (await act(site.tenant, overseer.sub)) ?? otherwise
  if (['again', 'now', 'now-or-digest', 'in-digests'].includes(said)) seeToTheRest(site)
  revalidatePath(href('/', place), 'layout')
  redirect(href(`/mailings/${encodeURIComponent(id)}?said=${said}`, place))
}

export async function sendNoMore(place: Place, id: string): Promise<void> {
  await doing(place, id, (tenant, by) => where('stopped', stop(tenant, id, by)))
}

/** What waits for its time: the emails, now, or with each person's digest. Which it is of one alone is theirs to say, and not said. */
export async function sendNow(place: Place, id: string): Promise<void> {
  await doing(
    place,
    id,
    async (tenant, by) => {
      const goes = await sendAtOnce(tenant, id, by)
      if (!goes) return undefined
      const now = goes.byItself + goes.onPaper
      return now + goes.inDigest === 1 ? 'now-or-digest' : now > 0 ? 'now' : 'in-digests'
    },
    'nothing-waits'
  )
}

/** Or nothing of it that is still here: its time may come while they are asked, and then it is as `sendNoMore`. */
export async function stopWaiting(place: Place, id: string): Promise<void> {
  await doing(place, id, async (tenant, by) => (await where('stopped', stopEarly(tenant, id, by))) ?? where('stopped', stop(tenant, id, by)))
}

export async function sendToRest(place: Place, id: string, form: FormData): Promise<void> {
  await doing(place, id, (tenant, by) => where('again', sendRest(tenant, id, by, form.get('method') === 'Mail' ? 'Mail' : 'Email')))
}

export async function setAside(place: Place, id: string): Promise<void> {
  await doing(place, id, (tenant, by) => where('cancelled', setRestAside(tenant, id, by)))
}
