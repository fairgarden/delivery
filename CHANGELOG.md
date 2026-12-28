# Changelog

## 0.1.0-alpha.2

## 0.1.0-alpha.1

- **Breaking:** an app signs that it writes to each person, in `recipient.proof`, and in each of a mailing's `recipients`. The id service tells where somebody is for that signature and this service's own together, and for neither alone ([#2](https://github.com/fairgarden/delivery/pull/2))
- No address is kept: each is looked up as an email goes, or as an envelope is opened. The app's signature is let go once they have it ([#2](https://github.com/fairgarden/delivery/pull/2))
- An app that the organization's documents do not let write to people is told so, with the reason `NotAllowed` ([#2](https://github.com/fairgarden/delivery/pull/2))
- A code that cannot go within a minute, as nothing is set up to send it or the provider turns the account away, is answered `Failed`, with `NotReached`, so that whoever waits for it is told. It waited without a word before ([#2](https://github.com/fairgarden/delivery/pull/2))
- For running it: production needs something to send email with. A site whose id service sent its codes over SMTP moves `FG_ID_SMTP_URL` to `FG_DELIVERY_SMTP_URL` ([#2](https://github.com/fairgarden/delivery/pull/2))
- `FG_DELIVERY_PREVIEW_EMAIL=true` has a preview send real email, so that people can sign in on one that is open to everybody. It leaves the site's incoming mail alone, and what holds up its email holds up none of the site's ([#2](https://github.com/fairgarden/delivery/pull/2))
- An app that may no longer write to somebody costs them only what it wrote, and not the rest of their digest ([#2](https://github.com/fairgarden/delivery/pull/2))
- A request from an app whose clock is up to 5 seconds off is taken ([#2](https://github.com/fairgarden/delivery/pull/2))
- Words on pages and in digests are the same color as the id service's. The line over the bar is the deeper red of this service's logo ([#2](https://github.com/fairgarden/delivery/pull/2))

## 0.1.0-alpha.0

- Apps have something sent to a member by their account: by email, by mail, by Certified Mail, or by hand. The app writes the HTML and the plain text, and is never told where the person is
- Email through Resend, Amazon SES, or any mail server, from one address, an address for each app, or a domain for each app. An address that says not to answer is refused
- One letter goes to a whole mailing list, with what is each person's own in it and a button to unsubscribe. The list stays with the app
- Whatever is taken is kept in Postgres until it has gone, and a schedule works through it every few minutes. A provider that is down, over its limit, or turns the account away holds email up, and loses none
- News waits, and goes to each person all together, as often as they like: once a week, once a month, each time, or not at all, and by the group or the topic too. An app gives it a digest version, in a sentence or in HTML of its own, and is not told what anybody chose of its news
- What every member has to know always goes, and is in a digest only where that is in time. Where the digest is held up, it goes by itself
- Each member says how they hear from the organization on a page, on a printed sheet, or aloud to whoever looks after the mail. A digest can be a letter, once a month
- Everything in one campaign, or with one tag, is on one page, whichever app sent it
- An app can ask to know that an email was opened. Links are left as the app wrote them
- Codes and links that let somebody in are blacked out of everything that is kept
- Letters are gone through step by step: print it, put it in an envelope with the address on it, stamp it, mail it, and for Certified Mail, the number and the green card
- What people write back comes in through SES and S3, Resend, or a mail server, is sorted, and is given to the app it is for by a signed webhook, or to whoever looks after deliveries
- What did not arrive can go another way, and what comes back late is shown to whoever looks after deliveries
- A preview sends nobody anything: its email stays in a mailbox that only the people of the project can open
- Whoever the organization's documents name looks after it
