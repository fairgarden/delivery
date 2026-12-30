'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { cameBack, cancel, mailed, MovedOn, received, sendAgain } from '@fairgarden/delivery/lib/deliveries'
import { seeToTheRest } from '@fairgarden/delivery/lib/deliveries-api'
import { href, type Place } from '@fairgarden/delivery/lib/href'
import { notedIn, type NotNoted } from '@fairgarden/delivery/lib/noted'
import { METHODS, type Method } from '@fairgarden/delivery/lib/schema'
import { sendOneAtOnce } from '@fairgarden/delivery/lib/scheduled'
import { siteOf } from '@fairgarden/delivery/lib/site-request'
import type { Unsent } from '@fairgarden/delivery/lib/unsent'
import { orStays, overseerActing, turnedAway } from '@fairgarden/delivery/lib/viewer'

/** What each says it did, on the page it goes back to: see `SAID` there. */
type Said = 'mailed' | 'delivered' | 'came-back' | 'again' | 'now' | 'a-letter' | 'waits' | 'cancelled' | 'moved-on'

/**
 * Do something with a delivery, as whoever is signed in: asked again as they
 * act whether it is theirs to do. Back to its page, which says how that went.
 * With a `form` that they typed something in, one who is signed out stays there;
 * and so does whoever typed what will not do.
 */
const doing = async (place: Place, id: string, act: (tenant: string, by: string) => Promise<Said | NotNoted>, form?: FormData): Promise<Unsent | NotNoted> => {
  const site = await siteOf(place.tenant)
  const overseer = await overseerActing(site)
  const page = `/deliveries/${encodeURIComponent(id)}`
  if (!overseer) return form ? orStays(site, place, page, form) : turnedAway(site, place, page)
  let said: Said | NotNoted
  try {
    said = await act(site.tenant, overseer.sub)
  } catch (error) {
    if (!(error instanceof MovedOn)) throw error
    said = 'moved-on'
  }
  if (typeof said !== 'string') return said
  if (['again', 'now', 'a-letter', 'waits'].includes(said)) seeToTheRest(site)
  revalidatePath(href('/', place), 'layout')
  redirect(href(`${page}?said=${said}`, place))
}

export async function markMailed(place: Place, id: string, certified: boolean, _before: NotNoted | Unsent | null, form: FormData): Promise<NotNoted | Unsent> {
  const noted = notedIn(form, { certified })
  return doing(
    place,
    id,
    async (tenant, by) => {
      if ('wrong' in noted) return noted
      await mailed(tenant, id, by, { on: noted.on, tracking: noted.number })
      return 'mailed'
    },
    form
  )
}

export async function markReceived(place: Place, id: string, _before: NotNoted | Unsent | null, form: FormData): Promise<NotNoted | Unsent> {
  const noted = notedIn(form)
  return doing(
    place,
    id,
    async (tenant, by) => {
      if ('wrong' in noted) return noted
      await received(tenant, id, by, { on: noted.on, who: noted.who })
      return 'delivered'
    },
    form
  )
}

export async function markCameBack(place: Place, id: string): Promise<void> {
  await doing(place, id, async (tenant, by) => {
    await cameBack(tenant, id, by)
    return 'came-back'
  })
}

/** That way again, or another: `early` where its time has not come, which an email waits for and a letter does not. */
export async function again(place: Place, id: string, early: boolean, form: FormData): Promise<void> {
  const method = String(form.get('method')) as Method
  await doing(place, id, async (tenant, by) => {
    if (!METHODS.includes(method)) return 'moved-on'
    await sendAgain(tenant, id, by, method)
    return !early || method === 'InPerson' ? 'again' : method === 'Email' ? 'waits' : 'a-letter'
  })
}

/** An email that waits for its time, now. */
export async function sendNow(place: Place, id: string): Promise<void> {
  await doing(place, id, async (tenant, by) => {
    await sendOneAtOnce(tenant, id, by)
    return 'now'
  })
}

export async function setAside(place: Place, id: string): Promise<void> {
  await doing(place, id, async (tenant, by) => {
    await cancel(tenant, id, by)
    return 'cancelled'
  })
}
