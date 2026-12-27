import { readMessage } from '@fairgarden/delivery/lib/deliveries-api'

// One message, for the app it is for: see lib/deliveries-api.ts.
export const GET = async (request: Request, { params }: { params: Promise<{ tenant: string; name: string }> }) => {
  const { tenant, name } = await params
  return readMessage(request, tenant, name)
}
