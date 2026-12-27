import { listMessages } from '@fairgarden/delivery/lib/deliveries-api'

// Mail that came in for the app that asks: see lib/deliveries-api.ts.
export const GET = async (request: Request, { params }: { params: Promise<{ tenant: string }> }) => listMessages(request, (await params).tenant)
