'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { cameBack, cancel, mailed, MovedOn, received, sendAgain } from '@fairgarden/delivery/lib/deliveries'
import { seeToTheRest } from '@fairgarden/delivery/lib/deliveries-api'
import { href, type Place } from '@fairgarden/delivery/lib/href'
import { METHODS, type Method } from '@fairgarden/delivery/lib/schema'
import { siteOf } from '@fairgarden/delivery/lib/site-request'
import { overseerActing } from '@fairgarden/delivery/lib/viewer'

/** What each says it did, on the page it goes back to: see `SAID` there. */
type Said = 'mailed' | 'delivered' | 'came-back' | 'again' | 'cancelled' | 'moved-on' | 'bad-date' | 'bad-number'

/**
 * Do something with a delivery, as whoever is signed in: asked again as they
 * act whether it is theirs to do. Back to its page, which says how that went.
 */
const doing = async (place: Place, id: string, act: (tenant: string, by: string) => Promise<Said>): Promise<never> => {
  const site = await siteOf(place.tenant)
  const overseer = await overseerActing(site)
  if (!overseer) redirect(href('/', place))
  let said: Said
  try {
    said = await act(site.tenant, overseer.sub)
  } catch (error) {
    if (!(error instanceof MovedOn)) throw error
    said = 'moved-on'
  }
  if (said === 'again') seeToTheRest(site)
  revalidatePath(href('/', place), 'layout')
  redirect(href(`/deliveries/${encodeURIComponent(id)}?said=${said}`, place))
}

const words = (form: FormData, name: string): string | null => String(form.get(name) ?? '').trim().slice(0, 200) || null

/** The day something happened: a real one, and not one to come, wherever in the world today is. */
const dayIn = (form: FormData): string | undefined => {
  const day = String(form.get('on') ?? '')
  const at = Date.parse(`${day}T00:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== day) return undefined
  return at > Date.now() + 14 * 60 * 60 * 1000 || at < Date.now() - 366 * 24 * 60 * 60 * 1000 ? undefined : day
}

export async function markMailed(place: Place, id: string, certified: boolean, form: FormData): Promise<void> {
  const on = dayIn(form)
  // As it is printed on the receipt, in groups of four.
  const number = (words(form, 'number') ?? '').replace(/[\s-]/g, '')
  await doing(place, id, async (tenant, by) => {
    if (!on) return 'bad-date'
    if (certified && !/^\d{20,22}$/.test(number)) return 'bad-number'
    await mailed(tenant, id, by, { on, tracking: certified ? number : null })
    return 'mailed'
  })
}

export async function markReceived(place: Place, id: string, form: FormData): Promise<void> {
  const on = dayIn(form)
  await doing(place, id, async (tenant, by) => {
    if (!on) return 'bad-date'
    await received(tenant, id, by, { on, who: words(form, 'who') })
    return 'delivered'
  })
}

export async function markCameBack(place: Place, id: string): Promise<void> {
  await doing(place, id, async (tenant, by) => {
    await cameBack(tenant, id, by)
    return 'came-back'
  })
}

export async function again(place: Place, id: string, form: FormData): Promise<void> {
  const method = String(form.get('method')) as Method
  await doing(place, id, async (tenant, by) => {
    if (!METHODS.includes(method)) return 'moved-on'
    await sendAgain(tenant, id, by, method)
    return 'again'
  })
}

export async function setAside(place: Place, id: string): Promise<void> {
  await doing(place, id, async (tenant, by) => {
    await cancel(tenant, id, by)
    return 'cancelled'
  })
}
