import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { Button } from '@fairgarden/design/actions/button'
import { Alert } from '@fairgarden/design/feedback/alert'
import { Checkbox } from '@fairgarden/design/forms/checkbox'
import { Form, FormActions } from '@fairgarden/design/forms/form'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { getConfig } from '@fairgarden/delivery/lib/config'
import type { Form as AddressPattern } from '@fairgarden/delivery/lib/address-pattern'
import { writerAt } from '@fairgarden/delivery/lib/addresses'
import { carrierAt, patternAt, providerAt, type Provider } from '@fairgarden/delivery/lib/email'
import { href, signInHref } from '@fairgarden/delivery/lib/href'
import { paperDigestsOf, returnToOf } from '@fairgarden/delivery/lib/settings'
import { countOnPaper } from '@fairgarden/delivery/lib/preferences'
import { brandOf } from '@fairgarden/delivery/lib/site-brand'
import { appNames } from '@fairgarden/delivery/lib/ui/app-names'
import { Note, Page, Section } from '@fairgarden/delivery/lib/ui/Page'
import { overseerOf, type PageProps } from '@fairgarden/delivery/lib/viewer'
import { LocaleSettings } from './_locales'
import { AddressForm } from './AddressForm'
import { saveAddress, saveDigests } from './actions'

export async function generateMetadata(): Promise<Metadata> {
  return { title: await Locale.Settings.text() }
}

/** Which of the three ways the organization's addresses go. */
const FORM: Record<AddressPattern, ReactNode> = {
  name: <LocaleSettings.FormName />,
  app: <LocaleSettings.FormApp />,
  domain: <LocaleSettings.FormDomain />,
}

/** What goes on every envelope, which is theirs to say; and what sends email, which is the deployment's. */
export default async function SettingsPage({ params, searchParams }: PageProps & { searchParams: Promise<{ said?: string }> }) {
  const { site, place } = await overseerOf(params, '/settings', searchParams)
  const [{ name, address }, apps, brand, paper, onPaper, { said }] = await Promise.all([returnToOf(site.tenant), appNames(site), brandOf(site, place), paperDigestsOf(site.tenant), countOnPaper(site.tenant), searchParams])
  const provider = providerAt(site)
  const PROVIDERS: Record<Provider, string> = { resend: 'Resend', ses: 'Amazon SES', smtp: await LocaleSettings.EmailThroughServer.text(), mock: await LocaleSettings.EmailThroughMailbox.text() }
  const pattern = patternAt(site)
  const named = brand?.name ?? site.tenant
  return (
    <Page title={<Locale.Settings />} lede={<LocaleSettings.SettingsLede />}>
      {said === 'saved' ? <Alert status="success" statusLabel={<Locale.StatusSuccess />} title={<LocaleSettings.Saved />} /> : null}
      {said === 'digests' ? <Alert status="success" statusLabel={<Locale.StatusSuccess />} title={<LocaleSettings.SavedDigests />} /> : null}
      <Section title={<LocaleSettings.ReturnAddress />}>
        <Note>
          <LocaleSettings.ReturnAddressNote />
        </Note>
        <AddressForm
          kept={{ name: name ?? brand?.name, street: address?.street_address, city: address?.locality, state: address?.region, zip: address?.postal_code, country: address?.country }}
          save={saveAddress.bind(null, place)}
          again={{ page: href('/settings', place), signIn: signInHref(place, '/settings') }}
        />
      </Section>
      <Section title={<Locale.Digests />}>
        <p>
          <LocaleSettings.DigestsNote />
        </p>
        <Form action={saveDigests.bind(null, place)}>
          <Checkbox name="paper" value="yes" defaultChecked={paper} description={<LocaleSettings.PaperNote />}>
            <LocaleSettings.Paper />
          </Checkbox>
          {onPaper > 0 ? <Note>{paper ? <LocaleSettings.OnPaper count={onPaper} /> : <LocaleSettings.OnPaperStopped count={onPaper} />}</Note> : null}
          <FormActions>
            <Button type="submit">
              <LocaleSettings.SaveDigests />
            </Button>
          </FormActions>
        </Form>
      </Section>
      <Section title={<LocaleSettings.Email />}>
        <p>{provider ? <LocaleSettings.EmailThrough provider={PROVIDERS[provider]} /> : carrierAt(site) ? <LocaleSettings.EmailNoAddress /> : <LocaleSettings.EmailThroughNothing />}</p>
        {pattern ? <p>{FORM[pattern.form]}</p> : null}
        <p>{getConfig().inbound.through ? <LocaleSettings.AnswersHere /> : <LocaleSettings.AnswersElsewhere />}</p>
        <Note>
          <LocaleSettings.EmailNote />
        </Note>
      </Section>
      <Section title={<LocaleSettings.Apps />}>
        <Note>
          <LocaleSettings.AppsNote />
        </Note>
        <ul>
          {[...apps].map(([key, words]) => (
            <li key={key}>
              {pattern ? <LocaleSettings.AppAddress app={words} address={writerAt(pattern, site.tenant, { service: key, fromName: null, mailbox: null }, named).address} /> : words}
            </li>
          ))}
        </ul>
      </Section>
    </Page>
  )
}
