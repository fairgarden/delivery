import { fileOf } from '@fairgarden/delivery/lib/incoming'
import { toKeep } from '@fairgarden/delivery/lib/shown'
import { overseerAsking } from '@fairgarden/delivery/lib/viewer'

type Params = { params: Promise<{ tenant: string; message: string; place: string }> }

/** What came with a message, to save. It is from anybody at all, so no browser opens it here. */
export const GET = async (request: Request, { params }: Params) => {
  const { tenant, message, place } = await params
  const { site } = (await overseerAsking(request, tenant)) ?? {}
  const file = site && /^\d{1,3}$/.test(place) ? await fileOf(site.tenant, message, Number(place)) : undefined
  return file ? toKeep(file.name ?? place, file.content) : new Response('Not found', { status: 404 })
}
