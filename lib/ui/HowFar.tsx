import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import type { Counts } from '@fairgarden/delivery/lib/mailings'
import { Note } from './Page'

/** How many of many it has reached, and how many not: what there is none of is not said. */
export function HowFar({ counts }: { counts: Counts }) {
  const lines = [
    { key: 'delivered', count: counts.delivered, words: <Locale.CountDelivered count={counts.delivered} /> },
    { key: 'sent', count: counts.sent, words: <Locale.CountSent count={counts.sent} /> },
    { key: 'up-to-them', count: counts.upToThem, words: <Locale.CountUpToThem count={counts.upToThem} /> },
    { key: 'waiting', count: counts.waiting, words: <Locale.CountWaiting count={counts.waiting} /> },
    { key: 'failed', count: counts.failed, words: <Locale.CountFailed count={counts.failed} /> },
    { key: 'taken-back', count: counts.takenBack, words: <Locale.CountTakenBack count={counts.takenBack} /> },
    { key: 'cancelled', count: counts.cancelled - counts.takenBack, words: <Locale.CountCancelled count={counts.cancelled - counts.takenBack} /> },
  ].filter(({ count }) => count > 0)
  return (
    <>
      <ul>
        {lines.map(({ key, words }) => (
          <li key={key}>{words}</li>
        ))}
        {counts.tracked ? (
          <li>
            <Locale.CountOpened count={counts.opened} />
          </li>
        ) : null}
      </ul>
      {counts.tracked ? (
        <Note>
          <Locale.OpenedNote />
        </Note>
      ) : null}
    </>
  )
}
