## At the top

fact-to = To
# Variables:
#   $count (Number) - How many people it is for.
people =
    { $count ->
        [one] { $count } person
       *[other] { $count } people
    }
fact-from = From
# Variables:
#   $name (String) - Who is writing, as whoever gets it sees: Membership Committee, say.
#   $app (String) - The app it is from.
from-in = { $name }, in { $app }
fact-asked = Asked for
# Variables:
#   $at (Date) - When the app sent it here.
date-time = { DATETIME($at, year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "numeric", timeZoneName: "short") }

# When what waits for a time goes, or went.
fact-set-for = Set for

## What was just done

said-now = The emails are on their way.
# In place of that, where each of them waits for a digest, by how whoever it is for likes to hear from the organization.
said-in-digests = It goes with each person's digest now.
# Under either: how many of them still wait for that.
# Variables:
#   $count (Number) - How many.
#   $until (Date) - The day of the last of those digests.
wait-for-digests =
    { $count ->
        [one] { $count } email waits for that person's digest, until { DATETIME($until, weekday: "long", month: "long", day: "numeric") }.
       *[other] { $count } emails wait for each person's digest, the last until { DATETIME($until, weekday: "long", month: "long", day: "numeric") }.
    }
# Somebody pressed Send It Now, and its time had come before that.
said-had-gone = Its time had come already.
said-had-gone-note = How far along it is, is below.
# The same, where that is still to come, and nobody waits for an email.
said-no-emails = No email waits for its time any more.
said-stopped = Nobody else is sent it.
said-stopped-note = It had gone to the others already.
said-again = It is on its way again
said-cancelled = They are set aside
said-moved-on = There was nothing left to do that with.
said-moved-on-note = This is how it stands now.

## While it waits for its time

# How many of those it is for get it on paper: their letters are there from the start.
# Variables:
#   $toPrint (Number) - How many letters nobody has mailed yet.
#   $mailed (Number) - How many somebody has.
letters-so-far =
    { $mailed ->
        [0]
            { $toPrint ->
                [0] No letters to print.
                [one] { $toPrint } letter to print.
               *[other] { $toPrint } letters to print.
            }
       *[other]
            { $toPrint ->
                [0] No letters to print, { $mailed } mailed.
                [one] { $toPrint } letter to print, { $mailed } mailed.
               *[other] { $toPrint } letters to print, { $mailed } mailed.
            }
    }
# After that, in the same line.
# Variables:
#   $count (Number) - How many emails.
emails-wait =
    { $count ->
        [one] { $count } email waits until then.
       *[other] { $count } emails wait until then.
    }
early-note = Send It Now sends the emails at once, and leaves the letters to be mailed. Stop takes back the emails, and the letters that nobody has mailed. Neither can be undone.
# The same, where nobody has a letter that is not mailed.
early-note-emails = Send It Now sends the emails at once. Stop takes them back. Neither can be undone.
# The same, where nobody has an email.
early-note-letters = Stop takes back the letters that nobody has mailed. It can't be undone.
# The same, where some of the emails would wait for a digest, by how whoever it is for likes to hear from the organization.
# Variables:
#   $now (Number) - How many emails would go at once.
#   $until (Date) - The day of the last of those digests.
early-note-digests =
    { $now ->
        [0] Send It Now sends nothing at once: the emails wait for each person's digest, the last until { DATETIME($until, weekday: "long", month: "long", day: "numeric") }.
        [one] Send It Now sends { $now } email at once. The rest wait for each person's digest, the last until { DATETIME($until, weekday: "long", month: "long", day: "numeric") }.
       *[other] Send It Now sends { $now } emails at once. The rest wait for each person's digest, the last until { DATETIME($until, weekday: "long", month: "long", day: "numeric") }.
    } Stop takes back the emails, and the letters that nobody has mailed. Neither can be undone.
# The same, of one email alone: whether that would wait for a digest is not said, as it is known then whose.
# Variables:
#   $letters (Number) - How many letters nobody has mailed yet.
early-note-or-digest =
    Send It Now sends the email at once, or with their digest if that is how they like to have it. { $letters ->
        [0] Stop takes it back.
       *[other] Stop takes it back, and the letters that nobody has mailed.
    } Neither can be undone.
# What is asked before either.
# Variables:
#   $count (Number) - How many emails.
send-now-about =
    { $count ->
        [one] { $count } email goes out at once, and can't be taken back.
       *[other] { $count } emails go out at once, and can't be taken back.
    }
# After that, where there are any.
send-now-letters = The letters are still to be mailed.
# Variables:
#   $count (Number) - How many emails.
send-now-yes =
    { $count ->
        [one] Send { $count } Email
       *[other] Send { $count } Emails
    }
# In place of that, where each of them waits for a digest.
send-now-digests = Send It With Their Digest
stop-about = Whoever it has not gone to does not get it, by email or by mail. For them to have it after all, its app has to ask for it again.
letters-to-print = Letters to print
who-by-email = Who gets it by email
who-by-email-note = Would somebody rather have a letter? Open theirs, and mail it to them instead. It is here to print at once.
find = Find somebody by name
find-button = Find
# Variables:
#   $what (String) - What was typed.
nobody-found = Nobody called “{ $what }” waits for it by email.

## What was taken back

taken-back = It was taken back.
taken-back-note = It goes to nobody.
# Where it had gone to some of them.
rest-taken-back = The rest was taken back.
rest-taken-back-note = Whoever it had gone to by then keeps it.
# Variables:
#   $count (Number) - How many letters somebody printed that were not mailed.
printed-in-vain =
    { $count ->
        [one] One of its letters is printed. Don't mail it.
       *[other] { $count } of its letters are printed. Don't mail them.
    }

## How far along it is

waiting-note = It goes to the rest by itself, a few at a time.
up-to-them-note = This is news, so it waits for the day each of them hears from you: once a week, or once a month. Whoever would rather not have it is not told apart here.
# The same, of what every member has to know: nobody can do without it.
up-to-them-required = It waits for the day each of them hears from you: once a week, or once a month.
stop = Send No More
stop-note = Whoever it has gone to already keeps it.

## Whom it did not reach

not-reached = Whom it did not reach
not-reached-secret = There was a code or a link in it that lets somebody in, so it goes to them the way it was meant to, or not at all. They can ask for another.
# The app’s signatures have run out.
not-reached-over = It cannot be sent again from here: there is nothing left to look up their addresses with. If they still need it, the app has to send it again.
by-email = Try Again by Email
by-mail = Mail It to Them
by-mail-note = Mailed, each is a letter to print, in the list of what there is to do.
nothing-more = Nothing More to Do
# Variables:
#   $count (Number) - How many of them there are in all.
#   $shown (Number) - How many are on the page.
first-of-them = These are the first { NUMBER($shown) } of { NUMBER($count) }.

## What it says

what-it-says = What it says
# For someone who hears the page: the letter itself, on the page about it.
the-letter = The letter
in-brackets = What is in square brackets is different for each person.
files-with-it = What goes with it
# Variables:
#   $size (Number) - In kilobytes.
kilobytes = { NUMBER($size, maximumFractionDigits: 0) } KB
