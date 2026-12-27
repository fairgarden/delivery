import { originalOf } from '@fairgarden/delivery/lib/incoming'
import { toKeep } from '@fairgarden/delivery/lib/shown'
import { overseerAsking } from '@fairgarden/delivery/lib/viewer'

type Params = { params: Promise<{ tenant: string; message: string }> }

/** A message as it arrived, to save: any mail program opens it. */
export const GET = async (request: Request, { params }: Params) => {
  const { tenant, message } = await params
  const { site } = (await overseerAsking(request, tenant)) ?? {}
  const original = site && (await originalOf(site.tenant, message))
  return original ? toKeep('message.eml', original) : new Response('Not found', { status: 404 })
}
