'use client'

import { useActionState, type ReactNode } from 'react'
import { Button } from '@fairgarden/design/actions/button'
import { Alert } from '@fairgarden/design/feedback/alert'
import { Field, FieldDescription, FieldLabel } from '@fairgarden/design/forms/field'
import { Input } from '@fairgarden/design/forms/input'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { Stack } from '@fairgarden/delivery/lib/ui/Page'
import type { Typed } from './actions'
import { LocaleSettings } from './_locales'

function Asked({ name, label, note, value, optional = false, chars, lines, autoComplete }: { name: keyof Typed; label: ReactNode; note?: ReactNode; value?: string; optional?: boolean; chars?: number; lines?: number; autoComplete: string }) {
  const given = { maxLength: 300, defaultValue: value ?? '', autoComplete }
  return (
    <Field name={name}>
      <FieldLabel marker={optional ? <Locale.Optional /> : undefined}>{label}</FieldLabel>
      {lines ? <Input multiline rows={lines} required {...given} /> : <Input chars={chars} {...given} />}
      {note ? <FieldDescription>{note}</FieldDescription> : null}
    </Field>
  )
}

/** Where a letter comes back to. What was typed stays when it will not do, without JavaScript too. */
export function AddressForm({ kept, save }: { kept: Typed; save: (before: Typed | null, form: FormData) => Promise<Typed> }) {
  const [typed, action, saving] = useActionState(save, null)
  const values = typed ?? kept
  return (
    <form action={action} aria-busy={saving}>
      <Stack>
        {typed ? (
          <Alert status="danger" statusLabel={<Locale.StatusError />} title={<LocaleSettings.NotSaved />}>
            <LocaleSettings.NotSavedNote />
          </Alert>
        ) : null}
        <Asked name="name" label={<LocaleSettings.Name />} value={values.name} autoComplete="organization" />
        <Asked name="street" label={<LocaleSettings.Street />} note={<LocaleSettings.StreetNote />} value={values.street} autoComplete="street-address" lines={2} />
        <Asked name="city" label={<LocaleSettings.City />} value={values.city} autoComplete="address-level2" />
        <Asked name="state" label={<LocaleSettings.State />} value={values.state} autoComplete="address-level1" chars={14} />
        <Asked name="zip" label={<LocaleSettings.Zip />} value={values.zip} autoComplete="postal-code" chars={12} />
        <Asked name="country" label={<LocaleSettings.Country />} note={<LocaleSettings.CountryNote />} value={values.country} autoComplete="country-name" optional />
        <Stack row>
          <Button type="submit" variant="solid">
            <LocaleSettings.Save />
          </Button>
        </Stack>
      </Stack>
    </form>
  )
}
