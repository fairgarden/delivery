import { expect, test, type Browser, type Page } from '@playwright/test'
import { listenTo, nothingThrown, untilThere } from './pages'

/** What goes at a time its app gave: letters are there to print and mail from the start, and the emails wait. */
test.describe.configure({ mode: 'parallel' })

const MOCK_ID = 'http://localhost:3151'
/** The mock id service gives Ana the `officers` role. */
const ANA = 'ana-1@example.com'
const DAY_MS = 86_400_000

test.afterEach(nothingThrown)

const signIn = async (browser: Browser, options = {}, [login, heading] = [ANA, 'To do']): Promise<Page> => {
  const page = await (await browser.newContext(options)).newPage()
  listenTo(page)
  await page.goto('/')
  await page.getByPlaceholder('Enter any login').fill(login)
  await page.getByPlaceholder('and password').fill('anything')
  await page.getByRole('button', { name: 'Sign-in' }).click()
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible()
  return page
}

/** After each title, as a server that is still up has those of the last run too. */
const RUN = Date.now().toString(36)

/** Something an app has for people. Returns what it is called here. */
const send = async (spec: object, what = 'mailings'): Promise<string> => {
  const response = await fetch(`${MOCK_ID}/test/send?by=members&what=${what}`, {
    method: 'POST',
    body: JSON.stringify({ spec: { from: { name: 'Secretary' }, timeZone: 'America/New_York', html: '<!doctype html><html><body><p>Dear {{firstName}},</p></body></html>', text: 'Dear {{firstName}},', ...spec } }),
  })
  expect(response.status, await response.clone().text()).toBe(201)
  return (await response.json()).metadata.name
}
const people = (...names: string[]) => names.map((name) => ({ account: `${name.toLowerCase()}-${RUN}@example.com`, values: { firstName: name } }))

/** The day of the week and the date somewhere, as the pages say it. */
const dayOf = (at: Date) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'long', month: 'long', day: 'numeric' }).format(at)
const inDays = (days: number) => new Date(Date.now() + days * DAY_MS)

const until = (page: Page, path: string, text: string | RegExp) => untilThere(page, path, page.getByText(text))

const toPress = (page: Page, name: string) => page.getByRole('link', { name }).or(page.getByRole('button', { name }))
const opened = async (page: Page, name: string) => {
  const [other] = await Promise.all([page.context().waitForEvent('page'), toPress(page, name).click()])
  await other.waitForLoadState()
  return other
}

/** Press what asks first. It is there to press before its script is, and does what it says then. */
const ask = async (page: Page, name: string, question: string) => {
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', { name, exact: true }).click()
  const alert = page.getByRole('alertdialog', { name: question })
  await expect(alert).toBeVisible()
  return alert
}

/** Which of these the mailbox has something for. */
const emailed = async (page: Page, accounts: readonly { account: string }[]) => {
  await page.goto('/dev/mailbox')
  const found = await page.content()
  return accounts.filter(({ account }) => found.includes(`to ${account}`)).map(({ account }) => account.split('-')[0])
}

test('has letters to print and mail at once, while the emails wait, and sends those now', async ({ browser, browserName }) => {
  const [subject, sendAt] = [`Notice of the winter meeting ${RUN}`, inDays(3)]
  // May's letter takes a while to be addressed.
  const recipients = [...people('Rosa'), { account: `may-slow-${RUN}@example.com`, values: { firstName: 'May' } }, ...people('Luis')]
  const page = await signIn(browser)
  // Rosa would rather have paper, and has said so.
  await page.goto('/settings')
  await page.getByRole('checkbox', { name: 'Offer it on paper' }).check()
  await page.getByRole('button', { name: 'Save Digests' }).click()
  await expect(page.getByText('It is saved')).toBeVisible()
  await send({ recipient: { account: recipients[0].account }, subject: `Compost ${RUN}`, html: '<p>There is some.</p>', text: 'There is some.', timeZone: undefined, category: 'CanWait', digest: { summary: 'There is some.', url: 'http://localhost:3151/members/news/compost' } }, 'deliveries')
  await page.goto(`/preferences/people/${recipients[0].account}`)
  await page.getByRole('radio', { name: 'On paper' }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('It is saved')).toBeVisible()

  const id = await send({ recipients, subject, category: 'Required', sendAt: sendAt.toISOString(), digest: { summary: 'The membership meets.', url: 'http://localhost:3151/members/meetings' } })
  await until(page, `/mailings/${id}`, '1 letter to print. 2 emails wait until then.')
  const title = new RegExp(`^Goes out ${dayOf(sendAt)} at \\d+:\\d\\d [AP]M E[SD]T$`)
  await expect(page.getByRole('heading', { name: title })).toBeVisible()
  // Its letter is among what there is to do, with the day to mail it by.
  const row = page.locator('li').filter({ hasText: subject })
  await untilThere(page, '/', row)
  await expect(row).toHaveCount(1)
  await expect(row).toContainText(`Mail it by ${dayOf(sendAt)}`)
  await page.goto('/mailings')
  await expect(page.locator('li').filter({ hasText: subject })).toContainText('Goes out ')

  // May reads no email these days.
  const may = page.getByRole('link', { name: 'May Ortiz' })
  await untilThere(page, `/mailings/${id}`, may)
  await may.click()
  await expect(page.getByRole('heading', { name: title })).toBeVisible()
  await page.getByRole('button', { name: 'Mail It', exact: true }).click()
  await expect(page.getByText('It is a letter now')).toBeVisible()
  await untilThere(page, `/mailings/${id}`, toPress(page, 'Print All of Them'))
  await expect(page.getByText('2 letters to print. 1 email waits until then.')).toBeVisible()

  // Both in one print, each on a page of its own.
  const letters = await opened(page, 'Print All of Them')
  for (const name of ['Rosa', 'May']) await expect(letters.getByText(`Dear ${name},`)).toBeVisible()
  await expect(letters.getByText('Dear Luis,')).toHaveCount(0)
  // Only Chromium can say how many pages it prints.
  if (browserName === 'chromium') expect((await letters.pdf()).toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g)).toHaveLength(2)
  await letters.close()

  await page.getByRole('link', { name: 'Rosa Ortiz' }).click()
  await expect(page.getByText('opened the letter to print.')).toBeVisible()
  await page.getByRole('button', { name: 'Mark as Mailed' }).click()
  await expect(page.getByText('It is marked as mailed')).toBeVisible()
  await page.goto(`/mailings/${id}`)
  await expect(page.getByText('1 letter to print, 1 mailed. 1 email waits until then.')).toBeVisible()
  expect(await emailed(page, recipients)).toEqual([])

  await page.goto(`/mailings/${id}`)
  await (await ask(page, 'Send It Now', 'Send it now?')).getByRole('button', { name: 'Let It Wait' }).click()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: title })).toBeVisible()
  await (await ask(page, 'Send It Now', 'Send it now?')).getByRole('button', { name: 'Send 1 Email' }).click()
  await expect(page.getByText('The emails are on their way')).toBeVisible()
  await expect(page.getByRole('heading', { name: title })).toHaveCount(0)
  // Whoever has a letter gets no email as well.
  await expect.poll(() => emailed(page, recipients), { timeout: 15_000 }).toEqual(['luis'])
  // May's is still to be mailed.
  await page.goto('/')
  await expect(page.locator('li').filter({ hasText: subject })).toContainText('For May Ortiz')
})

test('says how many go now, and how many wait for a digest; and of what has gone, that it has', async ({ browser }) => {
  const recipients = people('Ada', 'Bea', 'Cleo')
  // Ada would rather have each email as it is written.
  const ada = await signIn(browser, {}, [recipients[0].account, 'How you hear from us'])
  await ada.goto('/preferences', { waitUntil: 'networkidle' })
  await ada.getByText('Each time there is news', { exact: true }).first().click()
  await ada.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(ada.getByText('It is saved')).toBeVisible()

  const id = await send({ recipients, subject: `Vote for the board ${RUN}`, category: 'Required', digest: { summary: 'Vote for the board.', url: 'https://meetings.garden.test/m/1' }, sendAt: inDays(3).toISOString(), readBy: inDays(55).toISOString() })
  const page = await signIn(browser)
  await until(page, `/mailings/${id}`, 'No letters to print. 3 emails wait until then.')
  await until(page, `/mailings/${id}`, /^Send It Now sends 1 email at once\. The rest wait for each person's digest, the last until Monday, /)
  const late = await page.context().newPage()
  await late.goto(`/mailings/${id}`)
  const asked = await ask(page, 'Send It Now', 'Send it now?')
  await expect(asked).toContainText(/1 email goes out at once, and can't be taken back\. 2 emails wait for each person's digest, the last until Monday, /)
  await asked.getByRole('button', { name: 'Send 1 Email' }).click()
  await expect(page.getByText('The emails are on their way')).toBeVisible()
  await expect(page.getByText("2 emails wait for each person's digest, the last until Monday, ")).toBeVisible()
  await expect.poll(() => emailed(page, recipients), { timeout: 15_000 }).toEqual(['ada'])

  await page.goto(`/mailings/${id}`)
  await expect(page.getByText('It waits for the day each of them hears from you: once a week, or once a month.')).toBeVisible()

  // Somebody who had the page open all the while.
  await (await ask(late, 'Send It Now', 'Send it now?')).getByRole('button', { name: 'Send 1 Email' }).click()
  await expect(late.getByText('Its time had come already.')).toBeVisible()
  await expect(late.getByText('The emails are on their way')).toHaveCount(0)
  expect(await emailed(page, recipients)).toEqual(['ada'])
})

test('says nothing of how one person alone likes to hear from the organization', async ({ browser }) => {
  const recipients = people('Nia', 'Omar')
  // Nia would rather have each email as it is written; Omar has said nothing, and has a digest once a week.
  const nia = await signIn(browser, {}, [recipients[0].account, 'How you hear from us'])
  await nia.goto('/preferences', { waitUntil: 'networkidle' })
  await nia.getByText('Each time there is news', { exact: true }).first().click()
  await nia.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(nia.getByText('It is saved')).toBeVisible()

  const page = await signIn(browser)
  const said: { waits: string | null; asked: string | null; done: string | null; at: string }[] = []
  for (const recipient of recipients) {
    const id = await send({ recipients: [recipient], subject: `Vote for the treasurer ${RUN}`, category: 'Required', digest: { summary: 'Vote for the treasurer.', url: 'https://meetings.garden.test/m/2' }, sendAt: inDays(3).toISOString(), readBy: inDays(55).toISOString() })
    await until(page, `/mailings/${id}`, 'No letters to print. 1 email waits until then.')
    const waits = await page.getByText(/^Send It Now sends/).textContent()
    const asks = await ask(page, 'Send It Now', 'Send it now?')
    const asked = await asks.textContent()
    await asks.getByRole('button', { name: 'Send It Now' }).click()
    const notice = page.getByText("It doesn't wait for its time any more.")
    await expect(notice).toBeVisible()
    said.push({ waits, asked, done: await notice.textContent(), at: new URL(page.url()).search })
  }
  expect(said[1]).toEqual(said[0])
  expect(said[0].waits).toBe('Send It Now sends the email at once, or with their digest if that is how they like to have it. Stop takes it back. Neither can be undone.')
  expect(said[0].asked).toContain("It goes at once, or with their digest if that is how they like to have it. Once it has gone, it can't be taken back.")
  await expect.poll(() => emailed(page, recipients), { timeout: 15_000 }).toEqual(['nia'])
})

test('takes back what waits, and says of a letter that was printed not to mail it', async ({ browser }) => {
  for (const javaScriptEnabled of [true, false]) {
    const subject = `Work day ${javaScriptEnabled ? 'in January' : 'in February'} ${RUN}`
    const recipients = people(...(javaScriptEnabled ? ['Sam', 'Ines'] : ['Kofi', 'Lena']))
    const id = await send({ recipients, subject, sendAt: inDays(2).toISOString() })
    const page = await signIn(browser, { javaScriptEnabled })
    const first = page.getByRole('link', { name: `${recipients[0].values.firstName} Ortiz` })
    await untilThere(page, `/mailings/${id}`, first)
    await expect(page.getByText('No letters to print. 2 emails wait until then.')).toBeVisible()
    await first.click()
    await page.getByRole('button', { name: 'Mail It', exact: true }).click()
    await expect(page.getByText('It is a letter now')).toBeVisible()
    const letter = new URL(page.url()).pathname
    await expect(async () => {
      expect((await page.goto(`${letter}/letter`))?.status()).toBe(200)
      await expect(page.getByText('Dear ', { exact: false })).toBeVisible({ timeout: 1_000 })
    }).toPass({ timeout: 15_000 })

    await page.goto(`/mailings/${id}`)
    if (javaScriptEnabled) await (await ask(page, 'Stop', 'Stop it?')).getByRole('button', { name: 'Stop It' }).click()
    else await page.getByRole('button', { name: 'Stop', exact: true }).click()
    await expect(page.getByText('It was taken back')).toBeVisible()
    await expect(page.getByText("One of its letters is printed. Don't mail it.")).toBeVisible()
    await expect(page.getByText('2 taken back')).toBeVisible()
    for (const name of ['Send It Now', 'Stop']) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)

    await page.goto(letter)
    await expect(page.getByText("Taken back. Don't mail it.")).toBeVisible()
    await expect(page.getByText('stopped it.')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Was it mailed already?' })).toBeVisible()

    await page.goto('/')
    await expect(page.getByRole('heading', { name: "Don't mail these" })).toBeVisible()
    await expect(page.locator('li').filter({ hasText: subject })).toHaveCount(1)
    await expect(page.locator('li').filter({ hasText: subject })).toContainText('1 letter, from Members')
    await page.getByRole('button', { name: 'Mark as Put Away' }).click()
    await expect(page.getByText('They are marked as put away')).toBeVisible()
    await expect(page.getByRole('link', { name: subject })).toHaveCount(0)
  }
})

test('has one that is for one person go now, or not at all', async ({ browser }) => {
  const [now, never] = [`Your plot is ready ${RUN}`, `Your shed key ${RUN}`]
  const recipients = people('Tomas', 'Vera')
  const [first, second] = await Promise.all([now, never].map((subject, index) => send({ recipient: { account: recipients[index].account }, subject, html: '<p>It is yours.</p>', text: 'It is yours.', sendAt: inDays(5).toISOString() }, 'deliveries')))
  const page = await signIn(browser)
  await page.goto(`/deliveries/${first}`)
  await expect(page.getByText('It goes by itself, by email.')).toBeVisible()
  await (await ask(page, 'Send It Now', 'Send it now?')).getByRole('button', { name: 'Send It Now' }).click()
  await expect(page.getByText('It is on its way', { exact: true })).toBeVisible()
  await page.goto(`/deliveries/${second}`)
  await (await ask(page, 'Stop', 'Stop it?')).getByRole('button', { name: 'Stop It' }).click()
  await expect(page.getByText('It is set aside')).toBeVisible()
  await expect.poll(() => emailed(page, recipients), { timeout: 15_000 }).toEqual(['tomas'])
})
