import { takeEvent } from '@fairgarden/delivery/lib/security-events'

// The members service, saying that somebody has to sign in again; and the id service, that they signed out, or what they share now: see lib/security-events.ts.
export const POST = async (request: Request, { params }: { params: Promise<{ tenant: string }> }) => takeEvent(request, (await params).tenant)
