import { fromSes } from '@fairgarden/delivery/lib/provider-events'

/** Long enough to fetch what came in. */
export const maxDuration = 60

// Amazon SES, by way of SNS, saying what became of an email, or that one came in: see lib/provider-events.ts.
export const POST = (request: Request) => fromSes(request)
