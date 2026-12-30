import { redirect } from 'next/navigation'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { lettersOf } from './deliveries.ts'
import { href } from './href.ts'
import { oneAfterAnother } from './one-after-another.ts'
import { letterPage, letterPolicy } from './shown.ts'
import { overseerAsking } from './viewer.ts'

/** Letters to print, whole, as one of them is by itself: whoever opens them is written down with each. Back to where they were listed, where there are none any more. */
export const lettersPage = async (request: Request, { tenant, locale, mailing }: { tenant: string; locale: string; mailing?: string }): Promise<Response> => {
  const { site, sub } = (await overseerAsking(request, tenant)) ?? {}
  if (!site || !sub) return new Response('Not found', { status: 404 })
  const letters = await lettersOf(site.tenant, sub, { mailing })
  if (letters.length === 0) redirect(href(mailing === undefined ? '/' : `/mailings/${encodeURIComponent(mailing)}`, { tenant, locale }))
  return letterPage(oneAfterAnother(letters.map(({ html }) => html), { title: await Locale.ToMail.text({}, { locale }), language: locale }), letterPolicy(site))
}
