import { notFound } from 'next/navigation'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { pagesIn, pagingOf } from '@fairgarden/delivery/lib/paging'
import { countSingle, findTogether, type By } from '@fairgarden/delivery/lib/together'
import { appNames } from '@fairgarden/delivery/lib/ui/app-names'
import { HowFar } from '@fairgarden/delivery/lib/ui/HowFar'
import { DeliveryRows, MailingRows } from '@fairgarden/delivery/lib/ui/Lists'
import { Page, Section } from '@fairgarden/delivery/lib/ui/Page'
import { Pages } from '@fairgarden/delivery/lib/ui/Pages'
import { overseerOf, type PageProps } from '@fairgarden/delivery/lib/viewer'
import { LocaleCampaigns } from './_locales'

const A_PAGE = 25

/** One campaign, or one tag: how much of what is in it arrived, and each thing, from whichever app. */
export async function TogetherPage({ params, by, name, page }: PageProps & { by: By; name: string; page: { page?: string } }) {
  const path = `/campaigns/${by === 'campaign' ? '' : 'tags/'}${encodeURIComponent(name)}`
  const { site } = await overseerOf(params, path, Promise.resolve(page))
  const count = await countSingle(site.tenant, by, name)
  const paging = pagingOf(page, A_PAGE, count)
  const [{ counts, letters, single }, apps] = await Promise.all([findTogether(site.tenant, by, name, paging), appNames(site)])
  if (counts.total === 0) notFound()
  return (
    <Page
      trail={[{ label: <Locale.Campaigns />, href: '/campaigns' }]}
      eyebrow={by === 'campaign' ? <LocaleCampaigns.IsCampaign /> : <LocaleCampaigns.IsTag />}
      title={<bdi>{name}</bdi>}
      lede={<LocaleCampaigns.Total count={counts.total} />}
    >
      <Section title={<Locale.HowFar />}>
        <HowFar counts={counts} />
      </Section>
      {letters.length > 0 ? (
        <Section title={<LocaleCampaigns.ToMany />}>
          <MailingRows items={letters} apps={apps} />
        </Section>
      ) : null}
      {single.length > 0 ? (
        <Section title={<LocaleCampaigns.ToOne />} plain={letters.length > 0}>
          <DeliveryRows items={single} apps={apps} />
          <Pages path={path} page={paging.page} count={pagesIn(count, paging)} />
        </Section>
      ) : null}
    </Page>
  )
}
