'use client'

import { startTransition, useActionState, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import { Button } from '@fairgarden/design/actions/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@fairgarden/design/forms/field'
import { Form } from '@fairgarden/design/forms/form'
import { Input } from '@fairgarden/design/forms/input'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import type { NotNoted } from '@fairgarden/delivery/lib/noted'
import { orUnsent } from '@fairgarden/delivery/lib/ui/or-unsent'
import { Stack } from '@fairgarden/delivery/lib/ui/Page'
import { useScripted } from '@fairgarden/delivery/lib/ui/scripted'
import { NotThrough, type Again } from '@fairgarden/delivery/lib/ui/Unsent'
import { STAYS, type Unsent } from '@fairgarden/delivery/lib/unsent'
import { LocaleDeliveries } from './_locales'

export type Answer = NotNoted | Unsent | null

/** Looked at again as they come to a box: a letter's page may be open since the day it was printed. */
const asTheyComeToIt = (look: () => void) => {
  window.addEventListener('focusin', look)
  return () => window.removeEventListener('focusin', look)
}
const todayHere = (): string => {
  const now = new Date()
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
}

interface DayProps {
  /** The last day that it is today anywhere: which it is where they are, only their browser knows. */
  latest: string
  /** Whether it is most likely not today, and so left to them. */
  isEarlier: boolean
  value?: string
  autoFocus: boolean
}

function Day({ latest, isEarlier, value, autoFocus }: DayProps) {
  const input = useRef<HTMLInputElement>(null)
  const max = useSyncExternalStore(asTheyComeToIt, todayHere, () => latest)
  useEffect(() => {
    if (!isEarlier && input.current && !input.current.value) input.current.value = todayHere()
  }, [isEarlier])
  return <Input ref={input} type="date" required max={max} chars={12} autoComplete="off" defaultValue={value} autoFocus={autoFocus} />
}

interface Props extends Pick<DayProps, 'latest'> {
  save: (before: Answer, form: FormData) => Promise<Answer>
  again: Again
  /** What the day is called. */
  day: ReactNode
  isEarlier?: boolean
  /** Whether it has a Certified Mail number. */
  certified?: boolean
  /** Whether it asks who took it, and who that most likely was. */
  who?: { name?: string | null; note?: ReactNode }
  button: ReactNode
}

/** What somebody did with a letter, written down. What they typed stays when it will not do, without JavaScript too; and when it never got there. */
export function NotedForm({ save, again, latest, day, isEarlier = false, certified = false, who, button }: Props) {
  const scripted = useScripted()
  const [said, dispatch, saving] = useActionState<Answer, FormData>(scripted ? orUnsent<Answer>(save, (why) => why) : save, null)
  const why = typeof said === 'string' ? said : null
  const answer = typeof said === 'string' ? null : said
  // A page that comes back with the answer is drawn with what was typed, and begins at what will not do. One that is still there has it.
  const [came] = useState(answer)
  const errors = useMemo(() => Object.fromEntries((answer?.wrong ?? []).map((name) => [name, 'wrong'])), [answer])
  // React empties a form once its action is over, whatever came of it. This sends it without that.
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (saving) return
    const form = new FormData(event.currentTarget)
    form.set(STAYS, '')
    startTransition(() => dispatch(form))
  }
  return (
    <Form action={dispatch} onSubmit={onSubmit} busy={saving} errors={errors}>
      <Field name="on">
        <FieldLabel>{day}</FieldLabel>
        <Day latest={latest} isEarlier={isEarlier} value={came?.typed.on} autoFocus={came?.wrong[0] === 'on'} />
        <FieldError>
          <LocaleDeliveries.DayWrong />
        </FieldError>
      </Field>
      {certified ? (
        <Field name="number">
          <FieldLabel>
            <LocaleDeliveries.CertifiedNumber />
          </FieldLabel>
          <Input required inputMode="numeric" pattern="[ \-]*(\d[ \-]*){20,22}" maxLength={40} chars={28} autoComplete="off" defaultValue={came?.typed.number} autoFocus={came?.wrong[0] === 'number'} />
          <FieldDescription>
            <LocaleDeliveries.CertifiedNumberNote />
          </FieldDescription>
          <FieldError>
            <LocaleDeliveries.CertifiedNumberWrong />
          </FieldError>
        </Field>
      ) : null}
      {who ? (
        <Field name="who">
          <FieldLabel marker={<Locale.Optional />}>
            <LocaleDeliveries.ReceivedBy />
          </FieldLabel>
          <Input maxLength={200} autoComplete="off" defaultValue={came?.typed.who ?? who.name ?? undefined} />
          {who.note ? <FieldDescription>{who.note}</FieldDescription> : null}
        </Field>
      ) : null}
      {why ? <NotThrough why={why} again={again} /> : null}
      <Stack row>
        <Button type="submit" variant="solid">
          {saving ? <Locale.Saving /> : button}
        </Button>
      </Stack>
    </Form>
  )
}
