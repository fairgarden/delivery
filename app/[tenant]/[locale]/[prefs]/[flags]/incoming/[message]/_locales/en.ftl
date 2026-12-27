fact-from = From
fact-to = To
fact-came = Came in
# Variables:
#   $at (Date) - When it came in.
date-time = { DATETIME($at, year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "numeric", timeZoneName: "short") }

passed = It is on its way to that app
not-passed = It could not be passed on

infected = It had a virus in it
infected-note = Nothing of it can be opened here.
forged = It may be from somebody else
forged-note = The mail server that took it in found that it did not come from where it says. Do not trust what it asks for.
junk-note = The mail server that took it in found it to be junk.

# Variables:
#   $app (String) - The app that has it.
app-has-it = { $app } has it.
app-gets-it = { $app } gets it as soon as it can be reached.
app-takes-none = It was for { $app }, which has no use for it. It is yours to answer.
app-not-reached = It was for { $app }, which could not be reached for days. It is yours to answer.
answers = It answers this
answer = Answer by Email
# The subject of that answer.
# Variables:
#   $subject (String) - What it answers.
re = Re: { $subject }

what-it-says = What it says
# For someone who hears the page: the message itself, on the page about it.
the-message = The message
says-nothing = There are no words in it that can be shown here.
came-with-it = What came with it
came-with-it-note = Open only what you expected from whoever sent it.
# A file nobody gave a name.
# Variables:
#   $number (Number) - Its place among the others.
file-number = File { $number }
# Variables:
#   $size (Number) - In kilobytes.
kilobytes = { NUMBER($size, maximumFractionDigits: 0) } KB
save-original = Save the Whole Message

pass-on = Pass it on
pass-on-note = It goes to that app, which sees who wrote it and not their address.
# Variables:
#   $app (String) - The app it goes to.
pass-to = Give It to { $app }
