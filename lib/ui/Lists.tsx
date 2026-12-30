import { Badge } from '@fairgarden/design/feedback/badge'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import type { Listed } from '@fairgarden/delivery/lib/deliveries'
import type { ListedIncoming } from '@fairgarden/delivery/lib/incoming'
import type { ListedMailing } from '@fairgarden/delivery/lib/mailings'
import { isEarly } from '@fairgarden/delivery/lib/send-at'
import { Row, Rows } from './Rows'
import { GoesOut, whenDue } from './Timed'
import { METHOD, PhaseBadge, reasonIn } from './Ways'

/** What each app is called, by the name it is known to the id service by. */
export type AppNames = ReadonlyMap<string, string>

const Day = ({ on }: { on: Date }) => (
  <time dateTime={on.toISOString()}>
    <Locale.OnDay on={on} />
  </time>
)

/** Things that were sent, or are to be. */
export async function DeliveryRows({ items, apps }: { items: readonly Listed[]; apps: AppNames }) {
  const somebody = await Locale.Somebody.text()
  return (
    <Rows>
      {items.map(({ id, subject, recipientName, service, method, createdAt, ...rest }) => (
        <Row
          key={id}
          href={`/deliveries/${id}`}
          title={<bdi>{subject}</bdi>}
          meta={
            <>
              <PhaseBadge of={{ ...rest, method }} /> {METHOD[method]} {whenDue({ ...rest, method }) ?? <>· <Day on={createdAt} /></>}
            </>
          }
        >
          <Locale.ForFrom name={recipientName ?? somebody} app={apps.get(service) ?? service} />
        </Row>
      ))}
    </Rows>
  )
}

/** Digests: each is one person's, and is called the same as the next. */
export const DigestRows = ({ items }: { items: readonly Listed[] }) => (
  <Rows>
    {items.map(({ id, subject, recipientName, method, ...rest }) => (
      <Row key={id} href={`/deliveries/${id}`} title={recipientName ? <bdi>{recipientName}</bdi> : <Locale.Somebody />} meta={<><PhaseBadge of={{ ...rest, method }} /> {METHOD[method]}</>}>
        <bdi>{subject}</bdi>
      </Row>
    ))}
  </Rows>
)

/** What went to many people at once. */
export const MailingRows = ({ items, apps }: { items: readonly ListedMailing[]; apps: AppNames }) => (
  <Rows>
    {items.map(({ id, subject, service, createdAt, sendAt, timeZone, total, waiting, failed }) => (
      <Row
        key={id}
        href={`/mailings/${id}`}
        title={<bdi>{subject}</bdi>}
        meta={
          <>
            {failed > 0 ? (
              <>
                <Badge status="danger">
                  <Locale.BadgeNotDelivered count={failed} />
                </Badge>{' '}
              </>
            ) : null}
            {waiting > 0 ? (
              <>
                <Badge>
                  <Locale.BadgeWaiting count={waiting} />
                </Badge>{' '}
              </>
            ) : null}
            {sendAt && isEarly({ sendAt }) && waiting > 0 ? <GoesOut sendAt={sendAt} timeZone={timeZone} /> : <Day on={createdAt} />}
          </>
        }
      >
        <Locale.ToPeopleFrom count={total} app={apps.get(service) ?? service} />
      </Row>
    ))}
  </Rows>
)

/** Some of the people one mailing is for, and why it did not reach them, or by when theirs is to be mailed: it says the same to all. */
export const PeopleRows = ({ items }: { items: readonly Listed[] }) => (
  <Rows>
    {items.map(({ id, recipientName, reason, method, ...rest }) => {
      // When their email goes is over all of them.
      const due = method === 'Email' ? null : whenDue({ ...rest, method })
      return (
        <Row key={id} href={`/deliveries/${id}`} title={recipientName ? <bdi>{recipientName}</bdi> : <Locale.Somebody />} meta={<>{METHOD[method]} {due}</>}>
          {reason ? reasonIn(reason, method) : null}
        </Row>
      )
    })}
  </Rows>
)

/** Mail that came in. */
export async function MailRows({ items, apps }: { items: readonly ListedIncoming[]; apps: AppNames }) {
  const somebody = await Locale.Somebody.text()
  return (
    <Rows>
      {items.map(({ id, subject, fromName, fromAddress, receivedAt, openedAt, junk, infected, automatic, handoff, service }) => (
        <Row
          key={id}
          href={`/incoming/${id}`}
          title={subject ? <bdi>{subject}</bdi> : <Locale.NoSubject />}
          meta={
            <>
              {infected ? (
                <Badge status="danger">
                  <Locale.BadgeInfected />
                </Badge>
              ) : junk ? (
                <Badge status="warning">
                  <Locale.BadgeJunk />
                </Badge>
              ) : automatic ? (
                <Badge>
                  <Locale.BadgeAutomatic />
                </Badge>
              ) : !openedAt && handoff !== 'Taken' ? (
                <Badge status="info">
                  <Locale.BadgeNew />
                </Badge>
              ) : null}{' '}
              {handoff === 'Taken' && service ? (
                <>
                  <Locale.WithApp app={apps.get(service) ?? service} /> ·{' '}
                </>
              ) : null}
              <Day on={receivedAt} />
            </>
          }
        >
          <Locale.FromName name={fromName ?? fromAddress ?? somebody} />
        </Row>
      ))}
    </Rows>
  )
}
