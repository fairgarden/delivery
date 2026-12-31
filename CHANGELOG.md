# Changelog

## 0.1.0-alpha.5

## 0.1.0-alpha.4

- A mailing says more of how far it is, for an app that counts days from when everybody had been sent it: `status.lastSentAt`, when the last email went, and `status.letters` for everything but news, with `lastMailedOn`. Letters were said only of what has a `sendAt` ([#9](https://github.com/fairgarden/delivery/pull/9))
- **A letter goes by itself where an email doesn't reach somebody**, for what every member is to have (`category: Required`). It is on *To do* as soon as the email comes back, the mail server says that there is no such inbox, their inbox has not taken it for a day, nothing could be sent for three, or they have no email address. Before, somebody had to press *Mail* for each. Where the email itself was turned away, which is so for everybody, it is on *To do* as before. No letter goes by itself for what has a secret in it, for news, or for what is for one person at once ([#9](https://github.com/fairgarden/delivery/pull/9))

## 0.1.0-alpha.3

- Fixed: whoever signed out at the id service, or in another app, stayed signed in here for up to 12 hours, with *To do* open to the next person at that computer. They are signed out here at once: in that browser, or in all of them where they signed out everywhere. Nothing that is pressed on a page that was open is taken ([#7](https://github.com/fairgarden/delivery/pull/7))
- Fixed: somebody who came to a position, or left one, could do here what they could before, until they signed in again. They are sent to do that with the next page they open, and come straight back with what they are now. A name that was changed is shown at once ([#7](https://github.com/fairgarden/delivery/pull/7))
- Fixed: an email could wait for the next call of the schedule where it came while another one was slow to go, or was due in a moment, just as the last one was done ([#7](https://github.com/fairgarden/delivery/pull/7))
- Fixed: a digest that was due could wait for the next call of the schedule where another email for the same person was being looked at, where a server's clock was ahead of the database's, or where an app in it may no longer write to people ([#7](https://github.com/fairgarden/delivery/pull/7))
- For running it: the migration `0008_signed_out`. Rolled back past it, whoever signs out elsewhere stays signed in here for up to 12 hours, as before. Takes policy 0.1.0-alpha.8 ([#7](https://github.com/fairgarden/delivery/pull/7))

## 0.1.0-alpha.2

- An app can say when something is to go, in `sendAt`, up to 40 days ahead. Its emails wait for that, and whoever is to have it on paper has a letter to print and mail right away. The mailing says when it goes, and how many letters there are to print, and how many are mailed ([#5](https://github.com/fairgarden/delivery/pull/5))
- While it waits, its app can give it another time (`PATCH`), or take back what has not gone (`DELETE`), and whoever looks after deliveries can send it at once, stop it, or have somebody's as a letter instead ([#5](https://github.com/fairgarden/delivery/pull/5))
- *To do* says by which day to mail each letter, with the soonest first, and prints all of them at once, 200 at a time, each on pages of its own. Where some are still being addressed, it says how many, and prints the rest. Letters that were printed and then taken back are listed until they are put away ([#5](https://github.com/fairgarden/delivery/pull/5))
- There is no sign-in page here any more. Whoever is not signed in and opens a page goes to the id service at once, and comes back to that page. Only where that did not work is there a page here, which says what happened and has a button to try again. Several tabs can sign in at the same time. Signing out ends at the id service ([#5](https://github.com/fairgarden/delivery/pull/5))
- What somebody types, picks, or presses before a page's scripts are there, as on a slow phone, stays. Over a return address that was kept, a new street went back to the old one, and was saved with the new city. A choice of how often to hear from the organization went back to the one before ([#5](https://github.com/fairgarden/delivery/pull/5))
- What did not get through, or was sent once somebody was signed out, says so on the form, and all that was filled in is there: a return address, how somebody hears from the organization, and on which day a letter was mailed, by which number, and who took it. Signing in again is in a new tab ([#5](https://github.com/fairgarden/delivery/pull/5))
- Where a return address will not do, each box that is still empty says so, and all that was typed is there, also without JavaScript. Nothing can be changed in it, or in how somebody hears from the organization, while it is being saved ([#5](https://github.com/fairgarden/delivery/pull/5))
- A Certified Mail number of too few digits, or a day that a letter cannot have been mailed or received on, says so by its box, and all that was typed stays, also without JavaScript. A day to come cannot be picked ([#5](https://github.com/fairgarden/delivery/pull/5))
- An app is not told in `status.method` that something waits as a letter, where it is `Required` or one of a mailing: how somebody likes to hear from the organization is theirs to say. It is there once that has gone ([#5](https://github.com/fairgarden/delivery/pull/5))
- Fixed: what every member has to know could wait in a digest on paper for ever, once its app's signature had run out. It goes in one only where the signature is good until that arrives, and goes by itself before it runs out. Whatever else has nothing left to look somebody up with fails with `NotAllowed`, is under *Did not arrive*, and its app is told ([#5](https://github.com/fairgarden/delivery/pull/5))
- Fixed: stopping a mailing could make the daily letting go of signatures fail ([#5](https://github.com/fairgarden/delivery/pull/5))
- Fixed: with the embedded database, two requests at once could get each other's answers ([#5](https://github.com/fairgarden/delivery/pull/5))
- For running it: the migration `0007_scheduled`. Rolled back past it, what waits for its time still goes then, and whoever asks for paper until then has a letter only on that day. Takes design 0.1.0-alpha.14 and localization 0.1.0-alpha.3 ([#5](https://github.com/fairgarden/delivery/pull/5))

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
