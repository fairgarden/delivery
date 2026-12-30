settings-lede = What goes on every envelope, how news reaches people, and what sends the email.

return-address = Return address
return-address-note = It goes in the corner of every envelope, and is where a letter comes back to.
name = Who it is from
street = Street
street-note = A suite or an apartment goes on a line of its own.
street-missing = Enter the street.
city = City
city-missing = Enter the city.
state = State
state-missing = Enter the state.
zip = ZIP Code
zip-missing = Enter the ZIP Code.
country = Country
country-note = Leave it empty for the United States. Elsewhere, leave out a state or a code that there is none of.
save = Save
saved = The return address is saved
not-saved = It was not saved
not-saved-note = An address in the United States has a street, a city, a state, and a ZIP Code.

digests-note = News waits, and goes to each person all together: every Monday, or on the first Monday of the month. Each of them chooses which.
paper = Offer it on paper
paper-note = For whoever does not read email. Each gets one letter a month, for you to print and mail.
# Variables:
#   $count (Number) - How many people.
on-paper =
    { $count ->
        [one] { $count } person gets theirs on paper.
       *[other] { $count } people get theirs on paper.
    }
# The same, once it is not offered any more.
# Variables:
#   $count (Number) - How many people.
on-paper-stopped =
    { $count ->
        [one] { $count } person asked for theirs on paper, and gets it by email while this is off.
       *[other] { $count } people asked for theirs on paper, and get it by email while this is off.
    }
save-digests = Save Digests
saved-digests = It is saved

email = Email
# Variables:
#   $provider (String) - What sends it: Resend, say.
email-through = It goes out through { $provider }.
email-through-server = a mail server of your own
email-through-mailbox = the mailbox on this computer, and no further
email-through-nothing = Nothing is set up to send it, so no email goes out.
email-no-address = Nothing says which address it is from, so no email goes out.
# What the addresses of the organization look like: one of these three.
form-name = It is all from one address. The name before it says who is writing.
form-app = Each app has an address of its own.
form-domain = Each app has a domain of its own, and as many addresses there as it needs.
answers-here = Answers come here. They go on to the app they are for, and show under Incoming mail.
answers-elsewhere = Answers go to those addresses, and do not show here. Somebody has to read each of them.
email-note = Whoever set this site up changes any of this.

apps = What sends things
apps-note = Each app writes what it sends, and decides how it looks. None of them is told where anybody lives.
# Variables:
#   $app (String) - What the app is called.
#   $address (String) - The address its email is from.
app-address = { $app }: { $address }
