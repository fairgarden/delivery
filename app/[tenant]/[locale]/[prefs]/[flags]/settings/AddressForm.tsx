'use client'

import { startTransition, useActionState, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Button } from '@fairgarden/design/actions/button'
import { Alert } from '@fairgarden/design/feedback/alert'
import { Field, FieldDescription, FieldError, FieldLabel } from '@fairgarden/design/forms/field'
import { Form, FormActions } from '@fairgarden/design/forms/form'
import { Input } from '@fairgarden/design/forms/input'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { orUnsent } from '@fairgarden/delivery/lib/ui/or-unsent'
import { useScripted } from '@fairgarden/delivery/lib/ui/scripted'
import { NotThrough, type Again } from '@fairgarden/delivery/lib/ui/Unsent'
import { STAYS, type Unsent } from '@fairgarden/delivery/lib/unsent'
import type { NotSaved, Typed } from './actions'
import { LocaleSettings } from './_locales'

/** What is said under a box that was left empty, where a letter cannot do without it. */
const MISSING: Partial<Record<keyof Typed, ReactNode>> = {
  street: <LocaleSettings.StreetMissing />,
  city: <LocaleSettings.CityMissing />,
  state: <LocaleSettings.StateMissing />,
  zip: <LocaleSettings.ZipMissing />,
}

function Asked({ name, label, note, value, optional = false, chars, lines, autoComplete }: { name: keyof Typed; label: ReactNode; note?: ReactNode; value?: string; optional?: boolean; chars?: number; lines?: number; autoComplete: string }) {
  const given = { maxLength: 300, defaultValue: value ?? '', autoComplete }
  return (
    <Field name={name}>
      <FieldLabel marker={optional ? <Locale.Optional /> : undefined}>{label}</FieldLabel>
      {lines ? <Input multiline rows={lines} {...given} /> : <Input chars={chars} {...given} />}
      {note ? <FieldDescription>{note}</FieldDescription> : null}
      {name in MISSING ? <FieldError>{MISSING[name]}</FieldError> : null}
    </Field>
  )
}

type Answer = NotSaved | Unsent | null

/** Where a letter comes back to. What was typed stays when it will not do, without JavaScript too; and when it never got there. */
export function AddressForm({ kept, save, again }: { kept: Typed; save: (before: Answer, form: FormData) => Promise<Answer>; again: Again }) {
  const scripted = useScripted()
  const [said, dispatch, saving] = useActionState<Answer, FormData>(scripted ? orUnsent<Answer>(save, (why) => why) : save, null)
  const why = typeof said === 'string' ? said : null
  const answer = typeof said === 'string' ? null : said
  // A page that comes back with the answer is drawn with what was typed. One that is still there has it.
  const [came] = useState(answer)
  const values = came?.typed ?? kept
  const errors = useMemo(() => Object.fromEntries((answer?.missing ?? []).map((name) => [name, 'missing'])), [answer])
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
      {answer ? (
        <Alert status="danger" statusLabel={<Locale.StatusError />} title={<LocaleSettings.NotSaved />}>
          {/* Elsewhere there may be neither. */}
          {answer.missing.some((name) => name === 'state' || name === 'zip') ? <LocaleSettings.NotSavedNote /> : null}
        </Alert>
      ) : null}
      <Asked name="name" label={<LocaleSettings.Name />} value={values.name} autoComplete="organization" />
      <Asked name="street" label={<LocaleSettings.Street />} note={<LocaleSettings.StreetNote />} value={values.street} autoComplete="street-address" lines={2} />
      <Asked name="city" label={<LocaleSettings.City />} value={values.city} autoComplete="address-level2" />
      <Asked name="state" label={<LocaleSettings.State />} value={values.state} autoComplete="address-level1" chars={14} />
      <Asked name="zip" label={<LocaleSettings.Zip />} value={values.zip} autoComplete="postal-code" chars={12} />
      <Asked name="country" label={<LocaleSettings.Country />} note={<LocaleSettings.CountryNote />} value={values.country} autoComplete="country-name" optional />
      {why ? <NotThrough why={why} again={again} /> : null}
      <FormActions>
        <Button type="submit" variant="solid" size="lg">
          {saving ? <Locale.Saving /> : <LocaleSettings.Save />}
        </Button>
      </FormActions>
    </Form>
  )
}
