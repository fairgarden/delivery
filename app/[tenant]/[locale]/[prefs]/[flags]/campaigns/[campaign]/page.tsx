import type { Metadata } from 'next'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import type { PageProps } from '@fairgarden/delivery/lib/viewer'
import { TogetherPage } from '../TogetherPage'

type Props = PageProps & { params: Promise<{ tenant: string; locale: string; prefs: string; flags: string; campaign: string }>; searchParams: Promise<{ page?: string }> }

export async function generateMetadata(): Promise<Metadata> {
  return { title: await Locale.Campaigns.text() }
}

export default async function CampaignPage({ params, searchParams }: Props) {
  return <TogetherPage params={params} by="campaign" name={decodeURIComponent((await params).campaign)} page={await searchParams} />
}
