import { redirect } from 'next/navigation'
import { Button } from '@fairgarden/design/actions/button'
import { Alert } from '@fairgarden/design/feedback/alert'
import { toDo } from '@fairgarden/delivery/lib/deliveries'
import { seeToTheRest } from '@fairgarden/delivery/lib/deliveries-api'
import { providerAt } from '@fairgarden/delivery/lib/email'
import { href, signInHref, type Place } from '@fairgarden/delivery/lib/href'
import { newMail } from '@fairgarden/delivery/lib/incoming'
import { mailingsToDo } from '@fairgarden/delivery/lib/mailings'
import { appNames } from '@fairgarden/delivery/lib/ui/app-names'
import { Empty } from '@fairgarden/delivery/lib/ui/Empty'
import { HeldUp } from '@fairgarden/delivery/lib/ui/HeldUp'
import { DeliveryRows, MailingRows, MailRows } from '@fairgarden/delivery/lib/ui/Lists'
import { MembersOnly } from '@fairgarden/delivery/lib/ui/MembersOnly'
import { Page, Section, Stack } from '@fairgarden/delivery/lib/ui/Page'
import { SignInFailed } from '@fairgarden/delivery/lib/ui/SignInFailed'
import { viewerOf, type PageProps } from '@fairgarden/delivery/lib/viewer'
import { Locale } from './_locales'

/** What waits for whoever looks after deliveries; or, for someone not signed in, the way in; or, for anybody else, whom it is for. */
export default async function Home({ params, searchParams }: PageProps & { searchParams: Promise<{ error?: string; said?: string }> }) {
  const { tenant, locale } = await params
  const place: Place = { tenant, locale }
  const { site, session, overseer, outsider } = await viewerOf(tenant)
  const { error, said } = await searchParams
  const failed = <SignInFailed error={error} />

  if (outsider) {
    return (
      <MembersOnly site={site} place={place} sub={outsider.sub} who={outsider.email ?? outsider.name}>
        {failed}
      </MembersOnly>
    )
  }
  if (!session) {
    return (
      <Page title={<Locale.Welcome />} lede={<Locale.WelcomeLede />}>
        {failed}
        <Stack row>
          <Button variant="solid" size="lg" render={<a href={signInHref(place, '/')} />} nativeButton={false}>
            <Locale.SignIn />
          </Button>
        </Stack>
      </Page>
    )
  }
  // What there is here for everybody else: how often they hear from the organization.
  if (!overseer) redirect(href(`/preferences${error ? `?${new URLSearchParams({ error })}` : ''}`, place))

  // What is due goes out, and what came in is looked for, whenever somebody looks after either.
  seeToTheRest(site)
  const [{ failed: lost, toMail, toHandOver }, many, mail, apps] = await Promise.all([toDo(site.tenant), mailingsToDo(site.tenant), newMail(site.tenant), appNames(site)])
  const parts = [
    {
      key: 'lost',
      count: lost.length + many.length,
      title: <Locale.DidNotArrive />,
      list: (
        <>
          {many.length > 0 ? <MailingRows items={many} apps={apps} /> : null}
          {lost.length > 0 ? <DeliveryRows items={lost} apps={apps} /> : null}
        </>
      ),
    },
    { key: 'mail', count: toMail.length, title: <Locale.ToMail />, list: <DeliveryRows items={toMail} apps={apps} /> },
    { key: 'hand', count: toHandOver.length, title: <Locale.ToHandOver />, list: <DeliveryRows items={toHandOver} apps={apps} /> },
    { key: 'new', count: mail.length, title: <Locale.NewMail />, list: <MailRows items={mail} apps={apps} /> },
  ].filter(({ count }) => count > 0)
  return (
    <Page title={<Locale.ToDo />} lede={<Locale.ToDoLede />}>
      {failed}
      {said === 'put-back' ? (
        <Alert status="warning" statusLabel={<Locale.StatusWarning />} title={<Locale.PutBack />}>
          <Locale.PutBackNote />
        </Alert>
      ) : null}
      {providerAt(site) ? (
        <HeldUp site={site} />
      ) : (
        <Alert status="warning" statusLabel={<Locale.StatusWarning />} title={<Locale.NoEmail />}>
          <Locale.NoEmailNote />
        </Alert>
      )}
      {parts.length === 0 ? (
        <Empty title={<Locale.NothingToDo />}>
          <Locale.NothingToDoNote />
        </Empty>
      ) : null}
      {parts.map(({ key, title, list }, place) => (
        // A list ends in a rule, which is the next one's.
        <Section key={key} title={title} plain={place > 0}>
          {list}
        </Section>
      ))}
    </Page>
  )
}
