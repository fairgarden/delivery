import { expect, test, type Browser, type Locator, type Page } from '@playwright/test'
import { listenTo, nothingThrown, scriptsAreThere } from './pages'

/** What somebody types, picks, and presses before the page's scripts are there, as on a slow phone: none of it is lost once they come. */
test.describe.configure({ mode: 'parallel' })

const ANA = 'ana-1@example.com'
/** The return address is one for everybody here, so it stays the one that the other tests look for, but for the floor. */
const STREET = '422 East 11th Street'
const RUN = Date.now().toString(36)

test.afterEach(nothingThrown)

const signIn = async (browser: Browser, email: string, heading: string): Promise<Page> => {
  const page = await (await browser.newContext()).newPage()
  listenTo(page)
  await page.goto('/')
  await page.getByPlaceholder('Enter any login').fill(email)
  await page.getByPlaceholder('and password').fill('anything')
  await page.getByRole('button', { name: 'Sign-in' }).click()
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible()
  return page
}

/** A page as it is before any script of it has come. What it gives back lets them come, and is done once they have run. */
const early = async (page: Page, path: string) => {
  let letGo = () => {}
  const held = new Promise<void>((done) => (letGo = done))
  await page.route('**/_next/static/**', async (route) => {
    if (route.request().resourceType() === 'script') await held
    await route.continue()
  })
  await page.goto(path, { waitUntil: 'commit' })
  await expect(page.getByRole('button', { name: /^Save/ }).first()).toBeVisible()
  return async () => {
    letGo()
    await scriptsAreThere(page)
    await page.waitForLoadState('networkidle')
    await page.unrouteAll({ behavior: 'wait' })
  }
}

const save = (page: Page) => page.getByRole('button', { name: 'Save', exact: true }).click()
/** What the page sends as somebody presses Save. */
const sent = async (page: Page): Promise<string> => {
  const [request] = await Promise.all([page.waitForRequest((request) => request.method() === 'POST'), save(page)])
  return request.postDataBuffer()?.toString() ?? ''
}
const keepAnAddress = async (page: Page) => {
  await page.goto('/settings', { waitUntil: 'networkidle' })
  for (const [label, value] of Object.entries({ Street: STREET, City: 'New York', State: 'NY', 'ZIP Code': '10009' })) await page.getByLabel(label).fill(value)
  await save(page)
  await expect(page.getByText('The return address is saved')).toBeVisible()
}

test('keeps an address typed over the one that is kept, and saves that', async ({ browser }) => {
  const page = await signIn(browser, ANA, 'To do')
  await keepAnAddress(page)
  const letGo = await early(page, '/settings')
  await page.getByLabel('Street').fill(`${STREET}\nFloor 2`)
  await page.getByLabel('City').fill('New York City')
  await letGo()
  await expect(page.getByLabel('Street')).toHaveValue(`${STREET}\nFloor 2`)
  await expect(page.getByLabel('City')).toHaveValue('New York City')
  const form = await sent(page)
  expect(form).toContain('Floor 2')
  expect(form).toContain('New York City')
  await expect(page.getByText('The return address is saved')).toBeVisible()
})

test('takes a press of Save before that, and says what will not do with all of it there', async ({ browser }) => {
  const page = await signIn(browser, ANA, 'To do')
  await keepAnAddress(page)
  const letGo = await early(page, '/settings')
  await page.getByLabel('Street').fill(`${STREET}\nFloor 3`)
  await page.getByLabel('City').fill('')
  await save(page)
  await expect(page.getByText('Enter the city.')).toBeVisible()
  await expect(page.getByLabel('Street')).toHaveValue(`${STREET}\nFloor 3`)
  await page.getByLabel('Street').fill(`${STREET}\nFloor 4`)
  await letGo()
  await expect(page.getByText('It was not saved')).toBeVisible()
  await expect(page.getByLabel('Street')).toHaveValue(`${STREET}\nFloor 4`)
  await page.getByLabel('City').fill('New York')
  expect(await sent(page)).toContain('Floor 4')
  await expect(page.getByText('The return address is saved')).toBeVisible()
})

test('leaves the cursor where it is, and what is picked out', async ({ browser }) => {
  const page = await signIn(browser, ANA, 'To do')
  await keepAnAddress(page)
  const at = (box: Locator) => box.evaluate((node) => [(node as HTMLTextAreaElement).selectionStart, (node as HTMLTextAreaElement).selectionEnd])
  for (const label of ['Street', 'City']) {
    for (const [start, end] of [[0, 4], [3, 3]]) {
      const letGo = await early(page, '/settings')
      const box = page.getByLabel(label)
      await box.focus()
      await box.evaluate((node, [start, end]) => (node as HTMLTextAreaElement).setSelectionRange(start, end), [start, end])
      await letGo()
      await expect(box).toBeFocused()
      expect(await at(box)).toEqual([start, end])
    }
    // Nor does it go anywhere once they are there, and somebody comes to the box for the first time.
    await page.goto('/settings', { waitUntil: 'networkidle' })
    await page.getByLabel(label).focus()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('5')
    await expect(page.getByLabel(label)).toHaveValue('5')
  }
})

test('lets nothing be changed while it is being saved, and has all of it there after that', async ({ browser }) => {
  const page = await signIn(browser, ANA, 'To do')
  await keepAnAddress(page)
  await page.goto('/settings', { waitUntil: 'networkidle' })
  let answer = () => {}
  const held = new Promise<void>((done) => (answer = done))
  await page.route('**/settings*', async (route) => {
    if (route.request().method() === 'POST') await held
    await route.continue()
  })
  await page.getByLabel('Street').fill(`${STREET}\nFloor 5`)
  await page.getByLabel('City').fill('')
  await save(page)
  await expect(page.locator('form[aria-busy="true"]').getByText('Saving…')).toBeVisible()
  await page.keyboard.type('Brooklyn')
  answer()
  await expect(page.getByText('It was not saved')).toBeVisible()
  await expect(page.getByLabel('Street')).toHaveValue(`${STREET}\nFloor 5`)
  // They are where there is something to do.
  await expect(page.getByLabel('City')).toBeFocused()
  await expect(page.getByLabel('City')).toHaveValue('')
  await page.keyboard.type('New York')
  await page.keyboard.press('Enter')
  await expect(page.getByText('The return address is saved')).toBeVisible()
  await expect(page.getByText('It was not saved')).toHaveCount(0)
  await expect(page.getByLabel('City')).toHaveValue(/^New York/)
})

test('keeps what was picked, shows it, and saves that', async ({ browser }) => {
  // A checkbox. It is not saved, as it is one for everybody here.
  const ana = await signIn(browser, ANA, 'To do')
  await ana.goto('/settings', { waitUntil: 'networkidle' })
  const paper = ana.getByRole('checkbox', { name: 'Offer it on paper' })
  const was = await paper.isChecked()
  let letGo = await early(ana, '/settings')
  await ana.getByText('Offer it on paper').click()
  await letGo()
  await expect(paper).toBeChecked({ checked: !was })
  await expect(ana.locator('input[name="paper"]')).toBeChecked({ checked: !was })
  await paper.click()
  await expect(paper).toBeChecked({ checked: was })
  await expect(ana.locator('input[name="paper"]')).toBeChecked({ checked: was })

  const page = await signIn(browser, `lena-${RUN}@example.com`, 'How you hear from us')
  letGo = await early(page, '/preferences')
  await page.getByText('Once a month', { exact: true }).first().click()
  await letGo()
  const [monthly, weekly] = ['Once a month', 'Once a week'].map((name) => page.getByRole('radio', { name }).first())
  await expect(monthly).toBeChecked()
  await expect(weekly).not.toBeChecked()
  await save(page)
  await expect(page.getByText('It is saved')).toBeVisible()
  await expect(monthly).toBeChecked()
})
