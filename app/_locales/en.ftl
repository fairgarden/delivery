# What this service writes to people itself: their digest, which is everything
# that could wait, all together.

## At the top of it

# Variables:
#   $name (String) - What the organization is called.
digest-title = News from { $name }
# Under it.
# Variables:
#   $on (Date) - The day it goes.
digest-day = { DATETIME($on, dateStyle: "long") }
# The subject of the email, with the day it goes.
# Variables:
#   $name (String) - What the organization is called.
#   $on (Date) - The day.
digest-subject = News from { $name }, { DATETIME($on, dateStyle: "long") }

## What is in it

# Over what everybody who belongs is sent, whatever they chose.
digest-required = For every member
digest-news = News
# Under each: who wrote it.
# Variables:
#   $from (String) - Who wrote it: Garden Committee, say.
#   $on (Date) - The day they did.
digest-from = { $from } · { DATETIME($on, dateStyle: "medium") }
# The same, with the day by which to read it.
# Variables:
#   $from (String) - Who wrote it.
#   $by (Date) - The day.
digest-read-by = { $from } · Read by { DATETIME($by, dateStyle: "medium") }

## At its foot

digest-weekly = It comes once a week, on Monday, when there is news.
digest-monthly = It comes once a month, on the first Monday, when there is news.
digest-other = It comes as often as you chose, when there is news.
# After one of those, in an email.
digest-answers = Somebody at { $name } reads what you answer.
# On paper. The address is on its own line above.
# Variables:
#   $name (String) - What the organization is called.
#   $url (String) - The page where they choose, without https://
digest-paper = To hear more or less often, or by email, tell somebody at { $name }, or go to { $url }.
# What the links under it are called, for somebody who hears them.
digest-links = How you hear from us
digest-change = Change How Often
digest-stop = Get No More News

## At the foot of news that goes by itself, under what its app wrote

news-why = You get this each time there is news, as you chose.
news-stop = Get No More of These
