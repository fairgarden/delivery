import { fileKey, keptAt } from '@fairgarden/delivery/lib/files'
import { findMailing } from '@fairgarden/delivery/lib/mailings'
import { toPrint } from '@fairgarden/delivery/lib/shown'
import { overseerAsking } from '@fairgarden/delivery/lib/viewer'

type Params = { params: Promise<{ tenant: string; mailing: string; place: string }> }

/** One of the files that go with a mailing, to look at. */
export const GET = async (request: Request, { params }: Params) => {
  const { tenant, mailing, place } = await params
  const { site } = (await overseerAsking(request, tenant)) ?? {}
  const found = site && /^\d{1,2}$/.test(place) ? await findMailing(site.tenant, mailing) : undefined
  const file = found?.mailing.files[Number(place)]
  if (!site || !file) return new Response('Not found', { status: 404 })
  return toPrint(file.name ?? place, file.type, await keptAt(fileKey(site.tenant, mailing, Number(place))))
}
