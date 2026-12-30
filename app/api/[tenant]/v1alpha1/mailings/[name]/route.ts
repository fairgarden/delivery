import { changeMailing, describeMailing, takeBackMailing } from '@fairgarden/delivery/lib/deliveries-api'

type Params = { params: Promise<{ tenant: string; name: string }> }

/** Long enough to be well into a long list once the app has its answer, where it is to go now after all. */
export const maxDuration = 300

// How far along it is, for the app that sent it: see lib/deliveries-api.ts.
export const GET = async (request: Request, { params }: Params) => {
  const { tenant, name } = await params
  return describeMailing(request, tenant, name)
}

// Another time for one that waits, from that app: see lib/scheduled.ts.
export const PATCH = async (request: Request, { params }: Params) => {
  const { tenant, name } = await params
  return changeMailing(request, tenant, name)
}

// And what has not gone, taken back.
export const DELETE = async (request: Request, { params }: Params) => {
  const { tenant, name } = await params
  return takeBackMailing(request, tenant, name)
}
