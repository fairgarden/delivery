# FairGarden Delivery

<!-- fg:version -->

Version **0.1.0-alpha.5**

<!-- /fg:version -->

Sends what an organization's apps have for its members: by email, by mail,
Certified or not, or by hand. An app says whose account something is for, and is
never told where that person is; this service asks the id service. Each app
writes the HTML and the plain text itself, and they are sent as they are.

Whoever the organization's policies name, its secretary or a delivery committee,
prints letters, takes them to the post office, and sees what did not arrive.
What people write back comes in here too, and goes on to the app it is for.

What is still to go waits in Postgres, and a schedule works through it: something
has to call `/api/webhooks/due` every few minutes, which `vercel.json` has Vercel
do. An app can send the same to a whole mailing list, which stays its own, and say
when it is to go: letters are there to print meanwhile. News waits for the day
each person hears from the organization, and comes all together: they say how
often, and no app is told.

## Running it

```bash
pnpm dev            # http://localhost:3050, with apps/id on 3010
```

`.env.development` points at the id service, and says how to enrol this one
there. Without a database URL an embedded Postgres starts in `.data/delivery`,
with an S3 of its own beside it for files. Email goes no further than a mailbox
at `/dev/mailbox`, where a button sends everybody's digest without waiting for
the day. To have some come in:

```bash
FG_DELIVERY_INBOUND=smtp pnpm dev
pnpm mail listen    # takes mail for any address, on port 2525
```

## Documentation

```bash
pnpm --filter @fairgarden/delivery-docs dev   # http://localhost:3041
```

## Testing

```bash
pnpm test                               # unit tests (vitest)
pnpm exec playwright install chromium   # once
pnpm test:e2e                           # browser tests (Playwright)
```

Nothing outside this repository is needed, not even the id service or anything
that sends email: the tests have a stand-in for each.

## Words

Everything the pages say is in `.ftl` files, in the `_locales/` folder beside
the pages that say it, through
[`@fairgarden/localization`](https://github.com/fairgarden/localization). It is
in English only for now. What is sent is the app's own, in whatever language it
wrote it.

```bash
pnpm locales         # writes each _locales/index.ts and .ftl.d.ts, as next dev does
pnpm locales:check   # fails on a missing message, or one kept too far from where it is used
```

<!-- fg:releasing -->

## Releasing

This module releases on its own. `0.1.0-alpha.5` is what main is working towards,
not what is published — the version here is always the next one. Its release
notes are the top section of `CHANGELOG.md`, where every pull request adds a
line linking itself.

1. **Publish it.** Run the *Publish* workflow from the Actions tab, picking the
   dist tag. It refuses if that version is already on npm. Once it is out, open
   pull requests are held — their changelog check fails — so nothing is noted
   under a version that has already shipped.
2. **Start the next version.** `pnpm next-version` opens a pull request moving
   main to `0.1.0-alpha.6` and starting its section of the
   changelog, or `pnpm next-version --id rc` to change identifier. Merging it
   lifts the hold. A prerelease gets no maintenance branch; there is no
   released line behind it yet.

A held pull request goes on once it is brought up to date with main and its
line is moved into the new version's section.

Every push to main publishes `@fairgarden/delivery@canary`. A canary is not a release and
carries no promise; it is there so main can be tried without a checkout.

<!-- /fg:releasing -->
