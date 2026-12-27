import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { listedTogether, type Named } from '@fairgarden/delivery/lib/together'
import { Empty } from '@fairgarden/delivery/lib/ui/Empty'
import { Page, Section } from '@fairgarden/delivery/lib/ui/Page'
import { Row, Rows } from '@fairgarden/delivery/lib/ui/Rows'
import { overseerOf, type PageProps } from '@fairgarden/delivery/lib/viewer'
import { LocaleCampaigns } from './_locales'

export async function generateMetadata(): Promise<Metadata> {
  return { title: await Locale.Campaigns.text() }
}

const Names = ({ title, under, items, plain }: { title: ReactNode; under: string; items: readonly Named[]; /** Right under a list, which ends in a rule. */ plain?: boolean }) =>
  items.length === 0 ? null : (
    <Section title={title} plain={plain}>
      <Rows>
        {items.map(({ name, total, latest }) => (
          <Row
            key={name}
            href={`${under}/${encodeURIComponent(name)}`}
            title={<bdi>{name}</bdi>}
            meta={
              <time dateTime={latest.toISOString()}>
                <Locale.OnDay on={latest} />
              </time>
            }
          >
            <LocaleCampaigns.Total count={total} />
          </Row>
        ))}
      </Rows>
    </Section>
  )

/** What belongs together, as the apps that sent it say. */
export default async function CampaignsPage({ params }: PageProps) {
  const { site } = await overseerOf(params, '/campaigns')
  const { campaigns, tags } = await listedTogether(site.tenant)
  return (
    <Page title={<Locale.Campaigns />} lede={<Locale.CampaignsLede />}>
      {campaigns.length + tags.length === 0 ? (
        <Empty title={<LocaleCampaigns.None />}>
          <LocaleCampaigns.NoneNote />
        </Empty>
      ) : null}
      <Names title={<LocaleCampaigns.ByCampaign />} under="/campaigns" items={campaigns} />
      <Names title={<LocaleCampaigns.ByTag />} under="/campaigns/tags" items={tags} plain={campaigns.length > 0} />
    </Page>
  )
}
