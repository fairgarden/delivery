import type { Metadata } from 'next'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { countDigests, listedDigests } from '@fairgarden/delivery/lib/deliveries'
import { pagesIn, pagingOf } from '@fairgarden/delivery/lib/paging'
import { Empty } from '@fairgarden/delivery/lib/ui/Empty'
import { DigestRows } from '@fairgarden/delivery/lib/ui/Lists'
import { Page } from '@fairgarden/delivery/lib/ui/Page'
import { Pages } from '@fairgarden/delivery/lib/ui/Pages'
import { overseerOf, type PageProps } from '@fairgarden/delivery/lib/viewer'

export async function generateMetadata(): Promise<Metadata> {
  return { title: await Locale.Digests.text() }
}

const A_PAGE = 25

/** What could wait, all together: one for each person. */
export default async function DigestsPage({ params, searchParams }: PageProps & { searchParams: Promise<{ page?: string }> }) {
  const { site } = await overseerOf(params, '/digests', searchParams)
  const count = await countDigests(site.tenant)
  const paging = pagingOf(await searchParams, A_PAGE, count)
  const items = await listedDigests(site.tenant, paging)
  return (
    <Page title={<Locale.Digests />} lede={<Locale.DigestsLede />}>
      {count === 0 ? (
        <Empty title={<Locale.NoDigests />}>
          <Locale.NoDigestsNote />
        </Empty>
      ) : (
        <DigestRows items={items} />
      )}
      <Pages path="/digests" page={paging.page} count={pagesIn(count, paging)} />
    </Page>
  )
}
