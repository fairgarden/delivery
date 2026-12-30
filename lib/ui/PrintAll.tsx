import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { countToTake, MOST_AT_ONCE, type ToTake, type Which } from '@fairgarden/delivery/lib/deliveries'
import type { Place } from '@fairgarden/delivery/lib/href'
import { Opens } from './Opens'
import { Note, Stack } from './Page'

interface Props {
  letters: readonly ToTake[]
  /** How many more there will be: see `countBeingAddressed`. */
  coming: number
  tenant: string
  /** Which letters those are, to say how many are left. */
  which: Which
  place: Place
  to: string
}

/** Every letter of a list in one print, over that list, or as many as go in one: for one of them, its own page does. */
export async function PrintAll({ letters, coming, tenant, which, place, to }: Props) {
  const count = letters.length
  const stillAddressed = coming > 0 ? <Locale.StillAddressed count={coming} /> : null
  if (count < 2) return stillAddressed ? <p>{stillAddressed}</p> : null
  const left = count < MOST_AT_ONCE ? 0 : (await countToTake(tenant, which)) - count
  return (
    <Stack tight>
      <Stack row>
        <Opens place={place} to={to}>
          {left > 0 ? <Locale.PrintFirst count={count} /> : coming > 0 ? <Locale.PrintReady count={count} /> : <Locale.PrintAll />}
        </Opens>
      </Stack>
      {stillAddressed ? <Note>{stillAddressed}</Note> : null}
      <Note>
        {left > 0 ? <Locale.PrintFirstNote count={count} left={left} /> : null} <Locale.PrintAllNote /> {letters.some(({ hasFiles }) => hasFiles) ? <Locale.PrintAllFiles /> : null}
      </Note>
    </Stack>
  )
}
