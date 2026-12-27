import { filesUnder, findDelivery } from '@fairgarden/delivery/lib/deliveries'
import { fileKey, keptAt } from '@fairgarden/delivery/lib/files'
import { toPrint } from '@fairgarden/delivery/lib/shown'
import { overseerAsking } from '@fairgarden/delivery/lib/viewer'

type Params = { params: Promise<{ tenant: string; delivery: string; place: string }> }

/** One of the files that go with a delivery, to print or to look at. */
export const GET = async (request: Request, { params }: Params) => {
  const { tenant, delivery, place } = await params
  const { site } = (await overseerAsking(request, tenant)) ?? {}
  const found = site && /^\d{1,2}$/.test(place) ? await findDelivery(site.tenant, delivery) : undefined
  const file = found?.delivery.files[Number(place)]
  if (!site || !file) return new Response('Not found', { status: 404 })
  return toPrint(file.name ?? place, file.type, await keptAt(fileKey(site.tenant, filesUnder(found!.delivery), Number(place))))
}
