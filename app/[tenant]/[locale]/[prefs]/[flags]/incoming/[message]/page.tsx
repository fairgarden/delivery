import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Button } from '@fairgarden/design/actions/button'
import { Link as TextLink } from '@fairgarden/design/actions/link'
import { Alert } from '@fairgarden/design/feedback/alert'
import { RecordHeaderFact } from '@fairgarden/design/page/record-header'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { findDelivery } from '@fairgarden/delivery/lib/deliveries'
import { href } from '@fairgarden/delivery/lib/href'
import { findIncoming, wasOpened } from '@fairgarden/delivery/lib/incoming'
import { Link } from '@fairgarden/delivery/lib/link'
import { servicesOf } from '@fairgarden/delivery/lib/services'
import { MAIL_POLICY } from '@fairgarden/delivery/lib/shown'
import { appNames } from '@fairgarden/delivery/lib/ui/app-names'
import { Letter, PlainLetter } from '@fairgarden/delivery/lib/ui/Letter'
import { Note, Page, Section, Stack } from '@fairgarden/delivery/lib/ui/Page'
import { overseerOf, type PageProps } from '@fairgarden/delivery/lib/viewer'
import { LocaleIncoming } from './_locales'
import { pass } from './actions'

type Props = PageProps & { params: Promise<{ tenant: string; locale: string; prefs: string; flags: string; message: string }>; searchParams: Promise<{ said?: string }> }

// Never the subject: a title is in the browser's history.
export async function generateMetadata(): Promise<Metadata> {
  return { title: await Locale.Incoming.text() }
}

/** One message that came in: what it says, what came with it, and which app it is for. */
export default async function MessagePage({ params, searchParams }: Props) {
  const { message: id } = await params
  const { site, place, sub } = await overseerOf(params, `/incoming/${encodeURIComponent(id)}`, searchParams)
  const message = await findIncoming(site.tenant, id)
  if (!message) notFound()
  const [, answered, apps, title, { said }, somebody] = await Promise.all([
    message.openedAt ? undefined : wasOpened(site.tenant, id, sub),
    message.deliveryId ? findDelivery(site.tenant, message.deliveryId) : undefined,
    appNames(site),
    LocaleIncoming.TheMessage.text(),
    searchParams,
    Locale.Somebody.text(),
  ])
  const { fromName, fromAddress, subject, html, text, files, infected, forged, junk, service, handoff } = message
  const app = service ? (apps.get(service) ?? service) : ''
  const others = servicesOf(site).filter(({ name, isId }) => !isId && !(name === service && handoff !== 'Failed' && handoff !== 'NotTaken'))
  const re = await LocaleIncoming.Re.text({ subject: subject ?? '' })

  return (
    <Page
      trail={[{ label: <Locale.Incoming />, href: '/incoming' }]}
      title={subject ? <bdi>{subject}</bdi> : <Locale.NoSubject />}
      facts={
        <>
          <RecordHeaderFact label={<LocaleIncoming.FactFrom />}>
            <bdi>{fromName && fromAddress ? `${fromName} <${fromAddress}>` : (fromName ?? fromAddress ?? somebody)}</bdi>
          </RecordHeaderFact>
          {message.toAddresses.length > 0 ? (
            <RecordHeaderFact label={<LocaleIncoming.FactTo />}>
              <bdi>{message.toAddresses.slice(0, 5).join(', ')}</bdi>
            </RecordHeaderFact>
          ) : null}
          <RecordHeaderFact label={<LocaleIncoming.FactCame />}>
            <time dateTime={message.receivedAt.toISOString()}>
              <LocaleIncoming.DateTime at={message.receivedAt} />
            </time>
          </RecordHeaderFact>
        </>
      }
    >
      {said === 'passed' && handoff !== 'NotTaken' ? <Alert status="success" statusLabel={<Locale.StatusSuccess />} title={<LocaleIncoming.Passed />} /> : null}
      {said === 'not-passed' ? <Alert status="warning" statusLabel={<Locale.StatusWarning />} title={<LocaleIncoming.NotPassed />} /> : null}
      {infected ? (
        <Alert status="danger" statusLabel={<Locale.StatusError />} title={<LocaleIncoming.Infected />}>
          <LocaleIncoming.InfectedNote />
        </Alert>
      ) : null}
      {forged && !infected ? (
        <Alert status="warning" statusLabel={<Locale.StatusWarning />} title={<LocaleIncoming.Forged />}>
          <LocaleIncoming.ForgedNote />
        </Alert>
      ) : null}
      {junk && !infected ? (
        <Note>
          <LocaleIncoming.JunkNote />
        </Note>
      ) : null}
      {service && handoff ? (
        <p>
          {handoff === 'Taken' ? (
            <LocaleIncoming.AppHasIt app={app} />
          ) : handoff === 'Waiting' ? (
            <LocaleIncoming.AppGetsIt app={app} />
          ) : handoff === 'NotTaken' ? (
            <LocaleIncoming.AppTakesNone app={app} />
          ) : (
            <LocaleIncoming.AppNotReached app={app} />
          )}
        </p>
      ) : null}

      {answered ? (
        <Section title={<LocaleIncoming.Answers />}>
          <p>
            <TextLink render={<Link href={`/deliveries/${answered.delivery.id}`} />}>
              <bdi>{answered.delivery.subject}</bdi>
            </TextLink>
          </p>
        </Section>
      ) : null}

      {infected ? null : (
        <Section title={<LocaleIncoming.WhatItSays />}>
          {html ? (
            <Letter title={title} html={html} policy={MAIL_POLICY} />
          ) : text ? (
            <PlainLetter>{text}</PlainLetter>
          ) : (
            <p>
              <LocaleIncoming.SaysNothing />
            </p>
          )}
          <Stack row>
            {fromAddress && !junk ? (
              <Button variant="solid" render={<a href={`mailto:${encodeURIComponent(fromAddress)}?subject=${encodeURIComponent(re)}`} />} nativeButton={false}>
                <LocaleIncoming.Answer />
              </Button>
            ) : null}
            <Button render={<a href={href(`/incoming/${id}/original`, place)} download />} nativeButton={false}>
              <LocaleIncoming.SaveOriginal />
            </Button>
          </Stack>
        </Section>
      )}

      {files.length > 0 ? (
        <Section title={<LocaleIncoming.CameWithIt />}>
          <Note>
            <LocaleIncoming.CameWithItNote />
          </Note>
          <ul>
            {files.map(({ name, size }, index) => (
              <li key={index}>
                <TextLink href={href(`/incoming/${id}/files/${index}`, place)} download>
                  {name ? <bdi>{name}</bdi> : <LocaleIncoming.FileNumber number={index + 1} />}
                </TextLink>{' '}
                <LocaleIncoming.Kilobytes size={Math.ceil(size / 1024)} />
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {!infected && others.length > 0 ? (
        <Section title={<LocaleIncoming.PassOn />}>
          <Note>
            <LocaleIncoming.PassOnNote />
          </Note>
          <form action={pass.bind(null, place, id)}>
            <Stack row>
              {others.map(({ name }) => (
                <Button key={name} type="submit" name="app" value={name}>
                  <LocaleIncoming.PassTo app={apps.get(name) ?? name} />
                </Button>
              ))}
            </Stack>
          </form>
        </Section>
      ) : null}
    </Page>
  )
}
