/**
 * What goes at a time its app gives, and not at once: a meeting's notice, say.
 * The emails wait for it. A letter is there to print from the start, as it has
 * to be printed, mailed, and some days in the post, while an email is there in a
 * minute: so it says by which day it is to be mailed.
 */

const DAY_MS = 24 * 60 * 60_000

/** How long a letter is given in the post, from the day it is mailed. */
export const BY_POST_DAYS = 5

/** How long somebody is given to print a letter and mail it, from the day it is there. */
export const TO_MAIL_DAYS = 2

/** Whether something still waits for its time. */
export const isEarly = ({ sendAt }: { sendAt: Date | null }): boolean => sendAt !== null && sendAt.getTime() > Date.now()

/** A time zone by its name, as the calendar of whoever is in it has it. */
export const isTimeZone = (name: string): boolean => {
  // Some take an offset for one too, which says nothing of summer time.
  if (!/^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/.test(name)) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: name })
    return true
  } catch {
    return false
  }
}

/** Whose time something is said in: what its app gave, or that of everything else here. */
export const zoneOf = ({ timeZone }: { timeZone: string | null }): string => timeZone ?? 'UTC'

/** Which day it is somewhere: `2026-12-30`. */
export const dayAt = (at: Date, timeZone: string): string => {
  const parts = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at)
  const part = (type: string) => parts.find((each) => each.type === type)!.value
  return `${part('year')}-${part('month')}-${part('day')}`
}

/** By days of the calendar, and not by hours: one of them is 23 long, where summer time begins. */
const daysBefore = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) - days * DAY_MS).toISOString().slice(0, 10)

export interface Timed {
  readBy: Date | null
  sendAt: Date | null
  timeZone: string | null
}

/**
 * The last day to mail a letter on: the day the emails go, as a notice is given
 * to everybody by then, or some days before it is to be read, whichever is first.
 * Undefined for one that has neither, which is to go as soon as somebody can.
 */
export const mailBy = ({ readBy, sendAt, timeZone }: Timed): string | undefined => {
  const zone = zoneOf({ timeZone })
  const days = [...(sendAt ? [dayAt(sendAt, zone)] : []), ...(readBy ? [daysBefore(dayAt(readBy, zone), BY_POST_DAYS)] : [])]
  return days.sort()[0]
}

/** Whether that day has come, where they are. */
export const isDueToday = (day: string, { timeZone }: Pick<Timed, 'timeZone'>): boolean => day <= dayAt(new Date(), zoneOf({ timeZone }))
