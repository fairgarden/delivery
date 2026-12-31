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
saving = Saving…
# Over why nothing came of a form, by its button.
not-taken = That didn't go through.
signed-out = You're signed out. Sign in again in a new tab, then come back here and try again. What you filled in is still here.
sign-in-new-tab = Sign In in a New Tab
# For somebody who signed in where another member had this open.
someone-else = This page was opened by somebody else, so nothing was changed.
load-again = Load the Page Again
outdated = This page has been updated since you opened it. Copy what you filled in, then load the page again.
not-sent = Check your connection, and try again. What you filled in is still here.
failed = Something went wrong on our side. Try again in a little while. What you filled in is still here.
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

# The page somebody sees who could not be signed in. Under it is one of the lines
# below that say why, and a button to try again.
not-signed-in = You're not signed in
try-again = Try Again
# The same button for somebody who was signed out.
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

# Over the same lines for somebody who is signed in all the same.
error-title = That didn't work.
error-access-denied = You cancelled signing in.
error-expired = Signing in took too long.
# Somebody signed them out everywhere while they were on their way here.
error-ended-meanwhile = You were signed out while you were signing in.
error-not-kept = Your browser didn't keep the sign-in. Allow cookies for this site, or open it in another browser.
error-sign-in-failed = Signing in did not work.
# They sent a form once their session was over.
error-signed-out = Nothing was changed, since you were signed out by then.
# They signed out, and their account is signed in to other services as well.
error-signed-out-here = You are signed out here. You may still be signed in to your account, which can't be reached right now.
error-unreachable = Your account can't be reached right now. Try again in a few minutes.
error-unknown = Something went wrong.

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
# The app that sent it, or somebody here, had it not go after all.
phase-taken-back = Taken back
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
count-taken-back = { NUMBER($count) } taken back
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
reason-refused = The mail server turned the email itself away. It may do so for everybody.
reason-bounced = Their mail server sent it back: there may be no such inbox any more.
reason-complained = They have it, and marked it as junk.
reason-returned = It came back.
reason-not-found = Nobody was there to take it.
reason-expired = It was of no more use by the time it could have been sent.
reason-unreadable = What it said could not be opened any more.
reason-not-allowed = Your documents do not let this app write to people this way, or what it signed to say that it does is no longer good.
reason-taken-back = It was taken back before it went.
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
# Of an email that waits for a time its app gave, or of all of them that went to many people.
# Variables:
#   $at (Date) - That time, as it is where the organization is.
goes-out = Goes out { DATETIME($at, weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "numeric", timeZoneName: "short") }
# A button, for what waits for such a time. It asks first, and the next three are what it asks.
send-now = Send It Now
send-now-ask = Send it now?
sending = Sending…
keep-waiting = Let It Wait
# What it asks of one email that every member is to have, which some would rather have with their digest. Which it is, is theirs to say, so it is not said here.
send-now-or-digest = It goes at once, or with their digest if that is how they like to have it. Once it has gone, it can't be taken back.
# And what is said once that is done.
said-now-or-digest = It doesn't wait for its time any more.
said-now-or-digest-note = It goes at once, or with their digest if that is how they like to have it.
# A button, for something that waits for its time not to go at all. It asks first too.
stop = Stop
stop-ask = Stop it?
stop-yes = Stop It
stopping = Stopping…
keep-it = Keep It
# Beside a letter: the last day to mail it. That is the day the emails go, or some days before it is to be read, whichever is first.
# Variables:
#   $day (Date) - That day.
mail-by = Mail it by { DATETIME($day, weekday: "long", month: "long", day: "numeric") }
# The same where that is today, or was before today.
mail-today = Mail it today
# A button, that opens every letter there is to print, one after another.
print-all = Print All of Them
# In place of that, where it is not known yet where some of the letters go: those can't be printed.
# Variables:
#   $count (Number) - How many it prints now.
print-ready = Print the { NUMBER($count) } That Are Ready
# Under the button, or in its place where there is nothing to print at all so far.
# Variables:
#   $count (Number) - How many letters are for people whose address is still being looked up.
still-addressed =
    { $count ->
        [one] { NUMBER($count) } letter is still being addressed, and comes up here once it is. Load this page again in a minute.
       *[other] { NUMBER($count) } letters are still being addressed, and come up here once they are. Load this page again in a minute.
    }
# In place of that, where there are more than go in one print.
# Variables:
#   $count (Number) - How many go in one.
print-first = Print the First { NUMBER($count) }
# Variables:
#   $count (Number) - How many go in one.
#   $left (Number) - How many there are besides.
print-first-note =
    It takes { NUMBER($count) } at a time, the ones to mail first.
    { $left ->
        [one] { NUMBER($left) } more is left, and comes up here once these are marked as mailed or delivered.
       *[other] { NUMBER($left) } more are left, and come up here as these are marked as mailed or delivered.
    }
print-all-note = Each begins on a new page. Print on one side of the paper: on both, one person's letter would begin on the back of another's.
print-all-files = Some have files that go with them, which are not in this. Open each letter to print those.
# Letters that somebody printed, and that were taken back before anybody mailed them.
do-not-mail = Don't mail these
do-not-mail-lede = They were printed, and then taken back. Throw them away.
# Variables:
#   $count (Number) - How many letters.
#   $app (String) - The app they are from.
letters-from =
    { $count ->
        [one] { $count } letter, from { $app }
       *[other] { $count } letters, from { $app }
    }
put-away = Mark as Put Away
said-put-away = They are marked as put away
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
