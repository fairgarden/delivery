# What belongs together: a campaign, as "Membership drive 2027", or a tag, as "Dues".

none = Nothing is in a campaign yet
none-note = An app can say what campaign something is a part of, and give it tags. What it sends then shows here, together.
by-campaign = Campaigns
by-tag = Tags
# Under one of them: how much is in it, where something for many people is one for each.
# Variables:
#   $count (Number) - How many.
total =
    { $count ->
        [one] { $count } email or letter
       *[other] { $count } emails and letters
    }

## One of them

is-campaign = Campaign
is-tag = Tag
to-many = To many people
to-one = To one person
