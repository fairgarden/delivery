import type { Metadata } from 'next'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { countMailings, listedMailings } from '@fairgarden/delivery/lib/mailings'
import { pagesIn, pagingOf } from '@fairgarden/delivery/lib/paging'
import { appNames } from '@fairgarden/delivery/lib/ui/app-names'
import { Empty } from '@fairgarden/delivery/lib/ui/Empty'
import { MailingRows } from '@fairgarden/delivery/lib/ui/Lists'
import { Page } from '@fairgarden/delivery/lib/ui/Page'
import { Pages } from '@fairgarden/delivery/lib/ui/Pages'
import { overseerOf, type PageProps } from '@fairgarden/delivery/lib/viewer'

export async function generateMetadata(): Promise<Metadata> {
  return { title: await Locale.Mailings.text() }
}

const A_PAGE = 25

/** What an app had for many people at once, whatever became of it. */
export default async function MailingsPage({ params, searchParams }: PageProps & { searchParams: Promise<{ page?: string }> }) {
  const { site } = await overseerOf(params, '/mailings', searchParams)
  const count = await countMailings(site.tenant)
  const paging = pagingOf(await searchParams, A_PAGE, count)
  const [items, apps] = await Promise.all([listedMailings(site.tenant, paging), appNames(site)])
  return (
    <Page title={<Locale.Mailings />} lede={<Locale.MailingsLede />}>
      {count === 0 ? (
        <Empty title={<Locale.NoMailings />}>
          <Locale.NoMailingsNote />
        </Empty>
      ) : (
        <MailingRows items={items} apps={apps} />
      )}
      <Pages path="/mailings" page={paging.page} count={pagesIn(count, paging)} />
    </Page>
  )
}
