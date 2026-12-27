import type { Metadata } from 'next'
// Before any component: it says which of their cascade layers comes first.
import '@fairgarden/design/utils/global.css'
import '@fairgarden/design/utils/fonts'
import { Ground } from '@fairgarden/design/foundations/ground'
import { ClientProvider } from '@fairgarden/design/utils/ClientProvider'
import { DocumentHead } from '@fairgarden/design/utils/document'
import { countDigests } from '@fairgarden/delivery/lib/deliveries'
import { providerAt } from '@fairgarden/delivery/lib/email'
import { GROUND, SCALES } from '@fairgarden/delivery/lib/ground'
import { href, idHref, type Place } from '@fairgarden/delivery/lib/href'
import { takesMail } from '@fairgarden/delivery/lib/incoming'
import { indicators } from '@fairgarden/delivery/lib/indicators'
import { countMailings } from '@fairgarden/delivery/lib/mailings'
import { brandOf } from '@fairgarden/delivery/lib/site-brand'
import { isAnyTogether } from '@fairgarden/delivery/lib/together'
import { Frame } from '@fairgarden/delivery/lib/ui/Frame'
import ink from '@fairgarden/delivery/lib/ui/ink.module.css'
import { viewerOf } from '@fairgarden/delivery/lib/viewer'

import { Locale, LocaleProvider } from './_locales'

export async function generateMetadata({ params }: { params: Promise<{ tenant: string; locale: string }> }): Promise<Metadata> {
  const { tenant, locale } = await params
  const { site } = await viewerOf(tenant)
  const brand = await brandOf(site, { tenant, locale })
  const delivery = await Locale.Delivery.text()
  const title = brand ? `${brand.name} ${delivery}` : delivery
  return {
    // Each page under it says which it is.
    title: { default: title, template: `%s | ${title}` },
    description: await Locale.DeliveryDescription.text(),
    // What is here is some person's letter: for nobody to find.
    robots: { index: false, follow: false },
  }
}

/**
 * The design system's viewport: as wide as the device, at `initial-scale=1`,
 * so a page that runs wider than the screen in large text scrolls sideways
 * rather than zooming out and undoing the reader's text size.
 */
export { viewport } from '@fairgarden/design/utils/document'

// Every locale, theme and flag combination, for the one tenant a deployment
// serves when it serves one. The pages read the session cookie, so each
// renders on request all the same; this names the variants there are.
export const generateStaticParams = indicators.generateStaticParams

// Who is signed in decides the frame and everything in it, so every request
// renders afresh: serving many tenants, no variant is built ahead for Next to
// learn that from.
export const dynamic = 'force-dynamic'

/**
 * The root layout sits below all four segments, as id's does, so the theme
 * can go on <html>, where the design system reads it: `data-theme` forces a
 * mode, and leaving it off follows the OS.
 */
export default indicators.layout(async ({ children, params, locale, prefs }) => {
  const place: Place = { tenant: String(params.tenant), locale }
  const { site, session, overseer, outsider } = await viewerOf(place.tenant)
  // Somebody it is not for has their account in the bar all the same: it says which they came with, and signs them out of it.
  const who = session ?? outsider
  return (
    // The ground is on <html> too, for what is outside the body: the gutter
    // the scrollbar has to itself, and past the end of the page.
    <LocaleProvider.Html className={ink.ink} locale={locale} data-theme={prefs.theme} data-ground={GROUND} data-scroll-behavior="smooth">
      <head>
        {/* Text is as large as the device is set to make it, Apple's included. */}
        <DocumentHead />
      </head>
      <Ground preset={GROUND} {...SCALES} render={<body />}>
        <ClientProvider locale={locale}>
          <Frame
            brand={await brandOf(site, place)}
            overseer={overseer}
            mailings={overseer && (await countMailings(site.tenant)) > 0}
            digests={overseer && (await countDigests(site.tenant)) > 0}
            campaigns={overseer && (await isAnyTogether(site.tenant))}
            takesMail={overseer && (await takesMail(site.tenant))}
            mailbox={overseer && providerAt(site) === 'mock'}
            account={
              who
                ? {
                    name: who.name,
                    email: who.email ?? null,
                    services: idHref(site.issuer, '', locale),
                    account: idHref(site.issuer, '/account', locale),
                    signOut: href('/auth/logout', place),
                  }
                : null
            }
          >
            {children}
          </Frame>
        </ClientProvider>
      </Ground>
    </LocaleProvider.Html>
  )
})
