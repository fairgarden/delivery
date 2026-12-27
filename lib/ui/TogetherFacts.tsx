import { Fragment } from 'react'
import { Link as TextLink } from '@fairgarden/design/actions/link'
import { RecordHeaderFact } from '@fairgarden/design/page/record-header'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { Link } from '@fairgarden/delivery/lib/link'

/** What something is a part of, and what kind of thing it is, each with the way to the rest of those. */
export const TogetherFacts = ({ campaign, tags }: { campaign: string | null; tags: readonly string[] }) => (
  <>
    {campaign ? (
      <RecordHeaderFact label={<Locale.Campaign />}>
        <TextLink render={<Link href={`/campaigns/${encodeURIComponent(campaign)}`} />}>
          <bdi>{campaign}</bdi>
        </TextLink>
      </RecordHeaderFact>
    ) : null}
    {tags.length > 0 ? (
      <RecordHeaderFact label={<Locale.Tags />}>
        {tags.map((tag, place) => (
          <Fragment key={tag}>
            {place > 0 ? ', ' : null}
            <TextLink render={<Link href={`/campaigns/tags/${encodeURIComponent(tag)}`} />}>
              <bdi>{tag}</bdi>
            </TextLink>
          </Fragment>
        ))}
      </RecordHeaderFact>
    ) : null}
  </>
)
