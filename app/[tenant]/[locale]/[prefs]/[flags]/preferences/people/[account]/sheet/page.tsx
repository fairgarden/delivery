import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { after } from 'next/server'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { choicesOf, somebodyAt, wereOpened, writersTo } from '@fairgarden/delivery/lib/preferences'
import { paperDigestsOf } from '@fairgarden/delivery/lib/settings'
import { brandOf } from '@fairgarden/delivery/lib/site-brand'
import { overseerOf, type PageProps } from '@fairgarden/delivery/lib/viewer'
import { LocalePreferences } from '../../../_locales'
import { Sheet } from '../../../Sheet'

type Props = PageProps & { params: Promise<{ tenant: string; locale: string; prefs: string; flags: string; account: string }> }

export async function generateMetadata(): Promise<Metadata> {
  return { title: await LocalePreferences.SheetTitle.text() }
}

/** One person's, with the groups that write to them, and what they have said so far. */
export default async function TheirSheetPage({ params }: Props) {
  const account = decodeURIComponent((await params).account)
  const page = `/preferences/people/${encodeURIComponent(account)}`
  const { site, place, sub } = await overseerOf(params, `${page}/sheet`)
  const { tenant } = site
  const who = await somebodyAt(tenant, account)
  if (!who) notFound()
  if (account !== sub) after(() => wereOpened(tenant, account, sub))
  const kept = await choicesOf(tenant, account)
  const [writers, paper, brand] = await Promise.all([writersTo(tenant, account, kept), paperDigestsOf(tenant), brandOf(site, place)])
  return (
    <Sheet
      trail={[
        { label: <Locale.People />, href: '/preferences/people' },
        { label: <bdi>{who.name ?? <Locale.Somebody />}</bdi>, href: page },
      ]}
      who={who.name ?? undefined}
      kept={kept}
      writers={writers}
      named={brand?.name ?? tenant}
      paper={paper}
      url={`${site.url}/preferences`.replace(/^https?:\/\//, '')}
    />
  )
}
