import { giveDot } from '@fairgarden/delivery/lib/opens'

// The dot in an email whose app wants to know that it was opened: see lib/opens.ts.
export const GET = async (request: Request, { params }: { params: Promise<{ tenant: string; attempt: string }> }) => {
  const { tenant, attempt } = await params
  return giveDot(request, tenant, attempt)
}
