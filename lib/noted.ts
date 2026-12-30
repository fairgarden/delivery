/** What somebody writes down of a letter: the day, its Certified Mail number, and who took it. */
export type Typed = Partial<Record<'on' | 'number' | 'who', string>>

/** What of it will not do, and all that was typed, given back: nobody types 20 digits twice. */
export interface NotNoted {
  wrong: ('on' | 'number')[]
  typed: Typed
}

const HOUR_MS = 60 * 60 * 1000

/** The last day that it is today anywhere in the world. */
export const latestDay = (): string => new Date(Date.now() + 14 * HOUR_MS).toISOString().slice(0, 10)

/** Whether something can have happened on it: a real day, not one to come, and within the last year. */
const isDay = (day: string): boolean => {
  const at = Date.parse(`${day}T00:00:00Z`)
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === day && day <= latestDay() && at >= Date.now() - 366 * 24 * HOUR_MS
}

/** What a form says of it, or why that will not do. The number is asked for where there is one. */
export const notedIn = (form: FormData, { certified = false } = {}): { on: string; number: string | null; who: string | null } | NotNoted => {
  const said = (name: keyof Typed) => String(form.get(name) ?? '').trim().slice(0, 200)
  const typed: Typed = { on: said('on'), number: said('number'), who: said('who') }
  const on = said('on')
  // As it is printed on the receipt, in groups of four.
  const number = said('number').replace(/[\s-]/g, '')
  const wrong: NotNoted['wrong'] = [...(isDay(on) ? [] : ['on' as const]), ...(certified && !/^\d{20,22}$/.test(number) ? ['number' as const] : [])]
  return wrong.length > 0 ? { wrong, typed } : { on, number: certified ? number : null, who: said('who') || null }
}
