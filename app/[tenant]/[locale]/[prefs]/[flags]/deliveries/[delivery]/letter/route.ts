import { letterOf } from '@fairgarden/delivery/lib/deliveries'
import { letterPage, letterPolicy } from '@fairgarden/delivery/lib/shown'
import { overseerAsking } from '@fairgarden/delivery/lib/viewer'

type Params = { params: Promise<{ tenant: string; delivery: string }> }

/** A letter to print, whole: with whatever is blacked out elsewhere, as it has to reach whoever it is for. Whoever opens it is written down. */
export const GET = async (request: Request, { params }: Params) => {
  const { tenant, delivery } = await params
  const { site, sub } = (await overseerAsking(request, tenant)) ?? {}
  const letter = site && sub ? await letterOf(site.tenant, delivery, sub) : undefined
  return site && letter ? letterPage(letter.html, letterPolicy(site)) : new Response('Not found', { status: 404 })
}
