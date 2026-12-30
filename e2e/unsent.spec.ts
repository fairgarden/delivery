import { expect, test, type Browser, type Locator, type Page } from '@playwright/test'
import { listenTo, nothingThrown, scriptsAreThere } from './pages'

/** A form that never got there, or that somebody sent once they were signed out: it says so, and what they filled in stays. */
test.describe.configure({ mode: 'parallel' })

const MOCK_ID = 'http://localhost:3151'
const ANA = 'ana-1@example.com'
const RUN = Date.now().toString(36)

test.afterEach(nothingThrown)

const heading = (page: Page, name: string) => page.getByRole('heading', { name, level: 1 })
/** At the id service, to a page with this heading. */
const letIn = async (page: Page, login: string, name: string) => {
  await page.getByPlaceholder('Enter any login').fill(login)
  await page.getByPlaceholder('and password').fill('anything')
  await page.getByRole('button', { name: 'Sign-in' }).click()
  const consent = page.getByRole('button', { name: 'Continue' })
  await expect(consent.or(heading(page, name))).toBeVisible()
  if (await consent.isVisible()) await consent.click()
  await expect(heading(page, name)).toBeVisible()
}

interface Asked {
  path: string
  title: string
  login: string
  /** Fill something in; and that this is there still. */
  fill: (page: Page) => Promise<void>
  isThere: (page: Page) => Promise<void>
}
/** The return address is one for everybody here, so it is never saved. */
const ADDRESS: Asked = {
  path: '/settings',
  title: 'Settings',
  login: ANA,
  fill: (page) => page.getByLabel('Street').fill('12 Avenue B'),
  isThere: (page) => expect(page.getByLabel('Street')).toHaveValue('12 Avenue B'),
}
const answer = (page: Page, name: string): Locator => page.getByRole('radio', { name }).first()
const choices = (login: string): Asked => ({
  path: '/preferences',
  title: 'How you hear from us',
  login: `${login}-${RUN}@example.com`,
  fill: (page) => page.getByText('Once a month', { exact: true }).first().click(),
  isThere: (page) => expect(answer(page, 'Once a month')).toBeChecked(),
})

const open = async (browser: Browser, { path, title, login, fill }: Asked): Promise<Page> => {
  const page = await (await browser.newContext()).newPage()
  listenTo(page)
  await page.goto(path)
  await letIn(page, login, title)
  await scriptsAreThere(page)
  await fill(page)
  return page
}
const save = (page: Page) => page.getByRole('button', { name: 'Save', exact: true }).click()
const says = (page: Page, words: string) => expect(page.getByRole('alert').filter({ hasText: words })).toBeVisible()

for (const [what, asked] of [
  ['an address', ADDRESS],
  ['somebody’s choices', choices('noor')],
] as const) {
  test(`${what} that did not get through stays as it was filled in`, async ({ browser }) => {
    const page = await open(browser, asked)
    await page.context().setOffline(true)
    await save(page)
    await says(page, 'Check your connection, and try again.')
    await asked.isThere(page)
    await page.context().setOffline(false)

    // The server answers, and not with what it was asked for.
    await page.route(`**${asked.path}*`, (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad gateway</h1>' }) : route.continue()))
    await save(page)
    await says(page, 'Something went wrong on our side.')
    await asked.isThere(page)
    await page.unrouteAll({ behavior: 'wait' })

    // The site has been updated since.
    await page.route(`**${asked.path}*`, (route) => (route.request().method() === 'POST' ? route.continue({ headers: { ...route.request().headers(), 'next-action': '0'.repeat(42) } }) : route.continue()))
    await save(page)
    await says(page, 'This page has been updated since you opened it.')
    await asked.isThere(page)
    await expect(heading(page, asked.title)).toBeVisible()
  })

  test(`${what} sent once somebody is signed out stays too`, async ({ browser }) => {
    const page = await open(browser, { ...asked, ...(asked === ADDRESS ? {} : { login: `lou-${RUN}@example.com` }) })
    await page.context().clearCookies({ name: /^fg_delivery_/ })
    await save(page)
    await says(page, "You're signed out.")
    await asked.isThere(page)
    // The id service still knows them, so they are in at once, and on the same page.
    const [other] = await Promise.all([page.waitForEvent('popup'), page.getByRole('link', { name: 'Sign In in a New Tab' }).click()])
    await expect(heading(other, asked.title)).toBeVisible()
    expect(new URL(other.url()).pathname).toBe(asked.path)
    await asked.isThere(page)
    if (asked === ADDRESS) return
    await save(page)
    await expect(page.getByText('It is saved')).toBeVisible()
    await asked.isThere(page)
    await expect(page.getByText("You're signed out.")).toHaveCount(0)
  })
}

/** A letter of its own for each test, for somebody to mail as Certified Mail. Returns where its page is. */
const letter = async (subject: string): Promise<string> => {
  const spec = { from: { name: 'Secretary' }, recipient: { account: 'luis-1@example.com' }, method: 'CertifiedMail', subject, html: '<p>Dear Luis,</p>' }
  const response = await fetch(`${MOCK_ID}/test/send?by=members&what=deliveries`, { method: 'POST', body: JSON.stringify({ spec }) })
  expect(response.status).toBe(201)
  return `/deliveries/${(await response.json()).metadata.name}`
}
const daysFromNow = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
const press = (page: Page, name: string) => page.getByRole('button', { name }).click()

test('the number of a letter, and who took it, that did not get through stay as they were typed', async ({ browser }) => {
  const title = `Notice of a vote ${RUN}`
  const path = await letter(title)
  const yesterday = daysFromNow(-1)
  const page = await open(browser, { path, title, login: ANA, fill: (page) => page.getByLabel('Certified Mail number').fill('7020 0000 0000 0000 0002'), isThere: async () => {} })
  const isThere = async () => {
    await expect(page.getByLabel('Certified Mail number')).toHaveValue('7020 0000 0000 0000 0002')
    await expect(page.getByLabel('Mailed on')).toHaveValue(yesterday)
  }
  await page.getByLabel('Mailed on').fill(yesterday)
  await page.context().setOffline(true)
  await press(page, 'Mark as Mailed')
  await says(page, 'Check your connection, and try again.')
  await isThere()
  await page.context().setOffline(false)
  await press(page, 'Mark as Mailed')
  await expect(page.getByText('It is marked as mailed')).toBeVisible()

  await page.getByLabel('Received by').fill('L. Ortiz')
  await page.context().clearCookies({ name: /^fg_delivery_/ })
  await press(page, 'Mark as Delivered')
  await says(page, "You're signed out.")
  await expect(page.getByLabel('Received by')).toHaveValue('L. Ortiz')
  const [other] = await Promise.all([page.waitForEvent('popup'), page.getByRole('link', { name: 'Sign In in a New Tab' }).click()])
  await expect(heading(other, title)).toBeVisible()
  expect(new URL(other.url()).pathname).toBe(path)
  await press(page, 'Mark as Delivered')
  await expect(page.getByText('It is marked as delivered')).toBeVisible()
  await expect(page.getByText(/Received by L\. Ortiz/)).toBeVisible()
})

const NOT_THAT_DAY = 'Enter the day it happened: today, or a day in the last year.'
const NOT_THAT_NUMBER = 'Enter all 20 to 22 digits.'

test('a day or a number that will not do says so by its box, and both stay as they were typed', async ({ browser }) => {
  const title = `Notice of a third vote ${RUN}`
  const page = await open(browser, { path: await letter(title), title, login: ANA, fill: async () => {}, isThere: async () => {} })
  const [on, number] = [page.getByLabel('Mailed on'), page.getByLabel('Certified Mail number')]
  const mark = async (day: string, digits: string) => {
    await on.fill(day)
    await number.fill(digits)
    await press(page, 'Mark as Mailed')
  }
  // The browser has nothing against a day two years ago: this is the answer that comes back.
  await mark(daysFromNow(-730), '7020 0000 0000 0000 0004')
  await expect(page.getByText(NOT_THAT_DAY)).toBeVisible()
  await expect(page.getByText(NOT_THAT_NUMBER)).toHaveCount(0)
  await expect(on).toBeFocused()
  await expect(on).toHaveValue(daysFromNow(-730))
  await expect(number).toHaveValue('7020 0000 0000 0000 0004')

  // A day to come, and too few digits, are not even sent.
  await page.context().setOffline(true)
  await mark(daysFromNow(3), '7020 0000')
  await expect(page.getByText(NOT_THAT_DAY)).toBeVisible()
  await expect(page.getByText(NOT_THAT_NUMBER)).toBeVisible()
  await expect(on).toHaveValue(daysFromNow(3))
  await expect(number).toHaveValue('7020 0000')
  await page.context().setOffline(false)

  await mark(daysFromNow(-1), '7020 0000 0000 0000 0004')
  await expect(page.getByText('It is marked as mailed')).toBeVisible()
})

test('a page that is open since some days ago takes a day since then', async ({ browser }) => {
  const title = `Notice of a fourth vote ${RUN}`
  const page = await (await browser.newContext()).newPage()
  listenTo(page)
  await page.clock.setFixedTime(Date.now() - 3 * 86_400_000)
  await page.goto(await letter(title))
  await letIn(page, ANA, title)
  await scriptsAreThere(page)
  await expect(page.getByLabel('Mailed on')).not.toHaveValue('')
  await page.clock.setFixedTime(Date.now())
  await page.getByLabel('Mailed on').fill(daysFromNow(-1))
  await page.getByLabel('Certified Mail number').fill('7020 0000 0000 0000 0005')
  await press(page, 'Mark as Mailed')
  await expect(page.getByText('It is marked as mailed')).toBeVisible()
})

test('a letter can be marked without JavaScript', async ({ browser }) => {
  const title = `Notice of a second vote ${RUN}`
  const page = await (await browser.newContext({ javaScriptEnabled: false })).newPage()
  await page.goto(await letter(title))
  await letIn(page, ANA, title)
  await page.getByLabel('Mailed on').fill(daysFromNow(-730))
  await page.getByLabel('Certified Mail number').fill('7020 0000 0000 0000 0003')
  await press(page, 'Mark as Mailed')
  await expect(page.getByText(NOT_THAT_DAY)).toBeVisible()
  await expect(page.getByLabel('Mailed on')).toHaveValue(daysFromNow(-730))
  await expect(page.getByLabel('Mailed on')).toBeInViewport()
  await expect(page.getByLabel('Certified Mail number')).toHaveValue('7020 0000 0000 0000 0003')
  await page.getByLabel('Mailed on').fill(daysFromNow(0))
  await press(page, 'Mark as Mailed')
  await expect(page.getByText('It is marked as mailed')).toBeVisible()
  await page.getByLabel('Received on').fill(daysFromNow(0))
  await page.getByLabel('Received by').fill('L. Ortiz')
  await press(page, 'Mark as Delivered')
  await expect(page.getByText(/Received by L\. Ortiz/)).toBeVisible()
})

test('choices of one member are not saved as another’s who signed in there since', async ({ browser }) => {
  const page = await open(browser, choices('noa'))
  await page.context().clearCookies()
  const other = await page.context().newPage()
  await other.goto('/preferences')
  await letIn(other, `remy-${RUN}@example.com`, 'How you hear from us')
  await save(page)
  await says(page, 'This page was opened by somebody else, so nothing was changed.')
  await page.getByRole('link', { name: 'Load the Page Again' }).click()
  await expect(answer(page, 'Once a week')).toBeChecked()
  await expect(page.getByText('It is saved')).toHaveCount(0)
})
