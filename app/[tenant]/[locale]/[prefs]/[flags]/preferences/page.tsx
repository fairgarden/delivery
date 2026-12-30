import type { Metadata } from 'next'
import { Button } from '@fairgarden/design/actions/button'
import { Alert } from '@fairgarden/design/feedback/alert'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { href, signInHref } from '@fairgarden/delivery/lib/href'
import { namesOf } from '@fairgarden/delivery/lib/people'
import { choicesOf, heardBy, nextFor } from '@fairgarden/delivery/lib/preferences'
import { paperDigestsOf } from '@fairgarden/delivery/lib/settings'
import { brandOf } from '@fairgarden/delivery/lib/site-brand'
import { Note, Page, Section, Stack } from '@fairgarden/delivery/lib/ui/Page'
import { SignInFailed } from '@fairgarden/delivery/lib/ui/SignInFailed'
import { memberOf, type PageProps } from '@fairgarden/delivery/lib/viewer'
import { LocalePreferences } from './_locales'
import { saveMine } from './actions'
import { ChoicesForm } from './ChoicesForm'

export async function generateMetadata(): Promise<Metadata> {
  return { title: await Locale.YourChoices.text() }
}

/** How often somebody hears from the organization, and how: the one page here that every member has. */
export default async function PreferencesPage({ params, searchParams }: PageProps & { searchParams: Promise<{ said?: string; error?: string }> }) {
  const { site, place, sub, overseer } = await memberOf(params, '/preferences', searchParams)
  const { tenant } = site
  const [kept, paper, next, brand, { said, error }] = await Promise.all([choicesOf(tenant, sub), paperDigestsOf(tenant), nextFor(tenant, sub), brandOf(site, place), searchParams])
  const [heard, names, somebody] = await Promise.all([heardBy(tenant, sub, kept), namesOf(tenant, [kept.changedBy, kept.openedBy].flatMap((each) => each ?? [])), Locale.Somebody.text()])
  return (
    <Page title={<Locale.YourChoices />}>
      <SignInFailed error={error} />
      {said === 'saved' ? (
        <Alert status="success" statusLabel={<Locale.StatusSuccess />} title={<LocalePreferences.Saved />}>
          {next ? <LocalePreferences.SavedNote /> : null}
        </Alert>
      ) : null}
      {next && next > new Date() ? (
        <p>
          <LocalePreferences.Next on={next} />
        </p>
      ) : null}
      <ChoicesForm key={kept.changedAt?.getTime() ?? 0} kept={kept} heard={heard} named={brand?.name ?? tenant} paper={paper} save={saveMine.bind(null, place, sub)} again={{ page: href('/preferences', place), signIn: signInHref(place, '/preferences') }} />
      <Stack tight>
        <Note>
          <LocalePreferences.NobodyTold />
        </Note>
        {kept.changedBy && kept.changedAt && kept.changedBy !== sub ? (
          <Note>
            <LocalePreferences.WrittenBy name={names.get(kept.changedBy) ?? somebody} on={kept.changedAt} />
          </Note>
        ) : null}
        {kept.openedBy && kept.openedAt ? (
          <Note>
            <LocalePreferences.OpenedBy name={names.get(kept.openedBy) ?? somebody} on={kept.openedAt} />
          </Note>
        ) : null}
      </Stack>
      {overseer ? null : (
        <Section title={<LocalePreferences.NotYours />}>
          <p>
            <LocalePreferences.NotYoursWho />
          </p>
          <Stack row>
            <Button render={<a href={signInHref(place, '/')} />} nativeButton={false}>
              <Locale.CheckAgain />
            </Button>
          </Stack>
        </Section>
      )}
    </Page>
  )
}
