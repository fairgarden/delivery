import type { Metadata } from 'next'
import { Button } from '@fairgarden/design/actions/button'
import { Field, FieldLabel } from '@fairgarden/design/forms/field'
import { Input } from '@fairgarden/design/forms/input'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { href } from '@fairgarden/delivery/lib/href'
import { Link } from '@fairgarden/delivery/lib/link'
import { pagesIn, pagingOf } from '@fairgarden/delivery/lib/paging'
import { countPeople, listedPeople } from '@fairgarden/delivery/lib/preferences'
import { Empty } from '@fairgarden/delivery/lib/ui/Empty'
import { Note, Page, Section, Stack } from '@fairgarden/delivery/lib/ui/Page'
import { Pages } from '@fairgarden/delivery/lib/ui/Pages'
import { Row, Rows } from '@fairgarden/delivery/lib/ui/Rows'
import { overseerOf, type PageProps } from '@fairgarden/delivery/lib/viewer'
import { LocalePreferencesPeople } from './_locales'

export async function generateMetadata(): Promise<Metadata> {
  return { title: await Locale.People.text() }
}

const A_PAGE = 50

/** Whom there is to ask, by name alone: what each has said is on a page of its own, and opening that is written down. */
export default async function PeoplePage({ params, searchParams }: PageProps & { searchParams: Promise<{ page?: string; find?: string }> }) {
  const { site, place } = await overseerOf(params, '/preferences/people', searchParams)
  const asked = await searchParams
  const search = (typeof asked.find === 'string' ? asked.find : '').trim().slice(0, 100)
  const count = await countPeople(site.tenant, search)
  const paging = pagingOf(asked, A_PAGE, count)
  const items = await listedPeople(site.tenant, { search, ...paging })
  return (
    <Page title={<Locale.People />} lede={<LocalePreferencesPeople.PeopleLede />}>
      <form action={href('/preferences/people', place)} role="search">
        <Stack tight>
          <Field name="find">
            <FieldLabel>
              <LocalePreferencesPeople.Search />
            </FieldLabel>
            <Input type="search" defaultValue={search} maxLength={100} autoComplete="off" />
          </Field>
          <Stack row>
            <Button type="submit">
              <LocalePreferencesPeople.SearchButton />
            </Button>
          </Stack>
        </Stack>
      </form>
      {count === 0 ? (
        <Empty title={search ? <LocalePreferencesPeople.NobodyFound what={search} /> : <LocalePreferencesPeople.NobodyYet />}>
          <LocalePreferencesPeople.NobodyFoundNote />
        </Empty>
      ) : (
        <Rows>
          {items.map(({ account, name }) => (
            <Row key={account} level={2} href={`/preferences/people/${encodeURIComponent(account)}`} title={<bdi>{name}</bdi>} />
          ))}
        </Rows>
      )}
      <Pages path={search ? `/preferences/people?${new URLSearchParams({ find: search })}` : '/preferences/people'} page={paging.page} count={pagesIn(count, paging)} />
      <Section plain>
        <Stack tight>
          <Stack row>
            <Button render={<Link href="/preferences/sheet" />} nativeButton={false}>
              <LocalePreferencesPeople.BlankSheet />
            </Button>
          </Stack>
          <Note>
            <LocalePreferencesPeople.BlankSheetNote />
          </Note>
        </Stack>
      </Section>
    </Page>
  )
}
