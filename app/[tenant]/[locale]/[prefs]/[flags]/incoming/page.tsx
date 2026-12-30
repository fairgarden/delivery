import type { Metadata } from 'next'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { seeToTheRest } from '@fairgarden/delivery/lib/deliveries-api'
import { countIncoming, listedIncoming, takesMail } from '@fairgarden/delivery/lib/incoming'
import { pagesIn, pagingOf } from '@fairgarden/delivery/lib/paging'
import { appNames } from '@fairgarden/delivery/lib/ui/app-names'
import { Empty } from '@fairgarden/delivery/lib/ui/Empty'
import { MailRows } from '@fairgarden/delivery/lib/ui/Lists'
import { Page } from '@fairgarden/delivery/lib/ui/Page'
import { Pages } from '@fairgarden/delivery/lib/ui/Pages'
import { overseerOf, type PageProps } from '@fairgarden/delivery/lib/viewer'
import { LocaleIncoming } from './_locales'

export async function generateMetadata(): Promise<Metadata> {
  return { title: await Locale.Incoming.text() }
}

const A_PAGE = 25

/** Every message that came in, those an app has among them. */
export default async function IncomingPage({ params, searchParams }: PageProps & { searchParams: Promise<{ page?: string }> }) {
  const { site } = await overseerOf(params, '/incoming', searchParams)
  // What came in and was never told of is looked for now.
  seeToTheRest(site)
  const [count, takes] = await Promise.all([countIncoming(site.tenant), takesMail(site.tenant)])
  const paging = pagingOf(await searchParams, A_PAGE, count)
  const [items, apps] = await Promise.all([listedIncoming(site.tenant, paging), appNames(site)])
  return (
    <Page title={<Locale.Incoming />} lede={<LocaleIncoming.IncomingLede />}>
      {count > 0 ? (
        <MailRows items={items} apps={apps} />
      ) : takes ? (
        <Empty title={<LocaleIncoming.NothingIn />}>
          <LocaleIncoming.NothingInNote />
        </Empty>
      ) : (
        <Empty title={<LocaleIncoming.NotTaking />}>
          <LocaleIncoming.NotTakingNote />
        </Empty>
      )}
      <Pages path="/incoming" page={paging.page} count={pagesIn(count, paging)} />
    </Page>
  )
}
