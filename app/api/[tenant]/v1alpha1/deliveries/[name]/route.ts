import { describeRequest } from '@fairgarden/delivery/lib/deliveries-api'

// The app that sent something, asking what became of it: see lib/deliveries-api.ts.
export const GET = async (request: Request, { params }: { params: Promise<{ tenant: string; name: string }> }) => {
  const { tenant, name } = await params
  return describeRequest(request, tenant, name)
}
