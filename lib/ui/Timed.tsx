import { Badge } from '@fairgarden/design/feedback/badge'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import type { Listed } from '@fairgarden/delivery/lib/deliveries'
import { isDueToday, isEarly, mailBy, zoneOf, type Timed } from '@fairgarden/delivery/lib/send-at'

/** When what waits for its time goes, as whoever set that would say it. */
export const GoesOut = ({ sendAt, timeZone }: { sendAt: Date; timeZone: string | null }) => (
  <time dateTime={sendAt.toISOString()}>
    <Locale.GoesOut at={{ value: sendAt, timeZone: zoneOf({ timeZone }) }} />
  </time>
)

/** In a list, after how something goes: by which day somebody is to see to it, or when it goes by itself. Null where there is no such day, or it is past. */
export const whenDue = ({ phase, method, sendAt, timeZone, readBy }: Pick<Listed, 'phase' | 'method'> & Timed) => {
  if (phase !== 'Waiting') return null
  if (method === 'Email') return sendAt && isEarly({ sendAt }) ? <>· <GoesOut sendAt={sendAt} timeZone={timeZone} /></> : null
  const day = method === 'InPerson' ? undefined : mailBy({ readBy, sendAt, timeZone })
  if (!day) return null
  return isDueToday(day, { timeZone }) ? (
    <Badge status="warning">
      <Locale.MailToday />
    </Badge>
  ) : (
    <>
      · <time dateTime={day}><Locale.MailBy day={new Date(day)} /></time>
    </>
  )
}
