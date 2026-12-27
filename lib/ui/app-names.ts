import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { mountedApps } from '@fairgarden/delivery/lib/config'
import { servicesOf } from '@fairgarden/delivery/lib/services'
import { OWN_NAME } from '@fairgarden/delivery/lib/schema'
import type { Site } from '@fairgarden/delivery/lib/site'
import type { AppNames } from './Lists'

/** What each app that sends things is called: by its own manifest, where it is mounted beside this one, or else by its name. */
export const appNames = async (site: Site): Promise<AppNames> => {
  const said = new Map(
    Object.values(mountedApps()).flatMap(({ fairgarden }) => {
      const { clientId, name } = fairgarden?.idClient ?? {}
      const words = typeof name === 'string' ? name : name?.en
      return clientId && words ? [[clientId, words] as const] : []
    })
  )
  const accounts = await Locale.Accounts.text()
  return new Map([
    ...servicesOf(site).map(({ name, isId }): [string, string] => [name, isId ? accounts : (said.get(name) ?? name.charAt(0).toUpperCase() + name.slice(1).replaceAll('-', ' '))]),
    // What this one writes itself: digests.
    [OWN_NAME, await Locale.Delivery.text()],
  ])
}
