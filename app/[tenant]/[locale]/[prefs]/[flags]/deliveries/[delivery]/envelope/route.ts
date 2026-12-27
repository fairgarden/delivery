import { addressNow } from '@fairgarden/delivery/lib/deliveries'
import { envelopeFor } from '@fairgarden/delivery/lib/envelope'
import { returnToOf } from '@fairgarden/delivery/lib/settings'
import { letterPage } from '@fairgarden/delivery/lib/shown'
import { overseerAsking } from '@fairgarden/delivery/lib/viewer'

type Params = { params: Promise<{ tenant: string; delivery: string }> }

/** The envelope for a letter, to print: with their address as the id service has it now. */
export const GET = async (request: Request, { params }: Params) => {
  const { tenant, delivery } = await params
  const { site, sub } = (await overseerAsking(request, tenant)) ?? {}
  const to = site && sub ? await addressNow(site, delivery, sub) : undefined
  if (!site || !to?.address) return new Response('Not found', { status: 404 })
  return letterPage(envelopeFor({ name: to.name, address: to.address }, await returnToOf(site.tenant)), "default-src 'none'; style-src 'unsafe-inline'")
}
