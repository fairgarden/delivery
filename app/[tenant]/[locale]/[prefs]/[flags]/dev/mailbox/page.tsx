import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Button } from '@fairgarden/design/actions/button'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { mockMailbox, providerAt } from '@fairgarden/delivery/lib/email'
import { countHeld } from '@fairgarden/delivery/lib/preferences'
import { mayShowMailbox } from '@fairgarden/delivery/lib/preview'
import { letterPolicy } from '@fairgarden/delivery/lib/shown'
import { siteOf } from '@fairgarden/delivery/lib/site-request'
import { Empty } from '@fairgarden/delivery/lib/ui/Empty'
import { Letter, PlainLetter } from '@fairgarden/delivery/lib/ui/Letter'
import { Note, Page, Section, Stack } from '@fairgarden/delivery/lib/ui/Page'
import type { PageProps } from '@fairgarden/delivery/lib/viewer'
import { sendWhatWaits } from './actions'

export async function generateMetadata(): Promise<Metadata> {
  return { title: await Locale.Mailbox.text() }
}

/**
 * Email that went no further than here, whole, for whoever works on this: the
 * link that signs somebody in is in one, and they are not signed in yet, so
 * nobody has to be. There is no such page wherever email is sent, and nothing on
 * it where a preview is open to everybody.
 */
export default async function MailboxPage({ params }: PageProps) {
  const { tenant, locale } = await params
  const site = await siteOf(tenant)
  if (providerAt(site) !== 'mock') notFound()
  if (!(await mayShowMailbox())) {
    return (
      <Page title={<Locale.Mailbox />} lede={<Locale.MailboxOpen />}>
        <p>
          <Locale.MailboxOpenHow />
        </p>
      </Page>
    )
  }
  const [messages, held] = await Promise.all([mockMailbox(site), countHeld(site.tenant)])
  const mailbox = await Locale.Mailbox.text()
  return (
    <Page title={<Locale.Mailbox />} lede={<Locale.MailboxLede />}>
      {held > 0 ? (
        <form action={sendWhatWaits.bind(null, { tenant, locale })}>
          <Stack tight>
            <p>
              <Locale.MailboxHeld count={held} />
            </p>
            <Stack row>
              <Button type="submit">
                <Locale.MailboxSend />
              </Button>
            </Stack>
          </Stack>
        </form>
      ) : null}
      {messages.length === 0 ? <Empty title={<Locale.MailboxEmpty />} /> : null}
      {messages.map(({ id, from, to, subject, html, text }) => (
        <Section key={id} title={<bdi>{subject}</bdi>}>
          <Note>
            <Locale.MailboxTo from={from} to={to} />
          </Note>
          <Letter title={mailbox} html={html} policy={letterPolicy(site)} />
          {text ? (
            <details>
              <summary>
                <Locale.MailboxText />
              </summary>
              <PlainLetter>{text}</PlainLetter>
            </details>
          ) : null}
        </Section>
      ))}
    </Page>
  )
}
