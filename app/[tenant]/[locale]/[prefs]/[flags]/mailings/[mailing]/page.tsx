import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import type { ReactNode } from 'react'
import { Button } from '@fairgarden/design/actions/button'
import { Link as TextLink } from '@fairgarden/design/actions/link'
import { Alert } from '@fairgarden/design/feedback/alert'
import { Field, FieldLabel } from '@fairgarden/design/forms/field'
import { Input } from '@fairgarden/design/forms/input'
import { RecordHeaderFact } from '@fairgarden/design/page/record-header'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { isPreview } from '@fairgarden/delivery/lib/config'
import { countBeingAddressed, lettersToTake, type Mailing } from '@fairgarden/delivery/lib/deliveries'
import { href, type Place } from '@fairgarden/delivery/lib/href'
import { findMailing, type Counts } from '@fairgarden/delivery/lib/mailings'
import { mayGoWithDigest } from '@fairgarden/delivery/lib/often'
import type { Goes } from '@fairgarden/delivery/lib/preferences'
import { countInVain, waitingForEmail, wereItNow } from '@fairgarden/delivery/lib/scheduled'
import { isEarly, zoneOf } from '@fairgarden/delivery/lib/send-at'
import { letterPolicy } from '@fairgarden/delivery/lib/shown'
import type { Site } from '@fairgarden/delivery/lib/site'
import { appNames } from '@fairgarden/delivery/lib/ui/app-names'
import { AskFirst } from '@fairgarden/delivery/lib/ui/AskFirst'
import { HeldUp } from '@fairgarden/delivery/lib/ui/HeldUp'
import { HowFar } from '@fairgarden/delivery/lib/ui/HowFar'
import { Letter } from '@fairgarden/delivery/lib/ui/Letter'
import { PeopleRows } from '@fairgarden/delivery/lib/ui/Lists'
import { Note, Page, Section, Stack } from '@fairgarden/delivery/lib/ui/Page'
import { PrintAll } from '@fairgarden/delivery/lib/ui/PrintAll'
import { GoesOut } from '@fairgarden/delivery/lib/ui/Timed'
import { TogetherFacts } from '@fairgarden/delivery/lib/ui/TogetherFacts'
import { overseerOf, type PageProps } from '@fairgarden/delivery/lib/viewer'
import { LocaleMailings } from './_locales'
import { sendNoMore, sendNow, sendToRest, setAside, stopWaiting } from './actions'

type Props = PageProps & { params: Promise<{ tenant: string; locale: string; prefs: string; flags: string; mailing: string }>; searchParams: Promise<{ said?: string; find?: string }> }

export async function generateMetadata(): Promise<Metadata> {
  return { title: await Locale.Mailings.text() }
}

/** What `?said=` says, by its code. */
const SAID: Record<string, { status: 'success' | 'warning'; title: ReactNode; note?: ReactNode }> = {
  stopped: { status: 'success', title: <LocaleMailings.SaidStopped />, note: <LocaleMailings.SaidStoppedNote /> },
  again: { status: 'success', title: <LocaleMailings.SaidAgain /> },
  now: { status: 'success', title: <LocaleMailings.SaidNow /> },
  'now-or-digest': { status: 'success', title: <Locale.SaidNowOrDigest />, note: <Locale.SaidNowOrDigestNote /> },
  'in-digests': { status: 'success', title: <LocaleMailings.SaidInDigests /> },
  'nothing-waits': { status: 'warning', title: <LocaleMailings.SaidNoEmails />, note: <LocaleMailings.SaidMovedOnNote /> },
  cancelled: { status: 'success', title: <LocaleMailings.SaidCancelled /> },
  'moved-on': { status: 'warning', title: <LocaleMailings.SaidMovedOn />, note: <LocaleMailings.SaidMovedOnNote /> },
}

/** How many of its emails wait for a digest, and until when. */
const WaitForDigests = ({ goes: { inDigest, until }, timeZone }: { goes: Goes; timeZone: string }) => (until ? <LocaleMailings.WaitForDigests count={inDigest} until={{ value: until, timeZone }} /> : null)

/** Until its time comes: when that is, how many letters there are meanwhile, and what somebody here can still do about it. */
function Waits({ place, mailing, counts, emails, goes }: { place: Place; mailing: Mailing & { sendAt: Date }; counts: Counts; emails: number; /** What would become of the emails now. */ goes: Goes }) {
  const timeZone = zoneOf(mailing)
  // What becomes of one email alone would say how whoever it is for likes to hear from the organization: so it is as on the page of a single delivery.
  const isOne = emails === 1
  const isTheirs = isOne && mayGoWithDigest(mailing)
  const [byItself, letters] = isOne ? [1, counts.toMail] : [goes.byItself, counts.toMail + goes.onPaper]
  return (
    <Section title={<GoesOut sendAt={mailing.sendAt} timeZone={mailing.timeZone} />}>
      <p>
        <LocaleMailings.LettersSoFar toPrint={counts.toMail} mailed={counts.mailed} /> {emails > 0 ? <LocaleMailings.EmailsWait count={emails} /> : null}
      </p>
      <Stack tight>
        <Stack row>
          {emails > 0 ? (
            <form action={sendNow.bind(null, place, mailing.id)}>
              <AskFirst
                title={<Locale.SendNowAsk />}
                about={
                  <>
                    {isTheirs ? <Locale.SendNowOrDigest /> : byItself > 0 ? <LocaleMailings.SendNowAbout count={byItself} /> : null} {isOne ? null : <WaitForDigests goes={goes} timeZone={timeZone} />} {letters > 0 ? <LocaleMailings.SendNowLetters /> : null}
                  </>
                }
                yes={isTheirs ? <Locale.SendNow /> : byItself > 0 ? <LocaleMailings.SendNowYes count={byItself} /> : goes.inDigest > 0 ? <LocaleMailings.SendNowDigests /> : <Locale.SendNow />}
                doing={<Locale.Sending />}
                no={<Locale.KeepWaiting />}
              >
                <Locale.SendNow />
              </AskFirst>
            </form>
          ) : null}
          <form action={stopWaiting.bind(null, place, mailing.id)}>
            <AskFirst title={<Locale.StopAsk />} about={<LocaleMailings.StopAbout />} yes={<Locale.StopYes />} doing={<Locale.Stopping />} no={<Locale.KeepIt />} destructive>
              <Locale.Stop />
            </AskFirst>
          </form>
        </Stack>
        <Note>{emails === 0 ? <LocaleMailings.EarlyNoteLetters /> : isTheirs ? <LocaleMailings.EarlyNoteOrDigest letters={counts.toMail} /> : goes.until ? <LocaleMailings.EarlyNoteDigests now={goes.byItself} until={{ value: goes.until, timeZone }} /> : counts.toMail === 0 ? <LocaleMailings.EarlyNoteEmails /> : <LocaleMailings.EarlyNote />}</Note>
      </Stack>
    </Section>
  )
}

/** How many names there are on the page, of those who wait for an email. */
const NAMES = 50

/** Whom an email waits for, by name: for somebody to have it on paper instead, who would never say so here. */
async function ByEmail({ site, place, id, emails, find }: { site: Site; place: Place; id: string; emails: number; find: string }) {
  const { items, count } = await waitingForEmail(site.tenant, id, { search: find, limit: NAMES })
  return (
    <Section title={<LocaleMailings.WhoByEmail />} id="by-email">
      <p>
        <LocaleMailings.WhoByEmailNote />
      </p>
      {emails > NAMES || find ? (
        <form action={href(`/mailings/${encodeURIComponent(id)}#by-email`, place)} role="search">
          <Stack tight>
            <Field name="find">
              <FieldLabel>
                <LocaleMailings.Find />
              </FieldLabel>
              <Input type="search" defaultValue={find} maxLength={100} autoComplete="off" />
            </Field>
            <Stack row>
              <Button type="submit">
                <LocaleMailings.FindButton />
              </Button>
            </Stack>
          </Stack>
        </form>
      ) : null}
      {count === 0 && find ? (
        <p>
          <LocaleMailings.NobodyFound what={find} />
        </p>
      ) : (
        <PeopleRows items={items} />
      )}
      {count > items.length ? (
        <Note>
          <LocaleMailings.FirstOfThem shown={items.length} count={count} />
        </Note>
      ) : null}
    </Section>
  )
}

/** One thing an app had for many people: how many have it, whom it did not reach, and what it says. */
export default async function MailingPage({ params, searchParams }: Props) {
  const { mailing: id } = await params
  const { site, place } = await overseerOf(params, `/mailings/${encodeURIComponent(id)}`, searchParams)
  const found = await findMailing(site.tenant, id)
  if (!found) notFound()
  const { mailing, counts, failed, canGoAgain, differs } = found
  const [apps, title, letters, coming, inVain, { said: did, find }] = await Promise.all([appNames(site), LocaleMailings.TheLetter.text(), lettersToTake(site.tenant, { mailing: id }), countBeingAddressed(site.tenant, { mailing: id }), countInVain(site.tenant, id), searchParams])
  const app = apps.get(mailing.service) ?? mailing.service
  const { sendAt } = mailing
  // What waits is an email, or a letter that somebody has to see to.
  const emails = counts.waiting - counts.toMail
  const early = sendAt && isEarly({ sendAt }) && counts.waiting > 0 ? { ...mailing, sendAt } : undefined
  const isGoing = did === 'now' || did === 'in-digests'
  const goes = early || isGoing ? await wereItNow(site.tenant, id) : undefined
  const isLate = did === 'nothing-waits' && sendAt && !isEarly({ sendAt })
  const notice = isLate ? { status: 'warning' as const, title: <LocaleMailings.SaidHadGone />, note: <LocaleMailings.SaidHadGoneNote /> } : did && Object.hasOwn(SAID, did) ? SAID[did === 'now-or-digest' && !mayGoWithDigest(mailing) ? 'now' : did] : undefined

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
              <LocaleMailings.DateTime at={{ value: mailing.createdAt, timeZone: zoneOf(mailing) }} />
            </time>
          </RecordHeaderFact>
          {sendAt && !early ? (
            <RecordHeaderFact label={<LocaleMailings.FactSetFor />}>
              <time dateTime={sendAt.toISOString()}>
                <LocaleMailings.DateTime at={{ value: sendAt, timeZone: zoneOf(mailing) }} />
              </time>
            </RecordHeaderFact>
          ) : null}
          <TogetherFacts campaign={mailing.campaign} tags={mailing.tags} />
        </>
      }
    >
      {mailing.preview && !isPreview() ? (
        <Alert status="warning" statusLabel={<Locale.StatusWarning />} title={<Locale.FromPreview />}>
          <Locale.FromPreviewNote />
        </Alert>
      ) : null}
      {counts.takenBack > 0 ? (
        <Alert status="warning" statusLabel={<Locale.StatusWarning />} title={counts.takenBack === counts.total ? <LocaleMailings.TakenBack /> : <LocaleMailings.RestTakenBack />}>
          {counts.takenBack === counts.total ? <LocaleMailings.TakenBackNote /> : <LocaleMailings.RestTakenBackNote />} {inVain > 0 ? <LocaleMailings.PrintedInVain count={inVain} /> : null}
        </Alert>
      ) : null}
      {notice && !((did === 'stopped' || did === 'nothing-waits') && counts.takenBack > 0) ? (
        <Alert status={notice.status} statusLabel={notice.status === 'success' ? <Locale.StatusSuccess /> : <Locale.StatusWarning />} title={notice.title}>
          {goes && isGoing ? <WaitForDigests goes={goes} timeZone={zoneOf(mailing)} /> : notice.note}
        </Alert>
      ) : null}
      {counts.waiting > 0 ? <HeldUp site={site} /> : null}

      {early && goes ? <Waits place={place} mailing={early} counts={counts} emails={emails} goes={goes} /> : null}
      {letters.length + coming > 0 ? (
        <Section title={<LocaleMailings.LettersToPrint />}>
          <PrintAll letters={letters} coming={coming} tenant={site.tenant} which={{ mailing: id }} place={place} to={`/mailings/${id}/letters`} />
          {letters.length > 0 ? <PeopleRows items={letters} /> : null}
        </Section>
      ) : null}

      <Section title={<Locale.HowFar />} plain={letters.length > 0}>
        <HowFar counts={counts} />
        {!early && emails + counts.canStop > 0 ? (
          <form action={sendNoMore.bind(null, place, id)}>
            <Stack tight>
              <p>{emails > 0 ? <LocaleMailings.WaitingNote /> : mailing.category === 'Required' ? <LocaleMailings.UpToThemRequired /> : <LocaleMailings.UpToThemNote />}</p>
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

      {early && emails > 0 ? <ByEmail site={site} place={place} id={id} emails={emails} find={(typeof find === 'string' ? find : '').trim().slice(0, 100)} /> : null}
    </Page>
  )
}
