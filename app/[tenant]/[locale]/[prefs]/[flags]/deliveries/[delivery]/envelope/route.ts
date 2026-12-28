import { redirect } from 'next/navigation'
import { addressNow } from '@fairgarden/delivery/lib/address-now'
import { envelopeFor } from '@fairgarden/delivery/lib/envelope'
import { href } from '@fairgarden/delivery/lib/href'
import { returnToOf } from '@fairgarden/delivery/lib/settings'
import { letterPage } from '@fairgarden/delivery/lib/shown'
import { overseerAsking } from '@fairgarden/delivery/lib/viewer'

type Params = { params: Promise<{ tenant: string; locale: string; delivery: string }> }

/** The envelope for a letter, to print: with where they are as the id service has it now, which is kept nowhere here. Where it cannot be had, the letter's own page says why; or *To do*, where there is no such letter any more. */
export const GET = async (request: Request, { params }: Params) => {
  const { tenant, locale, delivery } = await params
  const { site, sub } = (await overseerAsking(request, tenant)) ?? {}
  const to = site && sub ? await addressNow(site, delivery, sub) : undefined
  if (!site || !to) return new Response('Not found', { status: 404 })
  if (to === 'put-back') redirect(href('/?said=put-back', { tenant, locale }))
  if (typeof to === 'string') redirect(href(`/deliveries/${encodeURIComponent(delivery)}?said=${to}`, { tenant, locale }))
  return letterPage(envelopeFor(to, await returnToOf(site.tenant)), "default-src 'none'; style-src 'unsafe-inline'")
}
