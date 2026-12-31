import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { after } from 'next/server'
import type { ReactNode } from 'react'
import { Button } from '@fairgarden/design/actions/button'
import { Link as TextLink } from '@fairgarden/design/actions/link'
import { ActivityFeed, ActivityItem } from '@fairgarden/design/content/activity'
import { Alert } from '@fairgarden/design/feedback/alert'
import { Badge } from '@fairgarden/design/feedback/badge'
import { RecordHeaderFact } from '@fairgarden/design/page/record-header'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { isPreview } from '@fairgarden/delivery/lib/config'
import { canGoAgain, canPrint, canTakeBack, couldGoAgain, findDelivery, isPaper, isUpToThem, listedIn, mayHaveGone, wasRead, type Attempt, type Delivery, type Event } from '@fairgarden/delivery/lib/deliveries'
import { href, signInHref, type Place } from '@fairgarden/delivery/lib/href'
import { answersTo } from '@fairgarden/delivery/lib/incoming'
import { Link } from '@fairgarden/delivery/lib/link'
import { latestDay } from '@fairgarden/delivery/lib/noted'
import { mayGoWithDigest } from '@fairgarden/delivery/lib/often'
import { namesOf } from '@fairgarden/delivery/lib/people'
import type { Method } from '@fairgarden/delivery/lib/schema'
import { linesOf, returnToOf, type ReturnTo } from '@fairgarden/delivery/lib/settings'
import { isDueToday, isEarly, mailBy, zoneOf } from '@fairgarden/delivery/lib/send-at'
import { letterPolicy } from '@fairgarden/delivery/lib/shown'
import { appNames } from '@fairgarden/delivery/lib/ui/app-names'
import { AskFirst } from '@fairgarden/delivery/lib/ui/AskFirst'
import { Letter } from '@fairgarden/delivery/lib/ui/Letter'
import { DeliveryRows, MailRows } from '@fairgarden/delivery/lib/ui/Lists'
import { Opens } from '@fairgarden/delivery/lib/ui/Opens'
import { Note, Page, Section, Stack } from '@fairgarden/delivery/lib/ui/Page'
import { Address, Step, Steps } from '@fairgarden/delivery/lib/ui/Steps'
import { GoesOut } from '@fairgarden/delivery/lib/ui/Timed'
import { METHOD, PhaseBadge, reasonIn } from '@fairgarden/delivery/lib/ui/Ways'
import { TogetherFacts } from '@fairgarden/delivery/lib/ui/TogetherFacts'
import type { Again } from '@fairgarden/delivery/lib/ui/Unsent'
import { overseerOf, type PageProps } from '@fairgarden/delivery/lib/viewer'
import { LocaleDeliveries } from './_locales'
import { again, markCameBack, markMailed, markReceived, sendNow, setAside } from './actions'
import { NotedForm } from './NotedForm'

type Props = PageProps & { params: Promise<{ tenant: string; locale: string; prefs: string; flags: string; delivery: string }>; searchParams: Promise<{ said?: string }> }

// Never the subject: a title is in the browser's history, and it was written to somebody else.
export async function generateMetadata(): Promise<Metadata> {
  return { title: await Locale.Sent.text() }
}

/** What `?said=` says, by its code. */
const SAID: Record<string, { status: 'success' | 'warning'; title: ReactNode; note?: ReactNode }> = {
  mailed: { status: 'success', title: <LocaleDeliveries.SaidMailed /> },
  delivered: { status: 'success', title: <LocaleDeliveries.SaidDelivered /> },
  'came-back': { status: 'success', title: <LocaleDeliveries.SaidCameBack /> },
  again: { status: 'success', title: <LocaleDeliveries.SaidAgain /> },
  now: { status: 'success', title: <LocaleDeliveries.SaidNow /> },
  'now-or-digest': { status: 'success', title: <Locale.SaidNowOrDigest />, note: <Locale.SaidNowOrDigestNote /> },
  'a-letter': { status: 'success', title: <LocaleDeliveries.SaidALetter />, note: <LocaleDeliveries.SaidALetterNote /> },
  waits: { status: 'success', title: <LocaleDeliveries.SaidWaits /> },
  cancelled: { status: 'success', title: <LocaleDeliveries.SaidCancelled /> },
  'moved-on': { status: 'warning', title: <LocaleDeliveries.SaidMovedOn />, note: <LocaleDeliveries.SaidMovedOnNote /> },
  'not-now': { status: 'warning', title: <LocaleDeliveries.SaidNotNow />, note: <LocaleDeliveries.SaidNotNowNote /> },
  'no-address': { status: 'warning', title: <LocaleDeliveries.SaidNoAddress />, note: <LocaleDeliveries.SaidNoAddressNote /> },
  'not-allowed': { status: 'warning', title: <LocaleDeliveries.SaidNotAllowed />, note: <LocaleDeliveries.SaidNotAllowedNote /> },
  'opened-before': { status: 'warning', title: <LocaleDeliveries.SaidOpenedBefore />, note: <LocaleDeliveries.SaidOpenedBeforeNote /> },
}

interface Shown {
  place: Place
  delivery: Delivery
  attempt: Attempt
}

/** Its page, to load again or to come back to, for a form on it that got no answer. */
const againAt = (place: Place, { id }: Pick<Delivery, 'id'>): Again => ({ page: href(`/deliveries/${id}`, place), signIn: signInHref(place, `/deliveries/${id}`) })

/** The letter and what goes with it. */
function Printing({ place, delivery }: Pick<Shown, 'place' | 'delivery'>) {
  return (
    <>
      <Step title={<LocaleDeliveries.PrintLetter />} note={canPrint(delivery) ? <LocaleDeliveries.PrintLetterNote /> : <LocaleDeliveries.LetterGone />}>
        {canPrint(delivery) ? (
          <Opens place={place} to={`/deliveries/${delivery.id}/letter`} solid>
            <LocaleDeliveries.OpenLetter />
          </Opens>
        ) : null}
      </Step>
      {delivery.files.length > 0 ? (
        <Step title={<LocaleDeliveries.PrintFiles />}>
          <Files place={place} delivery={delivery} />
        </Step>
      ) : null}
    </>
  )
}

const Files = ({ place, delivery }: Pick<Shown, 'place' | 'delivery'>) => (
  <ul>
    {delivery.files.map(({ name, size }, index) => (
      <li key={index}>
        <TextLink href={href(`/deliveries/${delivery.id}/files/${index}`, place)} target="_blank" rel="noreferrer">
          <bdi>{name}</bdi>
        </TextLink>{' '}
        <LocaleDeliveries.Kilobytes size={Math.ceil(size / 1024)} />
      </li>
    ))}
  </ul>
)

/** Saying that it is on its way: `before`, where that was most likely not today. */
const Mailed = ({ place, delivery, attempt, before }: Shown & { before?: boolean }) => {
  const certified = attempt.method === 'CertifiedMail'
  return <NotedForm save={markMailed.bind(null, place, delivery.id, certified)} again={againAt(place, delivery)} latest={latestDay()} day={<LocaleDeliveries.MailedOn />} isEarlier={before} certified={certified} button={<LocaleDeliveries.MarkMailed />} />
}

/** Saying that it was put in their hands. */
const Given = ({ place, delivery, before }: Shown & { before?: boolean }) => (
  <NotedForm save={markReceived.bind(null, place, delivery.id)} again={againAt(place, delivery)} latest={latestDay()} day={<LocaleDeliveries.GivenOn />} isEarlier={before} who={{ name: delivery.recipientName }} button={<LocaleDeliveries.MarkDelivered />} />
)

/** An email whose time has not come: when that is. One of many goes with the others, or not at all: on its own, it can go now. */
const Waits = ({ place, delivery }: { place: Place; delivery: Delivery & { sendAt: Date } }) => (
  <Section title={<GoesOut sendAt={delivery.sendAt} timeZone={delivery.timeZone} />}>
    <p>
      {mayGoWithDigest(delivery) ? <LocaleDeliveries.GoesByItselfOrDigest /> : <LocaleDeliveries.GoesByItself />}
    </p>
    <Stack row>
      {delivery.mailingId ? null : (
        <form action={sendNow.bind(null, place, delivery.id)}>
          <AskFirst title={<Locale.SendNowAsk />} about={mayGoWithDigest(delivery) ? <Locale.SendNowOrDigest /> : <LocaleDeliveries.SendNowAbout />} yes={<Locale.SendNow />} doing={<Locale.Sending />} no={<Locale.KeepWaiting />}>
            <Locale.SendNow />
          </AskFirst>
        </form>
      )}
      <form action={setAside.bind(null, place, delivery.id)}>
        <AskFirst title={<Locale.StopAsk />} about={<LocaleDeliveries.StopAbout />} yes={<Locale.StopYes />} doing={<Locale.Stopping />} no={<Locale.KeepIt />} destructive>
          <Locale.Stop />
        </AskFirst>
      </form>
    </Stack>
  </Section>
)

/** Its app, or somebody here, had it not go after all: what that is for whoever has it in their hands. */
function TakenBack({ method, printed }: { method: Method; printed: boolean }) {
  const onPaper = printed && isPaper(method)
  return (
    <Alert
      status="warning"
      statusLabel={<Locale.StatusWarning />}
      title={!onPaper ? <LocaleDeliveries.TakenBack /> : method === 'InPerson' ? <LocaleDeliveries.TakenBackPrintedInPerson /> : <LocaleDeliveries.TakenBackPrinted />}
    >
      {onPaper ? <LocaleDeliveries.TakenBackPrintedNote /> : <LocaleDeliveries.TakenBackNote />}
    </Alert>
  )
}

/** It is of no more use, and nobody had written down that it went: which it may have, before that. */
const WentBefore = (shown: Shown) => {
  const isBrought = shown.attempt.method === 'InPerson'
  return (
    <Section title={isBrought ? <LocaleDeliveries.GivenBefore /> : <LocaleDeliveries.MailedBefore />}>
      <Stack>
        <p>
          <LocaleDeliveries.WentBeforeNote />
        </p>
        {isBrought ? <Given {...shown} before /> : <Mailed {...shown} before />}
      </Stack>
    </Section>
  )
}

/** Everything there is to do with a letter, up to saying that it is on its way. */
function Mailing({ place, delivery, attempt, from }: Shown & { from: ReturnTo }) {
  const certified = attempt.method === 'CertifiedMail'
  const abroad = attempt.abroad === true
  if (certified && abroad) {
    return (
      <Alert status="warning" statusLabel={<Locale.StatusWarning />} title={<LocaleDeliveries.CertifiedAbroad />}>
        <LocaleDeliveries.CertifiedAbroadNote />
      </Alert>
    )
  }
  return (
    <Steps>
      <Printing place={place} delivery={delivery} />
      <Step title={<LocaleDeliveries.Envelope />} note={<LocaleDeliveries.EnvelopeNote />}>
        <Opens place={place} to={`/deliveries/${delivery.id}/envelope`}>
          <LocaleDeliveries.OpenEnvelope />
        </Opens>
        {from.address ? (
          <Address label={<LocaleDeliveries.AddressFrom />} name={from.name} lines={linesOf(from.address)} />
        ) : (
          <p>
            <LocaleDeliveries.AddressFromMissing />{' '}
            <TextLink render={<Link href="/settings" />}>
              <LocaleDeliveries.AddressFromSet />
            </TextLink>
          </p>
        )}
      </Step>
      {certified ? (
        <>
          <Step title={<LocaleDeliveries.CertifiedForms />} note={<LocaleDeliveries.CertifiedFormsNote />} />
          <Step title={<LocaleDeliveries.CertifiedCounter />} note={<LocaleDeliveries.CertifiedCounterNote />} />
        </>
      ) : (
        <Step title={<LocaleDeliveries.Stamp />} note={abroad ? <LocaleDeliveries.StampAbroadNote /> : <LocaleDeliveries.StampNote />} />
      )}
      <Step title={<LocaleDeliveries.MailIt />}>
        <Mailed place={place} delivery={delivery} attempt={attempt} />
      </Step>
    </Steps>
  )
}

/** The same, for something that somebody brings. */
function Bringing({ place, delivery, attempt }: Shown) {
  return (
    <Steps>
      <Printing place={place} delivery={delivery} />
      <Step title={<LocaleDeliveries.BringIt />} note={<LocaleDeliveries.BringItNote />}>
        {attempt.abroad === null ? null : (
          <Opens place={place} to={`/deliveries/${delivery.id}/envelope`}>
            <LocaleDeliveries.BringItAddress />
          </Opens>
        )}
      </Step>
      <Step title={<LocaleDeliveries.SayGiven />}>
        <Given place={place} delivery={delivery} attempt={attempt} />
        <form action={markCameBack.bind(null, place, delivery.id)}>
          <Button type="submit">
            <LocaleDeliveries.NobodyThere />
          </Button>
        </form>
      </Step>
    </Steps>
  )
}

/** On its way: what will say that it arrived, and where to write that down. */
function OnItsWay({ place, delivery, attempt }: Shown) {
  const { method, tracking, provider } = attempt
  if (method === 'Email') return <p>{provider === 'smtp' ? <LocaleDeliveries.OnItsWaySmtp /> : <LocaleDeliveries.OnItsWayEmail />}</p>
  return (
    <Stack>
      <p>{method === 'CertifiedMail' ? <LocaleDeliveries.OnItsWayCertified /> : <LocaleDeliveries.OnItsWayMail />}</p>
      {tracking ? (
        <p>
          <TextLink href={`https://tools.usps.com/go/TrackConfirmAction?tLabels=${tracking}`} target="_blank" rel="noreferrer">
            <LocaleDeliveries.Follow number={tracking} />
          </TextLink>
        </p>
      ) : null}
      {method === 'CertifiedMail' ? (
        <NotedForm save={markReceived.bind(null, place, delivery.id)} again={againAt(place, delivery)} latest={latestDay()} day={<LocaleDeliveries.ReceivedOn />} who={{ note: <LocaleDeliveries.ReceivedByNote /> }} button={<LocaleDeliveries.MarkDelivered />} />
      ) : null}
      <form action={markCameBack.bind(null, place, delivery.id)}>
        <Button type="submit">
          <LocaleDeliveries.ItCameBack />
        </Button>
      </form>
    </Stack>
  )
}

const WAYS: readonly { method: Method; words: ReactNode }[] = [
  { method: 'Email', words: <LocaleDeliveries.ByEmail /> },
  { method: 'Mail', words: <LocaleDeliveries.ByMail /> },
  { method: 'CertifiedMail', words: <LocaleDeliveries.ByCertified /> },
  { method: 'InPerson', words: <LocaleDeliveries.InPerson /> },
]

/** How else it can reach them, or that way again: a button for each, which needs no JavaScript. */
function AnotherWay({ place, delivery, early }: Pick<Shown, 'place' | 'delivery'> & { /** What keeps it from going at all is over this already. */ early: boolean }) {
  const failed = delivery.phase === 'Failed'
  return (
    <Section title={failed ? <LocaleDeliveries.AnotherWayFailed /> : <LocaleDeliveries.AnotherWay />}>
      {canGoAgain(delivery) ? (
        <form action={again.bind(null, place, delivery.id, isEarly(delivery))}>
          <Stack row>
            {WAYS.filter(({ method }) => failed || method !== delivery.method).map(({ method, words }) => (
              <Button key={method} type="submit" name="method" value={method}>
                {words}
              </Button>
            ))}
          </Stack>
        </form>
      ) : delivery.censored ? (
        <p>
          <LocaleDeliveries.AnotherWaySecret />
        </p>
      ) : couldGoAgain(delivery) ? (
        <p>
          <LocaleDeliveries.AnotherWayOver />
        </p>
      ) : null}
      {early ? null : (
        <form action={setAside.bind(null, place, delivery.id)}>
          <Stack tight>
            <Stack row>
              <Button type="submit">
                <LocaleDeliveries.NothingMore />
              </Button>
            </Stack>
            <Note>
              <LocaleDeliveries.NothingMoreNote />
            </Note>
          </Stack>
        </form>
      )}
    </Section>
  )
}

/** News, which goes as often as they like or not at all, and what goes with that: which it is of those is on their own page, and opening that is written down. */
async function UpToThem({ place, delivery }: Pick<Shown, 'place' | 'delivery'>) {
  const digest = delivery.digestId ? await findDelivery(delivery.tenant, delivery.digestId) : undefined
  return (
    <Section title={<LocaleDeliveries.UpToThem />}>
      <p>{digest ? <LocaleDeliveries.InTheirDigest /> : delivery.category === 'Required' ? <LocaleDeliveries.UpToThemRequired /> : <LocaleDeliveries.UpToThemNote />}</p>
      <Stack row>
        {digest ? (
          <Button render={<Link href={`/deliveries/${digest.delivery.id}`} />} nativeButton={false}>
            <LocaleDeliveries.OpenDigest />
          </Button>
        ) : null}
        {delivery.account ? (
          <Button render={<Link href={`/preferences/people/${encodeURIComponent(delivery.account)}`} />} nativeButton={false}>
            <LocaleDeliveries.HowTheyLike />
          </Button>
        ) : null}
        {canTakeBack(delivery) ? (
          <form action={setAside.bind(null, place, delivery.id)}>
            <Button type="submit">
              <LocaleDeliveries.TakeBack />
            </Button>
          </form>
        ) : null}
      </Stack>
    </Section>
  )
}

/** What was done, in words. */
const said = ({ act, method, by }: Event, app: string, methodWords: string): ReactNode => {
  switch (act) {
    case 'received':
      return <LocaleDeliveries.ActReceived app={app} />
    case 'sent':
      return by ? <LocaleDeliveries.ActSentBy /> : <LocaleDeliveries.ActSent />
    case 'delivered':
      return by ? <LocaleDeliveries.ActDeliveredBy /> : <LocaleDeliveries.ActDelivered />
    case 'failed':
      return <LocaleDeliveries.ActFailed />
    case 'returned':
      return <LocaleDeliveries.ActReturnedBy />
    case 'cancelled':
      return <LocaleDeliveries.ActCancelledBy />
    case 'read':
      return <LocaleDeliveries.ActReadBy />
    case 'printed':
      return <LocaleDeliveries.ActPrintedBy />
    case 'envelope':
      return <LocaleDeliveries.ActEnvelopeBy />
    case 'another_way':
      return !by ? <LocaleDeliveries.ActLetterInstead /> : method ? <LocaleDeliveries.ActAnotherWayBy method={methodWords} /> : null
    case 'tried_again':
      return <LocaleDeliveries.ActTriedAgainBy />
    case 'held':
      return <LocaleDeliveries.ActHeld />
    case 'gathered':
      return <LocaleDeliveries.ActGathered />
    case 'on_paper':
      return <LocaleDeliveries.ActOnPaper />
    case 'by_itself':
      return <LocaleDeliveries.ActByItself />
    case 'another_time':
      return <LocaleDeliveries.ActAnotherTime app={app} />
    case 'at_once':
      return <LocaleDeliveries.ActAtOnceBy />
    case 'taken_back':
      return by ? <LocaleDeliveries.ActTakenBackBy /> : <LocaleDeliveries.ActTakenBack app={app} />
  }
}

/** One thing an app had for somebody: what is to be done with it, what it says, and what was done. */
export default async function DeliveryPage({ params, searchParams }: Props) {
  const { delivery: id } = await params
  const { site, place, sub } = await overseerOf(params, `/deliveries/${encodeURIComponent(id)}`, searchParams)
  const found = await findDelivery(site.tenant, id)
  if (!found) notFound()
  const { delivery, attempts, events } = found
  const [attempt] = attempts
  // These are other people's letters: whoever opens one is written down.
  after(() => wasRead(site.tenant, id, sub))

  const isDigest = delivery.category === 'Digest'
  const [apps, names, from, answers, within, somebody, title, history, { said: did }] = await Promise.all([
    appNames(site),
    namesOf(site.tenant, events.flatMap(({ by }) => by ?? [])),
    returnToOf(site.tenant),
    answersTo(site.tenant, id),
    isDigest ? listedIn(site.tenant, id) : [],
    Locale.Somebody.text(),
    LocaleDeliveries.TheLetter.text(),
    LocaleDeliveries.History.text(),
    searchParams,
  ])
  const methodWords: Record<Method, string> = {
    Email: await Locale.MethodEmail.text(),
    Mail: await Locale.MethodMail.text(),
    CertifiedMail: await Locale.MethodCertified.text(),
    InPerson: await Locale.MethodInPerson.text(),
  }
  const app = apps.get(delivery.service) ?? delivery.service
  const notice = did && Object.hasOwn(SAID, did) ? SAID[did === 'now' && mayGoWithDigest(delivery) ? 'now-or-digest' : did] : undefined
  const { phase, reason } = delivery
  const waiting = phase === 'Waiting'
  const upToThem = isUpToThem(delivery)
  // Its address has to be looked up first.
  const looking = waiting && attempt.nextTryAt !== null
  const shown = { place, delivery, attempt }
  const opened = attempts.find(({ openedAt }) => openedAt)?.openedAt
  const { sendAt } = delivery
  // Whose time its app gave, for every time on the page.
  const timeZone = zoneOf(delivery)
  const early = waiting && attempt.method === 'Email' && sendAt && isEarly({ sendAt }) ? { ...delivery, sendAt } : undefined
  const mailDay = waiting && !looking && isPaper(attempt.method) && attempt.method !== 'InPerson' ? mailBy(delivery) : undefined
  const printed = events.some(({ act }) => act === 'printed')
  const isBack = reason === 'TakenBack'

  return (
    <Page
      trail={delivery.mailingId ? [{ label: <Locale.Mailings />, href: '/mailings' }, { label: <bdi>{delivery.subject}</bdi>, href: `/mailings/${delivery.mailingId}` }] : isDigest ? [{ label: <Locale.Digests />, href: '/digests' }] : [{ label: <Locale.Sent />, href: '/sent' }]}
      here={delivery.mailingId || isDigest ? <bdi>{delivery.recipientName ?? somebody}</bdi> : undefined}
      title={<bdi>{delivery.subject}</bdi>}
      status={<PhaseBadge of={delivery} />}
      facts={
        <>
          <RecordHeaderFact label={<LocaleDeliveries.FactTo />}>
            <bdi>{delivery.recipientName ?? somebody}</bdi>
          </RecordHeaderFact>
          <RecordHeaderFact label={<LocaleDeliveries.FactHow />}>{METHOD[delivery.method]}</RecordHeaderFact>
          <RecordHeaderFact label={<LocaleDeliveries.FactFrom />}>{delivery.fromName ? <LocaleDeliveries.FromIn name={delivery.fromName} app={app} /> : app}</RecordHeaderFact>
          <RecordHeaderFact label={<LocaleDeliveries.FactAsked />}>
            <time dateTime={delivery.createdAt.toISOString()}>
              <LocaleDeliveries.DateTime at={{ value: delivery.createdAt, timeZone }} />
            </time>
          </RecordHeaderFact>
          {sendAt && !early ? (
            <RecordHeaderFact label={<LocaleDeliveries.FactSetFor />}>
              <time dateTime={sendAt.toISOString()}>
                <LocaleDeliveries.DateTime at={{ value: sendAt, timeZone }} />
              </time>
            </RecordHeaderFact>
          ) : null}
          {mailDay ? (
            <RecordHeaderFact label={<LocaleDeliveries.FactMailBy />}>
              <time dateTime={mailDay}>
                <LocaleDeliveries.Weekday day={new Date(mailDay)} />
              </time>{' '}
              {isDueToday(mailDay, { timeZone }) ? (
                <Badge status="warning">
                  <Locale.MailToday />
                </Badge>
              ) : null}
            </RecordHeaderFact>
          ) : null}
          {opened ? (
            <RecordHeaderFact label={<LocaleDeliveries.FactOpened />}>
              <time dateTime={opened.toISOString()}>
                <LocaleDeliveries.DateTime at={{ value: opened, timeZone }} />
              </time>
            </RecordHeaderFact>
          ) : null}
          <TogetherFacts campaign={delivery.campaign} tags={delivery.tags} />
        </>
      }
    >
      {delivery.preview && !isPreview() ? (
        <Alert status="warning" statusLabel={<Locale.StatusWarning />} title={<Locale.FromPreview />}>
          <Locale.FromPreviewNote />
        </Alert>
      ) : null}
      {notice ? (
        <Alert status={notice.status} statusLabel={notice.status === 'success' ? <Locale.StatusSuccess /> : <Locale.StatusWarning />} title={notice.title}>
          {notice.note}
        </Alert>
      ) : null}
      {isBack ? <TakenBack method={attempt.method} printed={printed} /> : null}
      {reason && !isBack && !upToThem ? (
        <Alert status={phase === 'Failed' ? 'danger' : 'warning'} statusLabel={phase === 'Failed' ? <Locale.StatusError /> : <Locale.StatusWarning />} title={phase === 'Failed' ? <Locale.PhaseFailed /> : undefined}>
          {reasonIn(reason, delivery.method)} {reason === 'Bounced' && events.some(({ act }) => act === 'delivered') ? <LocaleDeliveries.CameBackLate /> : null}
        </Alert>
      ) : null}

      {early ? <Waits place={place} delivery={early} /> : null}
      {waiting && !early ? (
        <Section title={<LocaleDeliveries.WhatToDo />}>
          {looking || !isPaper(attempt.method) ? (
            <p>{isPaper(attempt.method) ? <LocaleDeliveries.LookingUp /> : <LocaleDeliveries.TryingAgain />}</p>
          ) : attempt.method === 'InPerson' ? (
            <Bringing {...shown} />
          ) : (
            <Mailing {...shown} from={from} />
          )}
        </Section>
      ) : null}
      {(phase === 'Failed' || (isBack && printed)) && mayHaveGone(delivery, attempt) ? <WentBefore {...shown} /> : null}
      {upToThem ? <UpToThem place={place} delivery={delivery} /> : null}
      {phase === 'Sent' && !upToThem ? (
        <Section title={<LocaleDeliveries.OnItsWay />}>
          <OnItsWay {...shown} />
        </Section>
      ) : null}
      {(phase === 'Failed' && !upToThem) || waiting ? <AnotherWay place={place} delivery={delivery} early={early !== undefined} /> : null}

      {answers.length > 0 ? (
        <Section title={<LocaleDeliveries.Answers />}>
          <MailRows items={answers} apps={apps} />
        </Section>
      ) : null}

      {within.length > 0 ? (
        <Section title={<LocaleDeliveries.WhatIsIn />} plain={answers.length > 0}>
          <DeliveryRows items={within} apps={apps} />
        </Section>
      ) : null}

      <Section title={<LocaleDeliveries.WhatItSays />} plain={answers.length > 0 || within.length > 0}>
        {delivery.censored ? (
          <Note>
            <LocaleDeliveries.BlackedOut />
          </Note>
        ) : null}
        <Letter title={title} html={delivery.html} policy={letterPolicy(site)} />
        {delivery.files.length > 0 && !(waiting && isPaper(attempt.method)) ? (
          <Stack tight>
            <h3>
              <LocaleDeliveries.FilesWithIt />
            </h3>
            <Files place={place} delivery={delivery} />
          </Stack>
        ) : null}
      </Section>

      <Section title={<LocaleDeliveries.History />}>
        <ActivityFeed aria-label={history}>
          {events.map((event) => {
            const { id: key, by, act, doneAt } = event
            const [latest] = attempts
            return (
              <ActivityItem
                key={key}
                actor={by ? <bdi>{names.get(by) ?? somebody}</bdi> : undefined}
                time={
                  <time dateTime={doneAt.toISOString()}>
                    <LocaleDeliveries.DateTime at={{ value: doneAt, timeZone }} />
                  </time>
                }
                detail={
                  act === 'delivered' && by && latest.receivedOn ? (
                    latest.receivedBy ? (
                      <LocaleDeliveries.Taken who={latest.receivedBy} on={new Date(latest.receivedOn)} />
                    ) : (
                      <LocaleDeliveries.TakenBySomebody on={new Date(latest.receivedOn)} />
                    )
                  ) : undefined
                }
              >
                {said(event, app, event.method ? methodWords[event.method] : '')}
              </ActivityItem>
            )
          })}
        </ActivityFeed>
      </Section>
    </Page>
  )
}
