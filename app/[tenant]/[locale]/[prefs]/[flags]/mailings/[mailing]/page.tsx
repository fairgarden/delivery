import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import type { ReactNode } from 'react'
import { Button } from '@fairgarden/design/actions/button'
import { Link as TextLink } from '@fairgarden/design/actions/link'
import { Alert } from '@fairgarden/design/feedback/alert'
import { RecordHeaderFact } from '@fairgarden/design/page/record-header'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { isPreview } from '@fairgarden/delivery/lib/config'
import { href } from '@fairgarden/delivery/lib/href'
import { findMailing } from '@fairgarden/delivery/lib/mailings'
import { letterPolicy } from '@fairgarden/delivery/lib/shown'
import { appNames } from '@fairgarden/delivery/lib/ui/app-names'
import { HeldUp } from '@fairgarden/delivery/lib/ui/HeldUp'
import { HowFar } from '@fairgarden/delivery/lib/ui/HowFar'
import { Letter } from '@fairgarden/delivery/lib/ui/Letter'
import { PeopleRows } from '@fairgarden/delivery/lib/ui/Lists'
import { Note, Page, Section, Stack } from '@fairgarden/delivery/lib/ui/Page'
import { TogetherFacts } from '@fairgarden/delivery/lib/ui/TogetherFacts'
import { overseerOf, type PageProps } from '@fairgarden/delivery/lib/viewer'
import { LocaleMailings } from './_locales'
import { sendNoMore, sendToRest, setAside } from './actions'

type Props = PageProps & { params: Promise<{ tenant: string; locale: string; prefs: string; flags: string; mailing: string }>; searchParams: Promise<{ said?: string }> }

export async function generateMetadata(): Promise<Metadata> {
  return { title: await Locale.Mailings.text() }
}

/** What `?said=` says, by its code. */
const SAID: Record<string, { status: 'success' | 'warning'; title: ReactNode; note?: ReactNode }> = {
  stopped: { status: 'success', title: <LocaleMailings.SaidStopped />, note: <LocaleMailings.SaidStoppedNote /> },
  again: { status: 'success', title: <LocaleMailings.SaidAgain /> },
  cancelled: { status: 'success', title: <LocaleMailings.SaidCancelled /> },
  'moved-on': { status: 'warning', title: <LocaleMailings.SaidMovedOn />, note: <LocaleMailings.SaidMovedOnNote /> },
}

/** One thing an app had for many people: how many have it, whom it did not reach, and what it says. */
export default async function MailingPage({ params, searchParams }: Props) {
  const { mailing: id } = await params
  const { site, place } = await overseerOf(params, `/mailings/${encodeURIComponent(id)}`)
  const found = await findMailing(site.tenant, id)
  if (!found) notFound()
  const { mailing, counts, failed, canGoAgain, differs } = found
  const [apps, title, { said: did }] = await Promise.all([appNames(site), LocaleMailings.TheLetter.text(), searchParams])
  const app = apps.get(mailing.service) ?? mailing.service
  const notice = did && Object.hasOwn(SAID, did) ? SAID[did] : undefined

  return (
    <Page
      trail={[{ label: <Locale.Mailings />, href: '/mailings' }]}
      title={<bdi>{mailing.subject}</bdi>}
      facts={
        <>
          <RecordHeaderFact label={<LocaleMailings.FactTo />}>
            <LocaleMailings.People count={counts.total} />
          </RecordHeaderFact>
          <RecordHeaderFact label={<LocaleMailings.FactFrom />}>{mailing.fromName ? <LocaleMailings.FromIn name={mailing.fromName} app={app} /> : app}</RecordHeaderFact>
          <RecordHeaderFact label={<LocaleMailings.FactAsked />}>
            <time dateTime={mailing.createdAt.toISOString()}>
              <LocaleMailings.DateTime at={mailing.createdAt} />
            </time>
          </RecordHeaderFact>
          <TogetherFacts campaign={mailing.campaign} tags={mailing.tags} />
        </>
      }
    >
      {mailing.preview && !isPreview() ? (
        <Alert status="warning" statusLabel={<Locale.StatusWarning />} title={<Locale.FromPreview />}>
          <Locale.FromPreviewNote />
        </Alert>
      ) : null}
      {notice ? (
        <Alert status={notice.status} statusLabel={notice.status === 'success' ? <Locale.StatusSuccess /> : <Locale.StatusWarning />} title={notice.title}>
          {notice.note}
        </Alert>
      ) : null}
      {counts.waiting > 0 ? <HeldUp site={site} /> : null}

      <Section title={<Locale.HowFar />}>
        <HowFar counts={counts} />
        {counts.waiting + counts.canStop > 0 ? (
          <form action={sendNoMore.bind(null, place, id)}>
            <Stack tight>
              <p>{counts.waiting > 0 ? <LocaleMailings.WaitingNote /> : <LocaleMailings.UpToThemNote />}</p>
              <Stack row>
                <Button type="submit">
                  <LocaleMailings.Stop />
                </Button>
              </Stack>
              <Note>
                <LocaleMailings.StopNote />
              </Note>
            </Stack>
          </form>
        ) : null}
      </Section>

      {counts.failed > 0 ? (
        <Section title={<LocaleMailings.NotReached />}>
          {mailing.secretValues.length > 0 ? (
            <p>
              <LocaleMailings.NotReachedSecret />
            </p>
          ) : !canGoAgain ? (
            <p>
              <LocaleMailings.NotReachedOver />
            </p>
          ) : (
            <form action={sendToRest.bind(null, place, id)}>
              <Stack tight>
                <Stack row>
                  <Button type="submit" name="method" value="Email">
                    <LocaleMailings.ByEmail />
                  </Button>
                  <Button type="submit" name="method" value="Mail">
                    <LocaleMailings.ByMail />
                  </Button>
                </Stack>
                <Note>
                  <LocaleMailings.ByMailNote />
                </Note>
              </Stack>
            </form>
          )}
          <form action={setAside.bind(null, place, id)}>
            <Stack row>
              <Button type="submit">
                <LocaleMailings.NothingMore />
              </Button>
            </Stack>
          </form>
          <PeopleRows items={failed} />
          {counts.failed > failed.length ? (
            <Note>
              <LocaleMailings.FirstOfThem shown={failed.length} count={counts.failed} />
            </Note>
          ) : null}
        </Section>
      ) : null}

      <Section title={<LocaleMailings.WhatItSays />} plain={counts.failed > 0}>
        {differs ? (
          <Note>
            <LocaleMailings.InBrackets />
          </Note>
        ) : null}
        <Letter title={title} html={mailing.html} policy={letterPolicy(site)} />
        {mailing.files.length > 0 ? (
          <Stack tight>
            <h3>
              <LocaleMailings.FilesWithIt />
            </h3>
            <ul>
              {mailing.files.map(({ name, size }, index) => (
                <li key={index}>
                  <TextLink href={href(`/mailings/${id}/files/${index}`, place)} target="_blank" rel="noreferrer">
                    <bdi>{name}</bdi>
                  </TextLink>{' '}
                  <LocaleMailings.Kilobytes size={Math.ceil(size / 1024)} />
                </li>
              ))}
            </ul>
          </Stack>
        ) : null}
      </Section>
    </Page>
  )
}
