import { describeMailingDeliveries } from '@fairgarden/delivery/lib/deliveries-api'

// What became of each of them, for the app that sent it: see lib/deliveries-api.ts.
export const GET = async (request: Request, { params }: { params: Promise<{ tenant: string; name: string }> }) => {
  const { tenant, name } = await params
  return describeMailingDeliveries(request, tenant, name)
}
