import { expect, type Locator, type Page } from '@playwright/test'

/** What the pages threw while anybody was on them. A test file asks for none of it after each test. */
const thrown: string[] = []
export const nothingThrown = () => expect(thrown.splice(0)).toEqual([])

/** WebKit tells of a link that was being fetched ahead, and is not needed any more, as if the page had thrown it. */
const CANCELLED = /due to access control checks\.$/

export const listenTo = (page: Page): void => {
  page.on('pageerror', ({ message }) => {
    if (!CANCELLED.test(message)) thrown.push(`${new URL(page.url()).pathname}: ${message}`)
  })
}

/** Until the page's scripts have taken its form over: a quiet network does not say that they have. */
export const scriptsAreThere = (page: Page) => expect.poll(() => page.locator('main form').first().evaluate((form) => Object.keys(form).some((key) => key.startsWith('__react')))).toBe(true)

/** What an app sends is seen to once the app has its answer, and what somebody here changes about it once they have theirs. A page may be there first, so it is loaded again until it has this. */
export const untilThere = (page: Page, path: string, what: Locator) =>
  expect(async () => {
    await page.goto(path)
    await expect(what).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
