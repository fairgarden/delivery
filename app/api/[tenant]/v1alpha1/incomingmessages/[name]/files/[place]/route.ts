import { readMessageFile } from '@fairgarden/delivery/lib/deliveries-api'

// What came with a message, for the app it is for: see lib/deliveries-api.ts.
export const GET = async (request: Request, { params }: { params: Promise<{ tenant: string; name: string; place: string }> }) => {
  const { tenant, name, place } = await params
  return readMessageFile(request, tenant, name, place)
}
