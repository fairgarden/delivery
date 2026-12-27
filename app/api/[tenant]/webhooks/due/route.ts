import { doWhatIsDue } from '@fairgarden/delivery/lib/deliveries-api'

/** Longer than it works through the queue for: see lib/queue.ts. */
export const maxDuration = 300

const due = async (request: Request, { params }: { params: Promise<{ tenant: string }> }) => doWhatIsDue(request, (await params).tenant)

// A schedule, or anything else that calls an address every few minutes: see
// lib/deliveries-api.ts. Vercel's schedules POST, and a plain curl does GET.
export { due as GET, due as POST }
