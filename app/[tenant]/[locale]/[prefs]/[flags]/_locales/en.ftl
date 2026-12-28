# Everything Delivery says on more than one of its pages. A page's own words are
# in the _locales folder beside it.

delivery = Delivery
delivery-description = What the organization sends its members: by email, by mail, and in person.

## Said in more than one place

optional = (optional)
status-error = Error
status-information = Information
status-warning = Warning
status-success = Done
loading = Loading…
# Where nobody has said what somebody is called.
somebody = Somebody
# The id service, among the apps that send things: it writes about people's accounts.
accounts = Accounts

## The bar over every page, and the sidebar

skip-to-content = Skip to main content
# The button that opens the sidebar on a narrow screen, and the one that closes it.
menu = Menu
close = Close
# The button in the bar that says who is signed in, and signs them out.
account-menu = Account
# What the logo links to, for someone who hears the page.
# Variables:
#   $name (String) - What the site calls itself, and this service.
site-home = { $name } home
# The bar at the foot of the window that says something was done, for someone who hears the page.
notifications = Notifications
# In the account menu: the list of services, which the id service keeps.
your-services = Your services
your-account = Your account
language = Language
theme = Theme
theme-system = System
theme-light = Light
theme-dark = Dark
sign-out = Sign Out
to-do = To do
sent = Everything sent
# Letters that went to many people at once: to a mailing list, say.
mailings = Mailings
incoming = Incoming mail
# Emails and letters with everything in them that could wait, one for each person.
digests = Digests
# What belongs together, as the apps that sent it say.
campaigns = Campaigns and tags
people = People
# The page where somebody says how often they would like to hear from the organization.
your-choices = How you hear from us
settings = Settings
# The email that went nowhere, on a computer this is being worked on.
mailbox = Mailbox
# What the row of links to the pages over this one is called, to somebody who cannot see it.
trail = Where this page is
# The button that shows the levels left out of that row, where there are too many for one line.
trail-more = More levels

## Signing in

welcome = What your organization sends its members
welcome-lede = Sign in to choose how often you hear from it. If you look after its mail, that is here too.
sign-in = Sign In

# The page for somebody who signed in, and is not a member as far as this site
# was told.
members-only = This is for members
members-only-lede = Only a member who looks after the organization's mail can see what is here.
# Variables:
#   $who (String) - The address they signed in with, or their name.
members-only-who = You are signed in as { $who }, and this site was not told that you are a member.
# The same, where they shared neither.
members-only-somebody = You are signed in, and this site was not told that you are a member.
members-only-already = If you have just joined, or are a member already, press Check Again.
# After the same line, for somebody who followed a link to a page here.
members-only-wanted = It takes you on to the page you came for.
# For somebody who pressed Check Again and is still not known as a member.
members-only-still = That was checked just now, and this site was still not told. Ask whoever looks after the members.
# A button, to the page where somebody joins.
become-a-member = Become a Member
# A button, that signs them in again.
check-again = Check Again
# Where the site has no list of members at all.
members-only-none = Nothing here says who the members are yet, so nobody can come in. Whoever looks after this site sets that up.

error-title = That didn't work.
error-access-denied = You cancelled signing in.
error-expired = Signing in took too long. Try again.
error-sign-in-failed = Signing in did not work. Try again.
error-unknown = Something went wrong. Try again.

nothing-here = There is nothing at this address
nothing-here-note = What was here may have been let go: what was sent is not kept forever.

## How something reaches somebody

method-email = Email
method-mail = Mail
method-certified = Certified Mail
method-in-person = In person

## How far along it is

phase-waiting = To do
# An email that has not gone out yet, and does by itself.
phase-trying = Not sent yet
phase-sent = Sent
phase-delivered = Delivered
phase-failed = Not delivered
# Over something sent from a preview of the site that uses the same database.
from-preview = This is from a preview
from-preview-note = A preview is for trying things out. Its email goes into a mailbox of its own, and to nobody else.
phase-cancelled = Set aside
# It goes as often as whoever it is for likes to hear from the organization, or not
# at all: which of those is not said.
phase-up-to-them = As they like

## How many it has reached, of what went to many

how-far = How far along it is
# Each is how many people it is so of.
# Variables:
#   $count (Number) - How many people.
count-waiting = { NUMBER($count) } not sent yet
count-sent = { NUMBER($count) } sent, with no word yet that it arrived
count-delivered = { NUMBER($count) } delivered
count-failed = { NUMBER($count) } not delivered
count-cancelled = { NUMBER($count) } set aside
# News: it goes as often as each of them likes, or not at all.
count-up-to-them =
    { $count ->
        [one] { $count } gets it as often as they like to hear from you
       *[other] { $count } get it as often as they like to hear from you
    }
count-opened = { NUMBER($count) } opened it
opened-note = That is a rough number. Some mail programs never say that an email was opened, and some say so before anybody has.

## Why it did not arrive

reason-no-address-email = They have no email address that they have shown is theirs.
reason-no-address = Nobody has written down where they get their mail.
reason-no-account = Whoever this is for has no account any more.
reason-not-reached = It could not be sent in time.
reason-refused = The mail server would not take it for that address.
reason-bounced = Their mail server sent it back: there may be no such inbox any more.
reason-complained = They have it, and marked it as junk.
reason-returned = It came back.
reason-not-found = Nobody was there to take it.
reason-expired = It was of no more use by the time it could have been sent.
reason-unreadable = What it said could not be opened any more.
reason-not-allowed = Your documents do not let this app write to people this way, or what it signed to say that it does is no longer good.
# News that somebody gets as often as they like, or not at all: which is not said.
reason-up-to-them = They get it as often as they like to hear from us.

## A list of what there is

to-do-lede = Letters to print and take, whatever did not arrive, and mail to read.
# Email cannot be sent, because nobody has said what through.
no-email = Email is not being sent
no-email-note = Nothing here says what to send it through. Whoever set this site up connects Resend, Amazon SES, or a mail server.
# Somebody opened the envelope for a digest on paper, and one of the apps in it may not write to that person any more.
put-back = That digest is being put together again
put-back-note = One of the apps in it can no longer write to them, so what it wrote is left out. The rest, if there is any, is here again in a few minutes. Throw away what you printed of the old one.
# Email is set up, and does not go out for now. Each has its own reason under it,
# and then how many wait.
held-up = Email is not going out right now
held-up-quota = The email service this site uses has sent as many as its plan allows for now. The rest goes by itself, as soon as it can.
held-up-account = The email service this site uses turned the site away. The key it was given may be wrong, or the account closed or unpaid. Whoever set this site up has to look at it.
held-up-domain = The email service this site uses does not send from this address yet. Whoever set this site up has to show it that the domain is yours.
held-up-away = The email service this site uses has not answered for a while. It is asked again and again.
held-up-contacts = The service that knows people's addresses has not answered for a while. It is asked again and again.
# Variables:
#   $count (Number) - How many emails wait.
held-up-waiting =
    { $count ->
        [one] { $count } email waits. Nothing is lost.
       *[other] { $count } emails wait. Nothing is lost.
    }
# What did not reach whoever it was for.
did-not-arrive = Did not arrive
# Email that came in, that nobody has opened and that no app has.
new-mail = New mail
to-mail = To mail
to-hand-over = To hand over
nothing-to-do = Nothing waits for you
nothing-to-do-note = A letter to print, or an email that did not arrive, shows here as soon as there is one.
sent-lede = The latest first.
nothing-sent = Nothing has been sent yet
nothing-sent-note = It shows here as soon as one of your apps has something for a member.
# Under one of them: whom it is for and which app sent it.
# Variables:
#   $name (String) - Whom it is for.
#   $app (String) - The app it is from.
for-from = For { $name }, from { $app }
digests-lede = News that could wait, all together for each person, the latest first.
no-digests = No digest has gone out yet
no-digests-note = One goes to each person who has news waiting, on Monday.
mailings-lede = What went to many people at once, the latest first.
no-mailings = Nothing has gone to many people yet
no-mailings-note = It shows here as soon as one of your apps has the same thing for many of your members.
# Under one of them: how many people it is for and which app sent it.
# Variables:
#   $count (Number) - How many people it is for.
#   $app (String) - The app it is from.
to-people-from =
    { $count ->
        [one] For { $count } person, from { $app }
       *[other] For { $count } people, from { $app }
    }
# Beside it, where there are any.
# Variables:
#   $count (Number) - How many people it has not gone to yet.
badge-waiting = { NUMBER($count) } not sent yet
# Variables:
#   $count (Number) - How many people it did not reach.
badge-not-delivered = { NUMBER($count) } not delivered
# Variables:
#   $on (Date) - When the app sent it here.
on-day = { DATETIME($on, dateStyle: "medium") }
campaigns-lede = What your apps send, by what it is a part of and what kind of thing it is.
# At the top of the page about something: what it is a part of, and what kind of thing it is, as its app says.
campaign = Campaign
tags = Tags
# What the row of page numbers under the list is called, to somebody who cannot see it.
more-pages = More pages
page-previous = Previous
page-next = Next
page-number = Page { $number }
page-of = Page { $number } of { $count }

## Mail that came in

# Variables:
#   $name (String) - Who wrote it: their name, or their address.
from-name = From { $name }
no-subject = (no subject)
badge-new = New
badge-junk = Junk
badge-infected = Virus
# Written by a program: that somebody is away, say.
badge-automatic = Automatic
# Variables:
#   $app (String) - The app that has it.
with-app = { $app } has it

## The mailbox, on a computer this is being worked on, or a preview

mailbox-lede = Email that went no further than here. This is a preview, or a computer that this is being worked on.
# In place of that, on a preview that anybody can open.
mailbox-open = Anybody can open this preview, so its email is not shown: with a code from it, they could sign in as somebody else.
mailbox-open-how = Turn on Deployment Protection for the project on Vercel. It can take five minutes to show here.
mailbox-empty = No email yet
# Variables:
#   $from (String) - The name and address it is from.
#   $to (String) - The address it was for.
mailbox-to = From { $from } to { $to }
mailbox-text = As plain text
# News that waits for the day each person hears from the organization.
# Variables:
#   $count (Number) - How many things, each for one person.
mailbox-held =
    { $count ->
        [one] { $count } thing waits for somebody's digest.
       *[other] { $count } things wait for people's digests.
    }
mailbox-send = Send the Digests Now
