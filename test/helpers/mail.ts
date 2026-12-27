import { randomUUID } from 'node:crypto'

/** A message as it goes over the wire. */
export const mail = ({
  from = 'Rosa Ortiz <rosa@example.org>',
  to = 'team@11th.garden',
  subject = 'Re: Your dues',
  text = 'I paid in cash on Sunday.',
  headers = {},
  type = 'text/plain; charset=utf-8',
}: { from?: string; to?: string; subject?: string; text?: string; headers?: Record<string, string>; type?: string } = {}): Uint8Array =>
  new TextEncoder().encode(
    [...Object.entries({ ...headers, From: from, To: to, Subject: subject, 'Message-ID': `<${randomUUID()}@example.org>`, 'MIME-Version': '1.0', 'Content-Type': type }).map(([name, value]) => `${name}: ${value}`), '', text].join('\r\n')
  )

/** With a file that came with it. */
export const withFile = (more: Parameters<typeof mail>[0] = {}) =>
  mail({
    ...more,
    type: 'multipart/mixed; boundary=part',
    text: ['--part', 'Content-Type: text/plain', '', 'Here it is.', '--part', 'Content-Type: application/pdf; name="receipt.pdf"', 'Content-Disposition: attachment; filename="receipt.pdf"', 'Content-Transfer-Encoding: base64', '', Buffer.from('%PDF-1.7 a receipt').toString('base64'), '--part--', ''].join('\r\n'),
  })

/** What a mail server writes back when it has given up on something. */
export const bounce = (to: string) =>
  mail({
    from: 'Mail Delivery System <MAILER-DAEMON@example.org>',
    to,
    subject: 'Undelivered Mail Returned to Sender',
    type: 'multipart/report; report-type=delivery-status; boundary=part',
    text: ['--part', 'Content-Type: text/plain', '', 'It could not be delivered.', '--part', 'Content-Type: message/delivery-status', '', 'Reporting-MTA: dns; mail.example.org', '', 'Final-Recipient: rfc822; rosa@example.org', 'Action: failed', 'Status: 5.1.1', '', '--part--', ''].join('\r\n'),
  })
