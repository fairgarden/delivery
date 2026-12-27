# How somebody likes to hear from the organization. They fill it in themselves,
# or somebody asks them and fills it in for them: so each is a question that can
# be read out, and none says what the answer makes of anybody.

## The questions, on a page, on paper, and read out

how-often = How often would you like to hear from us?
as-it-comes = Each time there is news
as-it-comes-note = One email for each, on the day it is written.
weekly = Once a week
weekly-note = Everything together, on Monday. This is how it starts out for everybody.
monthly = Once a month
monthly-note = Everything together, on the first Monday.
never = Only what every member gets
never-note = No news. What you have to know as a member still comes.

how = How would you like to get it?
by-email = By email
by-email-note = To the address on your account.
on-paper = On paper
on-paper-note = A letter in the mail, once a month.

by-group = Choose for each group
by-group-note = Each of these has sent you news. None of them is told what you choose.
# One of the groups: the organization itself, where nobody in it is named.
# Variables:
#   $name (String) - What the organization is called.
from-itself = { $name } itself
by-topic = Choose for each topic
by-topic-note = What your news has been about so far. A new topic is added here once something about it comes.
# Under the topics, whoever fills it in: some news has two, and a group as well.
more-than-one = If more than one of your answers fits some news, the soonest counts, unless one is “Not at all.”
like-the-rest = Like the rest
not-at-all = Not at all

## Under them

always = Some mail always comes: a code to sign in, an answer to you, and what every member has to know.
left-out = News that is over before the day it would come is left out.
save = Save
saved = It is saved

## The same on paper, for one person or for anybody

sheet-title = How would you like to hear from us?
sheet-lede = Check one box for each question, and give this back to whoever gave it to you.
sheet-print = Print
sheet-print-note = Print this page, one for each person.
sheet-name = Your name
sheet-groups = Would you like to hear more often, or less, from any of these?
sheet-topics = Would you like to hear more often, or less, about any of these?
sheet-groups-blank = Is there a group you would like to hear from more often, or less? Or a topic you would like to hear about? Write which, and how often.
sheet-private = No group is told what you choose. You can change it at any time: ask, or go to the page below.
# How it is now, beside a question on somebody's own sheet.
# Variables:
#   $answer (String) - Their answer now: Once a week.
sheet-now = Now: { $answer }

## The member's own page

# Once it is saved, where there is news waiting.
saved-note = What is waiting for you goes by it too.
# Variables:
#   $on (Date) - The day.
next = What is waiting for you comes on { DATETIME($on, weekday: "long", month: "long", day: "numeric") }.
nobody-told = Whoever looks after the mail can see what you choose. The groups that write to you cannot.
# Variables:
#   $name (String) - Who did.
#   $on (Date) - The day.
written-by = { $name } wrote this down for you on { DATETIME($on, dateStyle: "long") }.
opened-by = { $name } looked at this on { DATETIME($on, dateStyle: "long") }.

# At the foot of the only page a member has here who does not look after what is sent.
not-yours = Do you look after the mail?
not-yours-who = Your organization's policies say who does: most often its secretary, or a delivery committee. If you were given that part just now, press Check Again.

## The page that a link in an email opens, which stops it

stop-all = Get no more news?
stop-all-note = What you have to know as a member still comes, and so do answers to you.
# Variables:
#   $name (String) - The group: Garden Committee.
stop-group = Get no more news from { $name }?
stop-group-note = They are not told. What you have to know as a member still comes, whoever writes it.
stop = Get No More
change-instead = Change How Often
# Under that, for news that says what it is about.
stop-topics = Or no more about one topic?
stop-topics-note = You still get their other news, and none about that topic, whoever writes it.
# Variables:
#   $topic (String) - What it is about: Seed swaps.
stop-topic = No More About { $topic }
stopped = You get no more of it
stopped-note = Something may be on its way already. You can change this at any time.
