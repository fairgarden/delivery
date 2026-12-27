import type { Metadata } from 'next'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { paperDigestsOf } from '@fairgarden/delivery/lib/settings'
import { brandOf } from '@fairgarden/delivery/lib/site-brand'
import { overseerOf, type PageProps } from '@fairgarden/delivery/lib/viewer'
import { LocalePreferences } from '../_locales'
import { Sheet } from '../Sheet'

export async function generateMetadata(): Promise<Metadata> {
  return { title: await LocalePreferences.SheetTitle.text() }
}

/** One for anybody, with room for their name. */
export default async function BlankSheetPage({ params }: PageProps) {
  const { site, place } = await overseerOf(params, '/preferences/sheet')
  const [paper, brand] = await Promise.all([paperDigestsOf(site.tenant), brandOf(site, place)])
  return <Sheet trail={[{ label: <Locale.People />, href: '/preferences/people' }]} named={brand?.name ?? site.tenant} paper={paper} url={`${site.url}/preferences`.replace(/^https?:\/\//, '')} />
}
