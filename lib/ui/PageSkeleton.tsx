'use client'

import type { ReactNode } from 'react'
import { Skeleton, SkeletonGroup } from '@fairgarden/design/feedback/skeleton'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { Page } from './Page'
import { Row, Rows } from './Rows'

/** The pages the sidebar lists, by what is the same on each whatever there is on it. */
const TITLES: Record<string, { title: ReactNode; lede?: ReactNode }> = {
  '/': { title: <Locale.ToDo />, lede: <Locale.ToDoLede /> },
  '/sent': { title: <Locale.Sent />, lede: <Locale.SentLede /> },
  '/mailings': { title: <Locale.Mailings />, lede: <Locale.MailingsLede /> },
  '/incoming': { title: <Locale.Incoming /> },
  '/campaigns': { title: <Locale.Campaigns />, lede: <Locale.CampaignsLede /> },
  '/digests': { title: <Locale.Digests />, lede: <Locale.DigestsLede /> },
  '/preferences/people': { title: <Locale.People /> },
  '/settings': { title: <Locale.Settings /> },
  '/preferences': { title: <Locale.YourChoices /> },
}

const isOne = (page: string) => /^\/(?:deliveries|mailings|campaigns(?:\/tags)?|incoming|preferences\/people)\/[^/]+$/.test(page)

export const hasSkeleton = (page: string): boolean => Object.hasOwn(TITLES, page) || isOne(page)

/** A page as it will be, while the server makes it: what is known of it already, and something in place of the rest. */
export function PageSkeleton({ page }: { page: string }) {
  if (isOne(page)) {
    return (
      <Page title={<Skeleton width="18ch" />} lede={<Skeleton width="32ch" />}>
        <SkeletonGroup label={<Locale.Loading />}>
          <Skeleton />
          <Skeleton />
          <Skeleton width="72%" />
        </SkeletonGroup>
      </Page>
    )
  }
  const { title, lede } = TITLES[page] ?? {}
  return (
    <Page title={title} lede={lede}>
      <SkeletonGroup label={<Locale.Loading />}>
        <Rows>
          {['26ch', '20ch', '30ch'].map((width) => (
            <Row key={width} title={<Skeleton width={width} />} meta={<Skeleton width="12ch" />}>
              <Skeleton width="24ch" />
            </Row>
          ))}
        </Rows>
      </SkeletonGroup>
    </Page>
  )
}
