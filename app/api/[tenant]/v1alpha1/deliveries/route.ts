import { takeRequest } from '@fairgarden/delivery/lib/deliveries-api'

/** Long enough for a mail server that takes its time, and for whatever else is due once the app has its answer. */
export const maxDuration = 300

// An app that has something for somebody: see lib/deliveries-api.ts.
export const POST = async (request: Request, { params }: { params: Promise<{ tenant: string }> }) => takeRequest(request, (await params).tenant)
