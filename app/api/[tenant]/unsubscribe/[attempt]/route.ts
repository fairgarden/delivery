import { href } from '@fairgarden/delivery/lib/href'
import { askToStop, stop } from '@fairgarden/delivery/lib/unsubscribe'

// Where a mail program says that whoever got an email wants no more like it: see lib/unsubscribe.ts.
type Params = { params: Promise<{ tenant: string; attempt: string }> }

export const POST = async (request: Request, { params }: Params) => {
  const { tenant, attempt } = await params
  return stop(request, tenant, attempt)
}

export const GET = async (request: Request, { params }: Params) => {
  const { tenant, attempt } = await params
  return askToStop(request, tenant, attempt, () => href(`/preferences/stop/${attempt}`, { tenant }))
}
