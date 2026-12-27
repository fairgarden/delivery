import type { ReactNode } from 'react'
import { Alert } from '@fairgarden/design/feedback/alert'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { heldUp } from '@fairgarden/delivery/lib/queue'
import type { HeldFor } from '@fairgarden/delivery/lib/schema'
import type { Site } from '@fairgarden/delivery/lib/site'

const WHY: Record<HeldFor, ReactNode> = {
  Quota: <Locale.HeldUpQuota />,
  Account: <Locale.HeldUpAccount />,
  Domain: <Locale.HeldUpDomain />,
  Away: <Locale.HeldUpAway />,
  Contacts: <Locale.HeldUpContacts />,
}

/** That email waits, why, and that it is still there: nothing where it goes out as it should. */
export async function HeldUp({ site }: { site: Site }) {
  const held = await heldUp(site)
  if (!held) return null
  return (
    <Alert status="warning" statusLabel={<Locale.StatusWarning />} title={<Locale.HeldUp />}>
      {WHY[held.why]} <Locale.HeldUpWaiting count={held.waiting} />
    </Alert>
  )
}
