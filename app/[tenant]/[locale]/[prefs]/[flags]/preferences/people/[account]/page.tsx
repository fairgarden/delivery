import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { after } from 'next/server'
import { Button } from '@fairgarden/design/actions/button'
import { Alert } from '@fairgarden/design/feedback/alert'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { href, signInHref } from '@fairgarden/delivery/lib/href'
import { Link } from '@fairgarden/delivery/lib/link'
import { namesOf } from '@fairgarden/delivery/lib/people'
import { choicesOf, heardBy, somebodyAt, wereOpened } from '@fairgarden/delivery/lib/preferences'
import { paperDigestsOf } from '@fairgarden/delivery/lib/settings'
import { brandOf } from '@fairgarden/delivery/lib/site-brand'
import { Note, Page, Section, Stack } from '@fairgarden/delivery/lib/ui/Page'
import { overseerOf, type PageProps } from '@fairgarden/delivery/lib/viewer'
import { LocalePreferences } from '../../_locales'
import { ChoicesForm } from '../../ChoicesForm'
import { LocalePreferencesPeople } from '../_locales'
import { saveTheirs } from './actions'

type Props = PageProps & { params: Promise<{ tenant: string; locale: string; prefs: string; flags: string; account: string }>; searchParams: Promise<{ said?: string }> }

export async function generateMetadata(): Promise<Metadata> {
  return { title: await Locale.People.text() }
}

/** One person's, for whoever asks them: how to ask, and the same questions as on their own page. They are told who opened it. */
export default async function PersonPage({ params, searchParams }: Props) {
  const account = decodeURIComponent((await params).account)
  const page = `/preferences/people/${encodeURIComponent(account)}`
  const { site, place, sub } = await overseerOf(params, page, searchParams)
  const { tenant } = site
  const who = await somebodyAt(tenant, account)
  if (!who) notFound()
  // Their own is on a page of their own.
  if (account !== sub) after(() => wereOpened(tenant, account, sub))

  const kept = await choicesOf(tenant, account)
  const [heard, paper, brand, names, somebody, { said }] = await Promise.all([
    heardBy(tenant, account, kept),
    paperDigestsOf(tenant),
    brandOf(site, place),
    namesOf(tenant, kept.changedBy ? [kept.changedBy] : []),
    Locale.Somebody.text(),
    searchParams,
  ])
  return (
    <Page trail={[{ label: <Locale.People />, href: '/preferences/people' }]} title={<bdi>{who.name ?? somebody}</bdi>} lede={<LocalePreferencesPeople.AskLede />}>
      {said === 'saved' ? <Alert status="success" statusLabel={<Locale.StatusSuccess />} title={<LocalePreferences.Saved />} /> : null}
      <Section title={<LocalePreferencesPeople.HowToAsk />}>
        <ul>
          <li>
            <LocalePreferencesPeople.AskAlone />
          </li>
          <li>
            <LocalePreferencesPeople.AskAloud />
          </li>
          <li>
            <LocalePreferencesPeople.AskPrivate />
          </li>
        </ul>
        <Stack row>
          <Button render={<Link href={`${page}/sheet`} />} nativeButton={false}>
            <LocalePreferencesPeople.PrintSheet />
          </Button>
        </Stack>
      </Section>
      <Section title={<LocalePreferencesPeople.TheirAnswers />}>
        <Note>
          {!kept.changedBy || !kept.changedAt ? (
            <LocalePreferencesPeople.NotYet />
          ) : kept.changedBy === account ? (
            <LocalePreferencesPeople.Themselves on={kept.changedAt} />
          ) : (
            <LocalePreferencesPeople.LastWritten name={names.get(kept.changedBy) ?? somebody} on={kept.changedAt} />
          )}{' '}
          <LocalePreferencesPeople.Seen />
        </Note>
        <ChoicesForm key={kept.changedAt?.getTime() ?? 0} kept={kept} heard={heard} named={brand?.name ?? tenant} paper={paper} save={saveTheirs.bind(null, place, account)} again={{ page: href(page, place), signIn: signInHref(place, page) }} />
      </Section>
    </Page>
  )
}
