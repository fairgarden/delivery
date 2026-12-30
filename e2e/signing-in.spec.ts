import { expect, test, type Browser, type Page } from '@playwright/test'
import { scriptsAreThere } from './pages'

/** Signing in: with the id service, at once, and what somebody sees where that did not work. */
test.describe.configure({ mode: 'parallel' })

const MOCK_ID = 'http://localhost:3151'
const RUN = Date.now().toString(36)

const title = (page: Page, name: string) => expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()

/** Sign in through the mock id service's development screens, on a page that is there already, to a page with this heading. */
const letIn = async (page: Page, heading: string, login = 'ana-1@example.com') => {
  await expect(page).toHaveURL(new RegExp(`^${MOCK_ID}/`))
  await page.getByPlaceholder('Enter any login').fill(login)
  await page.getByPlaceholder('and password').fill('anything')
  await page.getByRole('button', { name: 'Sign-in' }).click()
  // It asks once what this service may know.
  const [consent, there] = [page.getByRole('button', { name: 'Continue' }), page.getByRole('heading', { name: heading, level: 1 })]
  await expect(consent.or(there)).toBeVisible()
  if (await consent.isVisible()) await consent.click()
  await expect(there).toBeVisible()
}

test('is with the id service at once, for whoever opens a page', async ({ request }) => {
  for (const [path, page] of [
    ['/', '/'],
    ['/sent?page=2', '/sent?page=2'],
    ['/preferences', '/preferences'],
    ['/campaigns/tags/News?page=2', '/campaigns/tags/News?page=2'],
  ]) {
    const answer = await request.get(path, { maxRedirects: 0 })
    const to = new URL(answer.headers().location, 'http://localhost:3150')
    expect([answer.status(), to.pathname, to.searchParams.get('returnTo')], path).toEqual([307, '/auth/login', page])
    const on = await request.get(to.href, { maxRedirects: 0 })
    expect([on.status(), on.headers().location.startsWith(`${MOCK_ID}/auth?`)], path).toEqual([303, true])
  }
  // Nothing else begins one: not a script, nor a page the browser has ready in case, nor a form.
  for (const [name, value] of [['sec-fetch-mode', 'cors'], ['sec-purpose', 'prefetch']]) {
    const answer = await request.get('/auth/login?returnTo=/sent', { maxRedirects: 0, headers: { [name]: value } })
    expect([answer.status(), answer.headers()['set-cookie']]).toEqual([204, undefined])
  }
  expect((await request.post('/auth/login?returnTo=/sent', { maxRedirects: 0 })).status()).toBe(405)
  // What is for anybody, or for another service, still answers.
  for (const path of ['/auth/jwks', '/api/openapi/v3']) expect((await request.get(path, { maxRedirects: 0 })).status(), path).toBe(200)
})

test('is back to the page somebody came for', async ({ page }) => {
  await page.goto('/sent?page=1')
  await letIn(page, 'Sent')
  await expect(page).toHaveURL('/sent?page=1')
})

for (const javaScriptEnabled of [true, false]) {
  const how = `${javaScriptEnabled ? 'with' : 'without'} JavaScript`
  test(`that did not work is said, and can be tried again ${how}`, async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled, viewport: { width: 320, height: 640 } })
    const page = await context.newPage()
    await page.goto('/sent')
    await page.getByRole('link', { name: /Cancel/ }).click()
    await title(page, "You're not signed in")
    await expect(page.getByText('You cancelled signing in.')).toBeVisible()
    await expect(page).toHaveURL('/?error=access_denied')
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    // Nothing sends them on by itself.
    await page.reload()
    await title(page, "You're not signed in")
    await page.getByRole('link', { name: 'Try Again' }).click()
    await letIn(page, 'Sent')
    await context.close()
  })
}

test('is not begun by a form that is sent once somebody is signed out', async ({ browser }) => {
  // With JavaScript it stays as they filled it in: see unsent.spec.ts.
  const context = await browser.newContext({ javaScriptEnabled: false })
  const page = await context.newPage()
  await page.goto('/settings')
  await letIn(page, 'Settings')
  await page.getByLabel('Street').fill('422 East 11th Street')
  await context.clearCookies({ name: /^fg_delivery_/ })
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await title(page, "You're not signed in")
  await expect(page.getByText('Nothing was changed, since you were signed out by then.')).toBeVisible()
  // The id service still knows them, so they are in at once, and on the same page.
  await page.getByRole('link', { name: 'Sign In' }).click()
  await title(page, 'Settings')
  await context.close()
})

test('does not go round in circles where the browser keeps no session', async ({ page }) => {
  await page.goto('/sent')
  await letIn(page, 'Sent')
  await page.context().clearCookies({ name: 'fg_delivery_session' })
  await page.goto('/sent')
  await title(page, "You're not signed in")
  await expect(page.getByText("Your browser didn't keep the sign-in.")).toBeVisible()
  await page.getByRole('link', { name: 'Try Again' }).click()
  await title(page, 'Sent')
  // And a browser that keeps nothing at all comes back to be told the same.
  await page.context().clearCookies()
  await page.goto('/sent')
  await page.context().clearCookies({ name: /^fg_delivery_/ })
  await letIn(page, "You're not signed in")
  await expect(page.getByText("Your browser didn't keep the sign-in.")).toBeVisible()
})

test('says so where the id service cannot be reached, or it took too long', async ({ page }) => {
  await page.goto('/sent?away')
  await expect(page).toHaveURL('/?error=unreachable')
  await expect(page.getByText("Your account can't be reached right now.")).toBeVisible()
  await expect(page.getByRole('link', { name: 'Try Again' })).toHaveAttribute('href', /returnTo=%2Fsent%3Faway/)
  await page.goto(`/auth/callback?code=any&state=00000000long-ago.${Buffer.from('/incoming').toString('base64url')}`)
  await expect(page.getByText('Signing in took too long.')).toBeVisible()
  await page.getByRole('link', { name: 'Try Again' }).click()
  await letIn(page, 'Incoming mail')
})

test('in several tabs at once takes each to its own page', async ({ context }) => {
  const [sent, incoming, settings] = await Promise.all(['/sent', '/incoming', '/settings'].map(async (path) => {
    const tab = await context.newPage()
    await tab.goto(path)
    return tab
  }))
  await letIn(incoming, 'Incoming mail')
  // One whose own sign-in is not here any more goes to its page as well, and shows no error.
  const flows = (await context.cookies()).filter(({ name }) => name.startsWith('fg_delivery_flow_'))
  expect(flows).toHaveLength(2)
  await context.clearCookies({ name: flows[0].name })
  for (const [tab, heading, path] of [
    [sent, 'Sent', '/sent'],
    [settings, 'Settings', '/settings'],
  ] as const) {
    await letIn(tab, heading)
    await expect(tab).toHaveURL(path)
  }
})

test('is over once they sign out, and nobody is sent to sign in again', async ({ page }) => {
  await page.goto('/')
  await letIn(page, 'To do')
  await page.getByRole('button', { name: /Account/ }).click()
  await page.getByRole('link', { name: 'Sign Out' }).or(page.getByRole('button', { name: 'Sign Out' })).click()
  // The id service asks whether they are out of everything, and is where they stay.
  await page.getByRole('button', { name: /Yes, sign me out/ }).click()
  await expect(page).toHaveURL(new RegExp(`^${MOCK_ID}/session/end`))
  await page.goto('/?error=signed_out_here')
  await title(page, "You're not signed in")
  await expect(page.getByText('You are signed out here.')).toBeVisible()
  await page.getByRole('link', { name: 'Sign In' }).click()
  await letIn(page, 'To do')
})

/** Somebody who looks after deliveries, on *To do*, with a form open in another tab. A minute has gone by since: before that, whoever is sent to sign in again is told so first. */
const inTwoTabs = async (browser: Browser, login: string) => {
  const context = await browser.newContext()
  const [toDo, form] = [await context.newPage(), await context.newPage()]
  await toDo.goto('/')
  await letIn(toDo, 'To do', login)
  await form.goto('/settings')
  await scriptsAreThere(form)
  await context.clearCookies({ name: 'fg_delivery_came' })
  return { context, toDo, form }
}
const follow = (page: Page) => page.getByRole('link', { name: 'Everything sent' }).click()
/** What is pressed gets nowhere, and stays as it was filled in. */
const pressInVain = async (form: Page) => {
  await form.getByLabel('Street').fill('1 Nobody Lane')
  await form.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(form.getByRole('alert').filter({ hasText: "You're signed out." })).toBeVisible()
  await expect(form.getByLabel('Street')).toHaveValue('1 Nobody Lane')
}

test('is over in every tab once somebody signs out at the id service, and in no other browser', async ({ browser }) => {
  const login = `ana-${RUN}-out@example.com`
  const [{ context, toDo, form }, elsewhere] = [await inTwoTabs(browser, login), await inTwoTabs(browser, login)]
  const id = await context.newPage()
  await id.goto(`${MOCK_ID}/session/end`)
  await id.getByRole('button', { name: /Yes, sign me out/ }).click()
  await expect(id).toHaveURL(new RegExp(`^${MOCK_ID}/session/end/success`))

  // The next page that is open, and the next one that is opened: neither has anything of anybody's.
  await follow(toDo)
  await id.goto('/')
  for (const page of [toDo, id]) {
    await expect(page).toHaveURL(new RegExp(`^${MOCK_ID}/`))
    await expect(page.getByPlaceholder('Enter any login')).toBeVisible()
  }
  await pressInVain(form)
  for (const [page, path, name] of [[elsewhere.toDo, '/', 'To do'], [elsewhere.form, '/settings', 'Settings']] as const) {
    await page.goto(path)
    await title(page, name)
  }
  await expect(elsewhere.form.getByLabel('Street')).not.toHaveValue('1 Nobody Lane')
})

test('is over with a position, for somebody who is then told anew what they are', async ({ browser, request }) => {
  const login = `ana-${RUN}-was@example.com`
  const { toDo, form } = await inTwoTabs(browser, login)
  expect((await request.post(`${MOCK_ID}/test/leaves?account=${encodeURIComponent(login)}`)).status()).toBe(204)
  await pressInVain(form)
  // An ID token says only in which second it is from, and one from the second of what ended the last is over as well.
  await toDo.waitForTimeout(1_000)
  // The id service still knows them, so they are straight back: as a member, with nothing to look after.
  await follow(toDo)
  await title(toDo, 'How you hear from us')
  await toDo.goto('/')
  await title(toDo, 'How you hear from us')
})
