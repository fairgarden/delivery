import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Button } from '@fairgarden/design/actions/button'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { Link } from '@fairgarden/delivery/lib/link'
import { stopsWhat } from '@fairgarden/delivery/lib/preferences'
import { brandOf } from '@fairgarden/delivery/lib/site-brand'
import { siteOf } from '@fairgarden/delivery/lib/site-request'
import { Page, Section, Stack } from '@fairgarden/delivery/lib/ui/Page'
import type { PageProps } from '@fairgarden/delivery/lib/viewer'
import { LocalePreferences } from '../../_locales'
import { stopIt } from '../../actions'

type Props = PageProps & { params: Promise<{ tenant: string; locale: string; prefs: string; flags: string; attempt: string }>; searchParams: Promise<{ said?: string }> }

export async function generateMetadata(): Promise<Metadata> {
  return { title: await Locale.YourChoices.text() }
}

/** Where the link in an email goes that stops it. Nobody signs in for that; and opening it stops nothing, as a mail program may open every link there is. */
export default async function StopPage({ params, searchParams }: Props) {
  const { tenant, locale, attempt } = await params
  const site = await siteOf(tenant)
  const stops = await stopsWhat(site.tenant, attempt)
  if (!stops) notFound()
  const change = (
    <Button size="lg" render={<Link href="/preferences" />} nativeButton={false}>
      <LocalePreferences.ChangeInstead />
    </Button>
  )
  if ((await searchParams).said === 'stopped') {
    return (
      <Page title={<LocalePreferences.Stopped />} lede={<LocalePreferences.StoppedNote />}>
        <Stack row>{change}</Stack>
      </Page>
    )
  }
  const name = stops.what === 'group' ? stops.name || ((await brandOf(site, { tenant, locale }))?.name ?? site.tenant) : ''
  return (
    <Page title={stops.what === 'all' ? <LocalePreferences.StopAll /> : <LocalePreferences.StopGroup name={name} />} lede={stops.what === 'all' ? <LocalePreferences.StopAllNote /> : <LocalePreferences.StopGroupNote />}>
      <Stack row>
        <form action={stopIt.bind(null, { tenant, locale }, attempt, null)}>
          <Button type="submit" variant="solid" size="lg">
            <LocalePreferences.Stop />
          </Button>
        </form>
        {change}
      </Stack>
      {stops.what === 'group' && stops.topics.length > 0 ? (
        <Section title={<LocalePreferences.StopTopics />}>
          <p>
            <LocalePreferences.StopTopicsNote />
          </p>
          <Stack row>
            {stops.topics.map((topic) => (
              <form key={topic} action={stopIt.bind(null, { tenant, locale }, attempt, topic)}>
                <Button type="submit">
                  <LocalePreferences.StopTopic topic={topic} />
                </Button>
              </form>
            ))}
          </Stack>
        </Section>
      ) : null}
    </Page>
  )
}
