'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useTransition, type ReactNode } from 'react'
import { useRouter, useSelectedLayoutSegments } from 'next/navigation'
import { ToastProvider } from '@fairgarden/design/feedback/toast'
import { NavigationBar } from '@fairgarden/design/navigation/navigation-bar'
import { SidebarNav, type SidebarNavItem } from '@fairgarden/design/navigation/sidebar-nav'
import { AppLayout, AppLayoutDrawer } from '@fairgarden/design/page/app-layout'
import { useText } from '@fairgarden/localization/locale'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import type { Brand } from '@fairgarden/delivery/lib/brand'
import { SCALES } from '@fairgarden/delivery/lib/ground'
import { Link, useHref } from '@fairgarden/delivery/lib/link'
import { useThemeOnPage } from '@fairgarden/delivery/lib/theme'
import { AccountMenu, type AccountLinks } from './AccountMenu'
import { BrandMark } from './BrandMark'
import { MovingContext } from './moving'
import { hasSkeleton, PageSkeleton } from './PageSkeleton'

const useNavigation = ({ mailings, digests, campaigns, takesMail, mailbox }: { mailings: boolean; digests: boolean; campaigns: boolean; takesMail: boolean; mailbox: boolean }): SidebarNavItem[] => {
  const [many, news, together, incoming, mocked] = [useText(Locale.Mailings), useText(Locale.Digests), useText(Locale.Campaigns), useText(Locale.Incoming), useText(Locale.Mailbox)]
  return [
    {
      title: useText(Locale.Delivery),
      items: [
        { title: useText(Locale.ToDo), href: '/' },
        { title: useText(Locale.Sent), href: '/sent' },
        ...(mailings ? [{ title: many, href: '/mailings' }] : []),
        ...(digests ? [{ title: news, href: '/digests' }] : []),
        ...(campaigns ? [{ title: together, href: '/campaigns' }] : []),
        ...(takesMail ? [{ title: incoming, href: '/incoming' }] : []),
        { title: useText(Locale.People), href: '/preferences/people' },
        { title: useText(Locale.Settings), href: '/settings' },
        { title: useText(Locale.YourChoices), href: '/preferences' },
        ...(mailbox ? [{ title: mocked, href: '/dev/mailbox' }] : []),
      ],
    },
  ]
}

/** The page of the sidebar's that one is, or is under. */
const listedFor = (page: string): string => (page.startsWith('/deliveries/') ? '/sent' : page === '/preferences/sheet' ? '/preferences/people' : (/^\/(?:mailings|campaigns|incoming|preferences\/people)(?=\/)/.exec(page)?.[0] ?? page))

const pathOf = (href: string): string => href.split(/[?#]/)[0]

/**
 * The bar over every page, the one at its foot that says something was done,
 * and the sidebar beside it for whoever looks after deliveries. Anybody else
 * has one thing to do here, and gets it in a column in the middle.
 *
 * Each page is made for whoever asks, so there is a wait for the server
 * between them. It is spent on the page that was asked for, and not on the last
 * one. Not in a `loading.tsx`: with one, a page has answered before it can send
 * somebody to sign in.
 */
export function Frame({
  brand,
  account,
  overseer,
  mailings = false,
  digests = false,
  campaigns = false,
  takesMail = false,
  mailbox = false,
  children,
}: {
  brand: Brand | undefined
  /** Null when nobody is signed in. */
  account: AccountLinks | null
  /** Whether whoever is signed in looks after deliveries, whom the pages are for. */
  overseer: boolean
  /** Whether anything went to many people at once. */
  mailings?: boolean
  /** Whether any digest was written. */
  digests?: boolean
  /** Whether any app has said what belongs together. */
  campaigns?: boolean
  /** Whether any mail comes in. */
  takesMail?: boolean
  /** Whether email goes no further than the mailbox here. */
  mailbox?: boolean
  children: ReactNode
}) {
  // From the route, not the address: a rewrite makes those two, and only the
  // browser knows the second.
  const page = `/${(useSelectedLayoutSegments() ?? []).join('/')}`
  const navigation = useNavigation({ mailings, digests, campaigns, takesMail, mailbox })
  const router = useRouter()
  const toHref = useHref()
  const [moving, startMoving] = useTransition()
  const [next, setNext] = useState(page)
  const standsIn = moving && overseer && next !== page
  const shown = standsIn ? next : page
  // Read by every link on the page, and so the same from one drawing to the next.
  const at = useRef({ page, going: undefined as string | undefined })
  // Next leaves the window where it is when the new page is short enough to be seen from there: what stood in for it was at the top.
  useLayoutEffect(() => {
    if (at.current.going !== undefined) window.scrollTo({ top: 0, behavior: 'instant' })
  }, [page])
  useEffect(() => {
    at.current = { page, going: moving ? next : undefined }
  }, [page, moving, next])
  const goTo = useCallback(
    (href: string) => {
      const { page: here, going } = at.current
      const path = pathOf(href)
      if (!hasSkeleton(path) || (path === here && going === undefined)) return false
      // On the way there already.
      if (going === path) return true
      setNext(path)
      startMoving(() => router.push(toHref(href)))
      return true
    },
    [router, toHref]
  )
  useThemeOnPage()
  const delivery = useText(Locale.Delivery)
  const menu = useText(Locale.Menu)
  const notifications = useText(Locale.Notifications)
  const renderLink = (href: string) => <Link href={href} />
  const name = brand ? `${brand.name} ${delivery}` : delivery
  const home = useText(Locale.SiteHome, { name })

  return (
    <MovingContext value={overseer ? goTo : undefined}>
      <ToastProvider
        label={notifications}
        closeLabel={<Locale.Close />}
        statusLabels={{
          info: <Locale.StatusInformation />,
          success: <Locale.StatusSuccess />,
          warning: <Locale.StatusWarning />,
          danger: <Locale.StatusError />,
        }}
      >
        <AppLayout
          {...SCALES}
          width={overseer ? 'text' : 'step'}
          skipLabel={<Locale.SkipToContent />}
          header={
            <NavigationBar
              {...SCALES}
              wide
              skipLabel={null}
              logo={<BrandMark logo={brand?.logo} name={name} />}
              logoLabel={home}
              renderLink={renderLink}
              search={account ? <AccountMenu {...account} /> : undefined}
              drawer={overseer ? <AppLayoutDrawer label={menu} closeLabel={<Locale.Close />} /> : undefined}
            />
          }
          sidebar={overseer ? <SidebarNav label={delivery} items={navigation} currentPath={listedFor(shown)} renderLink={renderLink} /> : undefined}
          pending={standsIn ? <PageSkeleton page={next} /> : undefined}
        >
          {children}
        </AppLayout>
      </ToastProvider>
    </MovingContext>
  )
}
