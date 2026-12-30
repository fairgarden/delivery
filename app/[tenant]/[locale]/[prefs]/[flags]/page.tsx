import { redirect } from 'next/navigation'
import { Button } from '@fairgarden/design/actions/button'
import { Alert } from '@fairgarden/design/feedback/alert'
import { countBeingAddressed, toDo } from '@fairgarden/delivery/lib/deliveries'
import { seeToTheRest } from '@fairgarden/delivery/lib/deliveries-api'
import { providerAt } from '@fairgarden/delivery/lib/email'
import { href, signInHref, withQuery, type Place } from '@fairgarden/delivery/lib/href'
import { newMail } from '@fairgarden/delivery/lib/incoming'
import { mailingsToDo } from '@fairgarden/delivery/lib/mailings'
import { lettersInVain } from '@fairgarden/delivery/lib/scheduled'
import { appNames } from '@fairgarden/delivery/lib/ui/app-names'
import { Empty } from '@fairgarden/delivery/lib/ui/Empty'
import { HeldUp } from '@fairgarden/delivery/lib/ui/HeldUp'
import { DeliveryRows, MailingRows, MailRows } from '@fairgarden/delivery/lib/ui/Lists'
import { MembersOnly } from '@fairgarden/delivery/lib/ui/MembersOnly'
import { Page, Section, Stack } from '@fairgarden/delivery/lib/ui/Page'
import { PrintAll } from '@fairgarden/delivery/lib/ui/PrintAll'
import { Row, Rows } from '@fairgarden/delivery/lib/ui/Rows'
import { NotSignedIn, SignInFailed } from '@fairgarden/delivery/lib/ui/SignInFailed'
import { viewerOf, type PageProps } from '@fairgarden/delivery/lib/viewer'
import { Locale } from './_locales'
import { markPutAway } from './actions'

/** What waits for whoever looks after deliveries; or, for anybody else, whom it is for; or, for one who could not sign in, why. */
export default async function Home({ params, searchParams }: PageProps & { searchParams: Promise<{ error?: string; said?: string }> }) {
  const { tenant, locale } = await params
  const place: Place = { tenant, locale }
  const { site, session, overseer, outsider } = await viewerOf(tenant)
  const { error, ...query } = await searchParams
  const { said } = query
  const failed = <SignInFailed error={error} />

  if (outsider) {
    return (
      <MembersOnly site={site} place={place} sub={outsider.sub} who={outsider.email ?? outsider.name}>
        {failed}
      </MembersOnly>
    )
  }
  if (!session) {
    // Only where it did not work are they here for longer: this never sends anybody on by itself.
    if (!error) redirect(signInHref(place, withQuery('/', query)))
    return <NotSignedIn site={site} place={place} error={error} />
  }
  // What there is here for everybody else: how often they hear from the organization.
  if (!overseer) redirect(href(`/preferences${error ? `?${new URLSearchParams({ error })}` : ''}`, place))

  // What is due goes out, and what came in is looked for, whenever somebody looks after either.
  seeToTheRest(site)
  const [{ failed: lost, toMail, toHandOver }, coming, many, mail, inVain, apps] = await Promise.all([toDo(site.tenant), countBeingAddressed(site.tenant, { how: 'mailed' }), mailingsToDo(site.tenant), newMail(site.tenant), lettersInVain(site.tenant), appNames(site)])
  const parts = [
    {
      // First, while they lie beside the ones that are to be mailed.
      key: 'in-vain',
      count: inVain.length,
      title: <Locale.DoNotMail />,
      list: (
        <>
          <p>
            <Locale.DoNotMailLede />
          </p>
          <form action={markPutAway.bind(null, place)}>
            <Stack row>
              <Button type="submit">
                <Locale.PutAway />
              </Button>
            </Stack>
          </form>
          <Rows>
            {inVain.map(({ id, subject, count, service }) => (
              <Row key={id} href={`/mailings/${id}`} title={<bdi>{subject}</bdi>}>
                <Locale.LettersFrom count={count} app={apps.get(service) ?? service} />
              </Row>
            ))}
          </Rows>
        </>
      ),
    },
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
    {
      key: 'mail',
      count: toMail.length + coming,
      title: <Locale.ToMail />,
      list: (
        <>
          <PrintAll letters={toMail} coming={coming} tenant={site.tenant} which={{ how: 'mailed' }} place={place} to="/letters" />
          {toMail.length > 0 ? <DeliveryRows items={toMail} apps={apps} /> : null}
        </>
      ),
    },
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
      {said === 'put-away' ? <Alert status="success" statusLabel={<Locale.StatusSuccess />} title={<Locale.SaidPutAway />} /> : null}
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
        // A list ends in a rule, which is the next one's: all but the letters, while there is none to print yet.
        <Section key={key} title={title} plain={place > 0 && (parts[place - 1].key !== 'mail' || toMail.length > 0)}>
          {list}
        </Section>
      ))}
    </Page>
  )
}
