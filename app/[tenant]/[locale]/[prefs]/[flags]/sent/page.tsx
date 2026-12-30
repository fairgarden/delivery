import type { Metadata } from 'next'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { countSent, listed } from '@fairgarden/delivery/lib/deliveries'
import { pagesIn, pagingOf } from '@fairgarden/delivery/lib/paging'
import { appNames } from '@fairgarden/delivery/lib/ui/app-names'
import { Empty } from '@fairgarden/delivery/lib/ui/Empty'
import { DeliveryRows } from '@fairgarden/delivery/lib/ui/Lists'
import { Page } from '@fairgarden/delivery/lib/ui/Page'
import { Pages } from '@fairgarden/delivery/lib/ui/Pages'
import { overseerOf, type PageProps } from '@fairgarden/delivery/lib/viewer'

export async function generateMetadata(): Promise<Metadata> {
  return { title: await Locale.Sent.text() }
}

const A_PAGE = 25

/** Everything an app had for somebody, whatever became of it. */
export default async function SentPage({ params, searchParams }: PageProps & { searchParams: Promise<{ page?: string }> }) {
  const { site } = await overseerOf(params, '/sent', searchParams)
  const count = await countSent(site.tenant)
  const paging = pagingOf(await searchParams, A_PAGE, count)
  const [items, apps] = await Promise.all([listed(site.tenant, paging), appNames(site)])
  return (
    <Page title={<Locale.Sent />} lede={<Locale.SentLede />}>
      {count === 0 ? (
        <Empty title={<Locale.NothingSent />}>
          <Locale.NothingSentNote />
        </Empty>
      ) : (
        <DeliveryRows items={items} apps={apps} />
      )}
      <Pages path="/sent" page={paging.page} count={pagesIn(count, paging)} />
    </Page>
  )
}
