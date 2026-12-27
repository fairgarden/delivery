import { Button } from '@fairgarden/design/actions/button'
import { Link } from '@fairgarden/delivery/lib/link'
import { Page, Stack } from '@fairgarden/delivery/lib/ui/Page'
import { Locale } from './_locales'

/** Nothing is at this address: a link outlived what it was to, most often, so it says where the rest is. */
export default function NotFound() {
  return (
    <Page title={<Locale.NothingHere />} lede={<Locale.NothingHereNote />}>
      <Stack row>
        <Button variant="solid" render={<Link href="/" />} nativeButton={false}>
          <Locale.ToDo />
        </Button>
        <Button render={<Link href="/sent" />} nativeButton={false}>
          <Locale.Sent />
        </Button>
      </Stack>
    </Page>
  )
}
