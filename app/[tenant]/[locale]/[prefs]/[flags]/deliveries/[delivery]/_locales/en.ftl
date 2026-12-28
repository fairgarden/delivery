## At the top

fact-to = To
fact-how = How
fact-from = From
# Variables:
#   $name (String) - Who is writing, as whoever gets it sees: Membership Committee, say.
#   $app (String) - The app it is from.
from-in = { $name }, in { $app }
fact-asked = Asked for
# When the picture in an email was first loaded, which is about when it was opened.
fact-opened = Opened
# Variables:
#   $at (Date) - When the app sent it here.
date-time = { DATETIME($at, year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "numeric", timeZoneName: "short") }

## What was just done

said-mailed = It is marked as mailed
said-delivered = It is marked as delivered
said-came-back = It is marked as not delivered
said-again = It is on its way again
said-cancelled = It is set aside
said-moved-on = Somebody was here before you
said-moved-on-note = What you pressed no longer applies. This is how it stands now.
said-bad-date = That date will not do
said-bad-date-note = Give the day it happened: today, or a day before.
# Why there is no envelope to print.
said-not-now = Their address cannot be looked up right now
said-not-now-note = No address is kept here, and the service that has it does not answer. Try again in a few minutes.
said-no-address = There is no address to put on it
said-no-address-note = They have taken it out of their account since this came. Ask them for it, or send it another way.
said-not-allowed = Their address cannot be looked up for this any more
said-not-allowed-note = What the app signed to say that it writes to them has run out, or your documents do not let it. If they still need this, the app has to send it again.
# A digest on paper, of what several apps wrote, whose envelope was opened before one of them was refused.
said-opened-before = One of the apps in it can no longer write to them
said-opened-before-note = If you have mailed it already, mark it as mailed. If you have not, send it another way: it is then put together again, without what that app wrote.
said-bad-number = That number will not do
said-bad-number-note = It is the long one on the green and white receipt: 20 to 22 digits.

## What to do now

what-to-do = What to do
trying-again = It has not gone out yet. It goes by itself, as soon as it can.
print-letter = Print the letter
print-letter-note = It opens on a page of its own. Print it from there, on plain paper.
open-letter = Open the Letter
letter-gone = What it said can no longer be opened, so it cannot be printed. The app that sent it has to send it again.
print-files = Print what goes with it
files-with-it = What goes with it
# Variables:
#   $size (Number) - In kilobytes.
kilobytes = { NUMBER($size, maximumFractionDigits: 0) } KB
answers = Answers
envelope = Put it in an envelope
envelope-note = Open it for their address, which is looked up as you do and kept nowhere here. Print it on a business envelope (No. 10) at its actual size, or write it by hand.
open-envelope = Open the Envelope
# Over the address that goes on it.
address-from = From
address-from-missing = Nobody has said yet where a letter comes back to.
address-from-set = Say Where
stamp = Put a stamp on it
stamp-note = One Forever stamp carries an ounce: about four sheets in a business envelope. Ask at the post office about anything heavier.
stamp-abroad-note = It leaves the country, so it needs a Global Forever stamp.
certified-forms = Fill in the two forms
certified-forms-note = Get them at the post office. Stick the green and white receipt (PS Form 3800) at the top of the envelope, beside the return address. Fill in the green card (PS Form 3811), and stick it on the back: it comes back to you signed.
certified-counter = Take it to the counter
certified-counter-note = Pay there, and have them stamp the receipt with the date. Keep the receipt: it shows when you mailed it.
certified-abroad = Certified Mail only goes to the United States
certified-abroad-note = Their address is somewhere else. Send it another way, below.
mail-it = Mail it, and say so here
mailed-on = Mailed on
certified-number = Certified Mail number
certified-number-note = The long number on the green and white receipt.
mark-mailed = Mark as Mailed
# Of a letter that is of no more use, and that nobody has said went.
mailed-before = Was it mailed already?
given-before = Do they have it already?
went-before-note = If so, write down the day, and it no longer counts as not sent.
bring-it = Take it to them
bring-it-note = Give it to them, and to nobody else.
# On a button, which opens an envelope with it on.
bring-it-address = Open Their Address
say-given = Say that they have it
given-on = Given on
received-on = Received on
received-by = Received by
received-by-note = Who took it, or who signed the green card.
mark-delivered = Mark as Delivered
nobody-there = Nobody Was There
on-its-way = On its way
on-its-way-email = Their mail server has not said yet that it arrived.
on-its-way-smtp = It was handed to the mail server. Nothing says whether it arrived, unless it comes back to the address it was from.
on-its-way-mail = Nothing says that an ordinary letter arrived. If it comes back, say so here.
on-its-way-certified = The post office knows it by its number. When the green card comes back, write down who signed it.
# Variables:
#   $number (String) - The Certified Mail number.
follow = Follow { $number } at the Post Office
it-came-back = It Came Back

## News, which goes as often as each person likes

up-to-them = When they get it
up-to-them-note = This is news, so it goes by how often they like to hear from you: once a week or once a month with everything else, or not at all. Whichever it is, the app that sent it is not told.
in-their-digest = It went to them with everything else, in their digest.
open-digest = Open the Digest
how-they-like = How They Like to Hear From You
take-back = Take It Back

## Sending it another way

another-way = Send it another way
another-way-failed = Try again, or another way
# The app’s signature has run out, or was let go once they had it.
another-way-over = It cannot be sent again from here: there is nothing left to look up their address with. If they still need it, the app has to send it again.
another-way-secret = There was a code or a link in it that lets somebody in, so it goes to them the way it was meant to, or not at all. They can ask for another.
by-email = Send It by Email
by-mail = Mail It
by-certified = Send It by Certified Mail
in-person = Hand It Over
nothing-more = Nothing More to Do
nothing-more-note = It stays in the list of everything sent, and leaves the list of what there is to do.

## What it says

what-it-says = What it says
# In a digest: each of the things that are in it.
what-is-in = What is in it
# For someone who hears the page: the letter itself, on the page about it.
the-letter = The letter
blacked-out = There was a code or a link in it that lets somebody in. It is blacked out here, for everybody.

## What happened

# After why it did not arrive, for an email that one mail server took and another sent back.
came-back-late = It was marked as arrived before that.

history = What happened
# Each is after somebody's name, or is a sentence of its own where nobody did it.
# Variables:
#   $app (String) - The app it is from.
act-received = { $app } asked for it to be sent.
act-sent = It was sent.
act-sent-by = mailed it.
act-delivered = It arrived.
act-delivered-by = said that they have it.
act-failed = It did not arrive.
act-returned-by = said that it did not reach them.
act-cancelled-by = set it aside.
act-read-by = read it here.
act-printed-by = opened the letter to print.
act-envelope-by = opened the envelope to print.
# Variables:
#   $method (String) - How it goes now: Mail, say.
act-another-way-by = had it sent another way: { $method }.
act-tried-again-by = had it tried again.
act-held = It goes by how often they like to hear from you.
act-gathered = It was put together from what was waiting for them.
act-on-paper = It goes on paper, as they asked.
act-by-itself = It goes by email now, on its own: what it was put together with has not gone, and this has a day to be read by.
# Variables:
#   $on (Date) - The day.
#   $who (String) - Who took it.
taken = Received by { $who } on { DATETIME($on, dateStyle: "medium") }.
taken-by-somebody = Received on { DATETIME($on, dateStyle: "medium") }.
