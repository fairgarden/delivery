import { describeMailing } from '@fairgarden/delivery/lib/deliveries-api'

// How far along it is, for the app that sent it: see lib/deliveries-api.ts.
export const GET = async (request: Request, { params }: { params: Promise<{ tenant: string; name: string }> }) => {
  const { tenant, name } = await params
  return describeMailing(request, tenant, name)
}
