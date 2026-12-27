import { takeMailing } from '@fairgarden/delivery/lib/deliveries-api'

/** Long enough to be well into a long list once the app has its answer. Whoever comes next goes on from there. */
export const maxDuration = 300

// An app that has one thing for many people: see lib/mailings.ts.
export const POST = async (request: Request, { params }: { params: Promise<{ tenant: string }> }) => takeMailing(request, (await params).tenant)
