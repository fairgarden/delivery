import type { ReactNode } from 'react'
import { Badge, type BadgeStatus } from '@fairgarden/design/feedback/badge'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { isUpToThem, type Delivery } from '@fairgarden/delivery/lib/deliveries'
import type { Method, Phase, Reason } from '@fairgarden/delivery/lib/schema'

/** How something reaches somebody, in words. */
export const METHOD: Record<Method, ReactNode> = {
  Email: <Locale.MethodEmail />,
  Mail: <Locale.MethodMail />,
  CertifiedMail: <Locale.MethodCertified />,
  InPerson: <Locale.MethodInPerson />,
}

const PHASE: Record<Phase, { words: ReactNode; status?: BadgeStatus }> = {
  Waiting: { words: <Locale.PhaseWaiting />, status: 'info' },
  Sending: { words: <Locale.PhaseTrying /> },
  Held: { words: <Locale.PhaseUpToThem /> },
  Sent: { words: <Locale.PhaseSent /> },
  Delivered: { words: <Locale.PhaseDelivered />, status: 'success' },
  Failed: { words: <Locale.PhaseFailed />, status: 'danger' },
  Cancelled: { words: <Locale.PhaseCancelled /> },
}

/** Why something did not arrive, in words. */
const REASON: Record<Reason, ReactNode> = {
  NoAddress: <Locale.ReasonNoAddress />,
  NoAccount: <Locale.ReasonNoAccount />,
  NotReached: <Locale.ReasonNotReached />,
  Refused: <Locale.ReasonRefused />,
  Bounced: <Locale.ReasonBounced />,
  Complained: <Locale.ReasonComplained />,
  Returned: <Locale.ReasonReturned />,
  NotFound: <Locale.ReasonNotFound />,
  Expired: <Locale.ReasonExpired />,
  Unreadable: <Locale.ReasonUnreadable />,
  NotAllowed: <Locale.ReasonNotAllowed />,
  Unwanted: <Locale.ReasonUpToThem />,
  TakenBack: <Locale.ReasonTakenBack />,
}

export const reasonIn = (reason: Reason, method: Method): ReactNode => (reason === 'NoAddress' && method === 'Email' ? <Locale.ReasonNoAddressEmail /> : REASON[reason])

/** How far along something is. An email waits for nobody: it is tried again by itself. And of what is up to whoever it is for, that is all there is to say. */
export function PhaseBadge({ of }: { of: Pick<Delivery, 'phase' | 'method' | 'reason' | 'digestId'> }) {
  if (of.reason === 'TakenBack') return <Badge><Locale.PhaseTakenBack /></Badge>
  const { words, status } = PHASE[isUpToThem(of) ? 'Held' : of.phase === 'Waiting' && of.method === 'Email' ? 'Sending' : of.phase]
  return status ? <Badge status={status}>{words}</Badge> : <Badge>{words}</Badge>
}
