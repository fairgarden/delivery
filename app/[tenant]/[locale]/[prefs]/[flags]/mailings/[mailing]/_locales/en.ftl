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

## What was just done

said-stopped = Nobody else is sent it
said-stopped-note = It had gone to the others already.
said-again = It is on its way again
said-cancelled = They are set aside
said-moved-on = There was nothing left to do that with
said-moved-on-note = This is how it stands now.

## How far along it is

waiting-note = It goes to the rest by itself, a few at a time.
up-to-them-note = This is news, so it waits for the day each of them hears from you: once a week, or once a month. Whoever would rather not have it is not told apart here.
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
