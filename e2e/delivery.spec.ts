import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test, type Browser, type Page } from '@playwright/test'
import nodemailer, { type SendMailOptions } from 'nodemailer'
import { listenTo, nothingThrown, untilThere } from './pages'

/** A secretary's mail, from what the apps have for people to what people write back. Each test has letters of its own, so they run side by side. */
test.describe.configure({ mode: 'parallel' })

const MOCK_ID = 'http://localhost:3151'
/** The mock id service gives Ana the `officers` role. */
const ANA = 'ana-1@example.com'

test.afterEach(nothingThrown)

const signIn = async (browser: Browser, email: string, heading: string, options = {}): Promise<Page> => {
  const context = await browser.newContext(options)
  // The mailbox has everybody's email in it, so whoever looks at it would open what another test counts.
  await context.route('**/api/opened/*', (route) => route.abort())
  const page = await context.newPage()
  listenTo(page)
  // The front page sends them there by itself.
  await page.goto('/')
  await expect(page).toHaveURL(new RegExp(`^${MOCK_ID}/`))
  await page.getByPlaceholder('Enter any login').fill(email)
  await page.getByPlaceholder('and password').fill('anything')
  await page.getByRole('button', { name: 'Sign-in' }).click()
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible()
  return page
}

/** After each title, as a server that is still up has those of the last run too. */
const RUN = Date.now().toString(36)

const from = { name: 'Membership Committee', mailbox: 'reminders' }
/** Something an app has for somebody. Returns what it is called here. */
const send = async (spec: object, by = 'members', what = 'deliveries'): Promise<string> => {
  const response = await fetch(`${MOCK_ID}/test/send?by=${by}&what=${what}`, { method: 'POST', body: JSON.stringify({ spec: { from, ...spec } }) })
  expect(response.status).toBe(201)
  return (await response.json()).metadata.name
}
/** Somebody writes, and their mail server hands it over. */
const write = async (message: SendMailOptions) => {
  const relay = nodemailer.createTransport({ host: '127.0.0.1', port: 3152, secure: false })
  await relay.sendMail(message)
  relay.close()
}
const given = async () => (await (await fetch(`${MOCK_ID}/test/given`)).json()) as { spec: { subject?: string; text?: string } }[]

test('shows nothing to anybody who does not look after deliveries', async ({ browser }) => {
  const id = await send({ recipient: { account: 'may-1@example.com' }, method: 'Mail', subject: 'Welcome', html: '<p>Welcome, May.</p>' })
  for (const [email, heading] of [
    ['max-1@example.com', 'How you hear from us'],
    ['guest-1@example.com', 'This is for members'],
  ]) {
    const page = await signIn(browser, email, heading)
    for (const path of [`/deliveries/${id}`, '/sent', '/incoming', '/settings', '/digests', '/campaigns', '/campaigns/tags/News', '/preferences/people', '/preferences/people/may-1@example.com', '/preferences/people/may-1@example.com/sheet', '/preferences/sheet']) {
      await page.goto(path)
      await expect(page.getByText('Welcome, May.')).toHaveCount(0)
      await expect(page.getByText('May Ortiz')).toHaveCount(0)
    }
    for (const path of [`/deliveries/${id}/letter`, `/deliveries/${id}/envelope`]) expect((await page.request.get(path)).status()).toBe(404)
  }
})

test('keeps the return address, and all that was typed when it will not do', async ({ browser }) => {
  for (const javaScriptEnabled of [false, true]) {
    const page = await signIn(browser, ANA, 'To do', { javaScriptEnabled })
    await page.goto('/settings')
    const name = await page.getByLabel('Who it is from').inputValue()
    const typed = { 'Who it is from': 'The Garden on 11th Street', Street: '422 East 11th Street\nFloor 2', City: '', State: '', 'ZIP Code': '10009', Country: 'USA' }
    for (const [label, value] of Object.entries(typed)) await page.getByLabel(label).fill(value)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText('It was not saved')).toBeVisible()
    for (const [label, value] of Object.entries(typed)) await expect(page.getByLabel(label)).toHaveValue(value)
    await expect(page.locator('form [aria-invalid="true"]')).toHaveCount(2)
    for (const missing of ['Enter the city.', 'Enter the state.']) await expect(page.getByText(missing)).toBeVisible()
    // Elsewhere there may be no state.
    await page.getByLabel('Country').fill('Canada')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText('Enter the state.')).toHaveCount(0)
    await expect(page.getByText('Enter the city.')).toBeVisible()
    for (const [label, value] of Object.entries({ 'Who it is from': name, Street: '422 East 11th Street', City: 'New York', State: 'NY', Country: '' })) await page.getByLabel(label).fill(value)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText('The return address is saved')).toBeVisible()
    await expect(page.getByText('It was not saved')).toHaveCount(0)
    await expect(page.getByLabel('City')).toHaveValue(/^New York/)
    await expect(page.getByText('Members: members@garden.test')).toBeVisible()
  }
})

test('sees Certified Mail through to the green card', async ({ browser }) => {
  const id = await send({ recipient: { account: 'luis-1@example.com' }, method: 'CertifiedMail', subject: `Notice of a hearing ${RUN}`, html: '<p>Dear Luis,</p>', files: [{ name: 'Bylaws.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF-1.4').toString('base64') }] })
  const page = await signIn(browser, ANA, 'To do')
  await page.goto('/settings')
  for (const [label, value] of Object.entries({ Street: '422 East 11th Street', City: 'New York', State: 'NY', 'ZIP Code': '10009' })) await page.getByLabel(label).fill(value)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('The return address is saved')).toBeVisible()
  await page.goto('/')
  await page.getByRole('link', { name: `Notice of a hearing ${RUN}` }).click()
  await expect(page.frameLocator('iframe[title="The letter"]').getByText('Dear Luis,')).toBeVisible()
  const printed = async (name: string) => {
    const [opened] = await Promise.all([page.context().waitForEvent('page'), page.getByRole('link', { name }).or(page.getByRole('button', { name })).click()])
    await opened.waitForLoadState()
    return opened
  }
  await expect((await printed('Open the Letter')).getByText('Dear Luis,')).toBeVisible()
  // Where they are is on the envelope, and on no page here.
  await expect(page.getByText('422 E 11th St')).toHaveCount(0)
  const envelope = await printed('Open the Envelope')
  await expect(envelope.locator('.from')).toContainText('422 East 11th Street')
  await expect(envelope.locator('.to')).toContainText('Luis Ortiz')
  await expect(envelope.locator('.to')).toContainText('422 E 11th St')
  expect((await page.request.get(`/deliveries/${id}/files/0`)).headers()['content-type']).toContain('application/pdf')

  await page.getByLabel('Certified Mail number').fill('7020 0000 0000 0000 0000')
  await page.getByRole('button', { name: 'Mark as Mailed' }).click()
  await expect(page.getByText('It is marked as mailed')).toBeVisible()
  await expect(page.getByRole('link', { name: /Follow 70200000000000000000/ })).toBeVisible()
  await page.getByLabel('Received by').fill('L. Ortiz')
  await page.getByRole('button', { name: 'Mark as Delivered' }).click()
  await expect(page.getByText('It is marked as delivered')).toBeVisible()
  await expect(page.getByText(/Received by L\. Ortiz/)).toBeVisible()
})

test('says that a letter went, though it was of no more use before anybody wrote that down', async ({ browser }) => {
  const id = await send({ recipient: { account: 'luis-1@example.com' }, method: 'CertifiedMail', subject: `Notice of a meeting ${RUN}`, html: '<p>It is on Thursday.</p>', expiresAt: new Date(Date.now() - 3_600_000).toISOString() })
  const page = await signIn(browser, ANA, 'To do')
  await page.goto(`/deliveries/${id}`)
  await expect(page.getByText('It was of no more use by the time it could have been sent.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Open the Letter' }).or(page.getByRole('button', { name: 'Open the Letter' }))).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Was it mailed already?' })).toBeVisible()
  // Not today, as it most likely was not.
  await expect(page.getByLabel('Mailed on')).toHaveValue('')
  await page.getByLabel('Mailed on').fill(new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10))
  await page.getByLabel('Certified Mail number').fill('7020 0000 0000 0000 0001')
  await expect(page.frameLocator('iframe').getByText('It is on Thursday.')).toBeVisible()
  await page.getByRole('button', { name: 'Mark as Mailed' }).click()
  await expect(page.getByText('It is marked as mailed')).toBeVisible()
  await expect(page.getByRole('link', { name: /Follow 70200000000000000001/ })).toBeVisible()
})

test('says why there is no envelope, where they have taken their address out since', async ({ browser }) => {
  const id = await send({ recipient: { account: `moved-${RUN}@example.com` }, method: 'Mail', subject: `Your key ${RUN}`, html: '<p>It is at the shed.</p>' })
  // By the browser alone, as it is a link.
  const page = await signIn(browser, ANA, 'To do', { javaScriptEnabled: false })
  await page.goto(`/deliveries/${id}/envelope`)
  await expect(page).toHaveURL(new RegExp(`/deliveries/${id}\\?said=no-address$`))
  await expect(page.getByText('There is no address to put on it')).toBeVisible()
  await expect(page.getByText('opened the envelope to print.')).toHaveCount(0)
})

test('opens the address of somebody it is to be brought to', async ({ browser }) => {
  const id = await send({ recipient: { account: 'rosa-4@example.com' }, method: 'InPerson', subject: `Your plot key ${RUN}`, html: '<p>Here it is.</p>' })
  const page = await signIn(browser, ANA, 'To do')
  await page.goto(`/deliveries/${id}`)
  const button = page.getByRole('link', { name: 'Open Their Address' }).or(page.getByRole('button', { name: 'Open Their Address' }))
  const [opened] = await Promise.all([page.context().waitForEvent('page'), button.click()])
  await expect(opened.locator('.to')).toContainText('422 E 11th St')
})

test('says that an app may not write to people, where the documents say so', async ({ browser }) => {
  const id = await send({ recipient: { account: 'barred-1@example.com' }, subject: `An offer ${RUN}`, html: '<p>For you.</p>', text: 'For you.' })
  const page = await signIn(browser, ANA, 'To do')
  await page.goto(`/deliveries/${id}`)
  await expect(page.getByText('Your documents do not let this app write to people this way', { exact: false })).toBeVisible()
})

test('sends another way what did not arrive', async ({ browser }) => {
  await send({ recipient: { account: 'nowhere-1@example.com' }, method: 'Mail', subject: `Your plot ${RUN}`, html: '<p>You have plot 14.</p>', text: 'You have plot 14.' })
  const page = await signIn(browser, ANA, 'To do')
  await page.getByRole('link', { name: `Your plot ${RUN}` }).click()
  await expect(page.getByText('Nobody has written down where they get their mail.')).toBeVisible()
  await page.getByRole('button', { name: 'Send It by Email' }).click()
  await expect(page.getByText('It is on its way again')).toBeVisible()
  // It goes out right after that page is made, which may be after the next one is.
  await expect(async () => {
    await page.goto('/dev/mailbox')
    await expect(page.getByText('From "Membership Committee" <members@garden.test> to nowhere-1@example.com').first()).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 8_000 })
})

test('blacks out what lets somebody in', async ({ browser }) => {
  const id = await send({ from: undefined, recipient: { email: 'new@example.com', name: 'New Neighbor' }, subject: 'Your code is 481516', html: '<p>It is <b>481516</b></p>', text: 'It is 481516', secrets: ['481516'] }, 'id')
  const page = await signIn(browser, ANA, 'To do')
  for (const path of ['/sent', `/deliveries/${id}`]) {
    await page.goto(path)
    await expect(page.getByRole('heading', { name: 'Your code is ••••••' }).first()).toBeVisible()
    expect(await page.content()).not.toContain('481516')
  }
})

test('follows a mailing, who opened it, and whom it did not reach', async ({ browser }) => {
  const subject = `Spring news ${RUN}`
  const values = (firstName: string) => ({ firstName })
  const id = await send({ recipients: [{ account: 'rosa-3@example.com', values: values('Rosa') }, { account: 'gone-3@example.com', values: values('Gone') }, { account: 'luis-3@example.com', values: values('Luis') }], subject, html: '<!doctype html><html><body><p>Dear {{firstName}},</p></body></html>', text: 'Dear {{firstName}},', trackOpens: true }, 'members', 'mailings')
  const page = await signIn(browser, ANA, 'To do')
  // It goes out once the app has its answer.
  await expect(async () => {
    await page.goto('/')
    await expect(page.getByRole('link', { name: subject })).toBeVisible({ timeout: 1_000 })
  }).toPass()
  await page.goto('/mailings')
  await expect(page.getByRole('heading', { name: 'Mailings', level: 1 })).toBeVisible()
  await page.getByRole('link', { name: subject }).click()
  await expect(page.getByText('3 people')).toBeVisible()
  // It is in the list of what to do as soon as one has failed, which the others may be behind.
  await expect(async () => {
    await page.reload()
    await expect(page.getByText('2 sent, with no word yet that it arrived')).toBeVisible({ timeout: 1_000 })
  }).toPass()
  await expect(page.getByText('1 not delivered')).toBeVisible()
  await expect(page.getByText('0 opened it')).toBeVisible()
  await expect(page.frameLocator('iframe[title="The letter"]').getByText('Dear [firstName],')).toBeVisible()

  // Reading it here is not somebody opening theirs.
  await page.reload()
  await expect(page.getByText('0 opened it')).toBeVisible()

  // The mailbox stands in for a mail program: the dots are in what is there.
  await page.goto('/dev/mailbox')
  const mailbox = await page.content()
  const dots = [...mailbox.matchAll(/http:\/\/localhost:3150\/api\/opened\/[0-9a-f-]{36}/g)].map(([url]) => url)
  expect(dots.length).toBeGreaterThan(1)
  const dot = await fetch(dots[0])
  expect([dot.status, dot.headers.get('content-type')]).toEqual([200, 'image/gif'])
  await expect(async () => {
    await page.goto(`/mailings/${id}`)
    await expect(page.getByText('1 opened it')).toBeVisible({ timeout: 1_000 })
  }).toPass()

  await page.getByRole('button', { name: 'Nothing More to Do' }).click()
  await expect(page.getByText('They are set aside')).toBeVisible()
  await page.goto('/')
  await expect(page.getByRole('link', { name: subject })).toHaveCount(0)
})

test('takes in what people write back, and passes on what an app has a use for', async ({ browser }) => {
  const id = await send({ recipient: { account: 'rosa-1@example.com' }, subject: `Your dues ${RUN}`, html: '<p>They are due.</p>', text: 'They are due.' })
  await write({ from: 'Rosa Ortiz <rosa-1@example.com>', to: { name: 'Membership Committee', address: `members+${id}@garden.test` }, subject: `Re: Your dues ${RUN}`, text: 'I paid in cash.' })
  await expect.poll(async () => (await given()).map(({ spec }) => spec.subject)).toContain(`Re: Your dues ${RUN}`)

  // Somebody who wants to know when it is opened, and from where.
  const reached: string[] = []
  const tracker = http.createServer((request, response) => {
    reached.push(request.url!)
    response.end()
  })
  await new Promise<void>((resolve) => tracker.listen(0, '127.0.0.1', resolve))
  const at = `http://127.0.0.1:${(tracker.address() as AddressInfo).port}`
  await write({ from: 'Sam Lee <sam@example.com>', to: 'treasurer@garden.test', subject: `Can I use the casita? ${RUN}`, html: `<link rel="stylesheet" href="${at}/style"><meta http-equiv="refresh" content="0;url=${at}/refresh"><p style="background: url(${at}/background)">In June?</p><script src="${at}/script"></script><img src="${at}/picture"><iframe src="${at}/frame"></iframe>`, attachments: [{ filename: 'Plan.pdf', content: 'a plan' }] })
  const page = await signIn(browser, ANA, 'To do')
  await page.getByRole('link', { name: `Can I use the casita? ${RUN}` }).click()
  await expect(page.frameLocator('iframe[title="The message"]').getByText('In June?')).toBeVisible()
  await page.waitForTimeout(500)
  expect(reached).toEqual([])
  // It would have been told, were it not for how a message is shown.
  await fetch(`${at}/seen`)
  expect(reached).toEqual(['/seen'])
  tracker.close()
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Plan.pdf' }).click()])
  expect(file.suggestedFilename()).toBe('Plan.pdf')
  await page.getByRole('button', { name: 'Give It to Members' }).click()
  await expect(page.getByText('It is on its way to that app')).toBeVisible()
  await expect.poll(async () => (await given()).map(({ spec }) => spec.subject)).toContain(`Can I use the casita? ${RUN}`)
  // Who wrote it, and not where they are written to.
  const told = JSON.stringify(await given())
  expect(told).toContain('Sam Lee')
  expect(told).not.toContain('sam@example.com')
  // The answer shows with what it answers.
  await page.goto(`/deliveries/${id}`)
  await expect(page.getByRole('link', { name: `Re: Your dues ${RUN}` })).toBeVisible()
})

/** News, which can wait. */
const newsFor = (account: string, group: string, title = `Spring planting ${RUN}`) => ({
  from: { name: group },
  recipient: { account },
  subject: title,
  html: '<p>Seeds are in the shed.</p>',
  text: 'Seeds are in the shed.\n\nBring gloves, and a friend.',
  category: 'CanWait',
  digest: { summary: 'Seeds are in the shed.', url: 'http://localhost:3151/members/news/spring' },
})
/** Their own page, once something is held for them, which goes by what they choose there. */
const untilItWaits = (page: Page) => untilThere(page, '/preferences', page.getByText(/^What is waiting for you comes on Monday, /))
/** Unfold what a button does, pressing again where the page was not ready for it the first time: it is there to press before its script is. */
const unfold = (page: Page, name: string) =>
  expect(async () => {
    const button = page.getByRole('button', { name })
    if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click()
    await expect(button).toHaveAttribute('aria-expanded', 'true', { timeout: 1_000 })
  }).toPass({ timeout: 10_000 })
const save = (page: Page) => page.getByRole('button', { name: 'Save', exact: true }).click()
/** What the mailbox has for somebody, whole: it goes out right after the page that had it sent. */
const digestTo = async (page: Page, account: string): Promise<string> => {
  let found = ''
  await expect(async () => {
    await page.goto('/dev/mailbox')
    found = await page.content()
    expect(found).toContain(`<delivery@garden.test> to ${account}`.replaceAll('<', '&lt;').replaceAll('>', '&gt;'))
  }).toPass({ timeout: 8_000 })
  return found
}

test('lets a member say how often, by the group too, and has what waited go by it', async ({ browser }) => {
  const [max, title] = ['max-5@example.com', `Compost is here ${RUN}`]
  const news = newsFor(max, 'Garden Committee', title)
  const id = await send({ ...news, digest: { url: news.digest.url, html: '<p>There are <strong>three bins</strong>.</p><ul><li>One to fill</li><li>One to turn</li></ul>' } })
  const page = await signIn(browser, max, 'How you hear from us')
  await untilItWaits(page)
  await send(newsFor(max, 'Events Committee', `A potluck ${RUN}`))
  await page.reload()
  await expect(page.getByRole('radio', { name: 'Once a week' }).first()).toBeChecked()
  await unfold(page, 'Choose for each group')
  await page.getByRole('radiogroup', { name: 'Events Committee' }).getByRole('radio', { name: 'Not at all' }).click()
  await page.getByRole('radiogroup', { name: 'How often would you like to hear from us?' }).getByRole('radio', { name: 'Each time there is news' }).click()
  await save(page)
  await expect(page.getByText('It is saved')).toBeVisible()
  await expect(page.getByRole('radiogroup', { name: 'Events Committee' }).getByRole('radio', { name: 'Not at all' })).toBeChecked()

  const ana = await signIn(browser, ANA, 'To do')
  await expect(async () => {
    await ana.goto(`/deliveries/${id}`)
    await expect(ana.getByText('It went to them with everything else, in their digest.')).toBeVisible({ timeout: 1_000 })
  }).toPass()
  await ana.getByRole('link', { name: 'Open the Digest' }).click()
  await expect(ana.getByRole('heading', { name: 'What is in it' })).toBeVisible()
  await expect(ana.getByRole('link', { name: title })).toBeVisible()
  await expect(ana.getByRole('link', { name: `A potluck ${RUN}` })).toHaveCount(0)
  await expect(ana.frameLocator('iframe[title="The letter"]').getByRole('link', { name: title })).toBeVisible()
  // As its app wrote it for a digest, and not the whole of it.
  await expect(ana.frameLocator('iframe[title="The letter"]').getByRole('listitem').filter({ hasText: 'One to turn' }).last()).toBeVisible()
  await expect(ana.frameLocator('iframe[title="The letter"]').getByText('Bring gloves')).toHaveCount(0)
  await ana.goto('/digests')
  await expect(ana.getByRole('link', { name: 'Max Ortiz' }).first()).toBeVisible()
})

test('lets a member say how often by the topic, once there was news of it, and stop one from the email', async ({ browser }) => {
  const [max, title] = ['max-7@example.com', `Tomato seedlings are here ${RUN}`]
  const page = await signIn(browser, max, 'How you hear from us')
  await expect(page.getByRole('button', { name: 'Choose for each topic' })).toHaveCount(0)
  await send({ ...newsFor(max, 'Garden Committee'), tags: ['Seed swaps', 'Volunteering'] })
  await page.reload()
  await unfold(page, 'Choose for each topic')
  await page.getByRole('radiogroup', { name: 'Seed swaps' }).getByRole('radio', { name: 'Each time there is news' }).click()
  await save(page)
  await expect(page.getByText('It is saved')).toBeVisible()
  await expect(page.getByRole('radiogroup', { name: 'Seed swaps' }).getByRole('radio', { name: 'Each time there is news' })).toBeChecked()
  await expect(page.getByRole('radiogroup', { name: 'Volunteering' }).getByRole('radio', { name: 'Like the rest' })).toBeChecked()

  await send({ ...newsFor(max, 'Garden Committee', title), tags: ['Seed swaps'] })
  let link = ''
  await expect(async () => {
    await page.goto('/dev/mailbox')
    // The page has the email in a frame, written out as an attribute.
    link = /\/preferences\/stop\/[0-9a-f-]+/.exec((await page.content()).split(title).slice(1).join(title))?.[0] ?? ''
    expect(link).not.toBe('')
  }).toPass({ timeout: 8_000 })
  // Nobody signs in for that.
  const stranger = await (await browser.newContext()).newPage()
  await stranger.goto(link)
  await stranger.getByRole('button', { name: 'No More About Seed swaps' }).click()
  await expect(stranger.getByRole('heading', { name: 'You get no more of it' })).toBeVisible()
  await page.goto('/preferences')
  await expect(page.getByRole('radiogroup', { name: 'Seed swaps' }).getByRole('radio', { name: 'Not at all' })).toBeChecked()
  await expect(page.getByRole('radiogroup', { name: 'Garden Committee' })).toHaveCount(0)
})

test('lets a member say so without JavaScript', async ({ browser }) => {
  const max = 'max-6@example.com'
  await send(newsFor(max, 'Garden Committee'))
  const page = await signIn(browser, max, 'How you hear from us', { javaScriptEnabled: false })
  await page.getByRole('radiogroup', { name: 'How often would you like to hear from us?' }).getByText('Once a month').click()
  await page.getByRole('radiogroup', { name: 'Garden Committee' }).getByText('Not at all').click()
  await save(page)
  await expect(page.getByText('It is saved')).toBeVisible()
  const chosen = await page.locator('input[type=radio]').evaluateAll((all) => (all as HTMLInputElement[]).filter(({ checked }) => checked).map(({ name, value }) => `${name}=${value}`))
  expect(chosen).toEqual(expect.arrayContaining(['often=Monthly', 'group-0=Never']))
})

test('has whoever looks after the mail ask somebody, and write it down', async ({ browser }) => {
  const rosa = 'rosa-7@example.com'
  await send(newsFor(rosa, 'Garden Committee'))
  const page = await signIn(browser, ANA, 'To do')
  await page.goto('/settings')
  await page.getByRole('checkbox', { name: 'Offer it on paper' }).check()
  await page.getByRole('button', { name: 'Save Digests' }).click()
  await expect(page.getByText('It is saved')).toBeVisible()
  await page.getByRole('link', { name: 'People' }).click()
  await page.getByLabel('Find somebody').fill('rosa')
  await page.getByRole('button', { name: 'Find' }).click()
  await page.goto(`/preferences/people/${rosa}`)
  await expect(page.getByText('Nobody has asked them yet.')).toBeVisible()
  await page.getByRole('radio', { name: 'Each time there is news' }).first().click()
  await page.getByRole('radio', { name: 'On paper' }).click()
  await save(page)
  await expect(page.getByText('It is saved')).toBeVisible()
  await expect(page.getByText(/^Ana wrote this down on /)).toBeVisible()
  // On paper it comes once a month, and the page says so: the first time, and when that is what it was already.
  await expect(page.getByRole('radio', { name: 'Once a month' }).first()).toBeChecked()
  await page.getByRole('radio', { name: 'Once a week' }).first().click()
  await save(page)
  await expect(page.getByRole('radio', { name: 'Once a month' }).first()).toBeChecked()

  await page.getByRole('link', { name: 'Print Their Sheet' }).click()
  await expect(page.getByRole('heading', { name: 'How would you like to hear from us?', level: 1 })).toBeVisible()
  await expect(page.getByText('Now: Once a month')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Garden Committee' })).toBeVisible()

  const theirs = await signIn(browser, rosa, 'How you hear from us')
  await expect(theirs.getByText(/^Ana wrote this down for you on /)).toBeVisible()
  await expect(theirs.getByText(/^Ana looked at this on /)).toBeVisible()
  await expect(theirs.getByRole('radio', { name: 'On paper' })).toBeChecked()
})

test('has what an app says belongs together on one page', async ({ browser }) => {
  const [campaign, tag] = [`Spring planting & more ${RUN}`, `News ${RUN}`]
  const single = await send({ recipient: { account: 'may-10@example.com' }, subject: `Your plot ${RUN}`, html: '<p>Yours.</p>', text: 'Yours.', campaign, tags: [tag, 'Plots'] })
  await send({ recipients: [{ account: 'may-10@example.com' }, { account: 'gone-10@example.com' }], subject: `Planting day ${RUN}`, html: '<p>Come.</p>', text: 'Come.', campaign, tags: [tag] }, 'members', 'mailings')
  const page = await signIn(browser, ANA, 'To do')
  await page.getByRole('link', { name: 'Campaigns and tags' }).click()
  await page.getByRole('link', { name: campaign }).click()
  await expect(page.getByRole('heading', { name: campaign, level: 1 })).toBeVisible()
  await expect(page.getByText('3 emails and letters')).toBeVisible()
  for (const name of [`Planting day ${RUN}`, `Your plot ${RUN}`]) await expect(page.getByRole('link', { name })).toBeVisible()
  await expect(async () => {
    await page.reload()
    await expect(page.getByText('1 not delivered').first()).toBeVisible({ timeout: 1_000 })
  }).toPass()
  await page.goto(`/deliveries/${single}`)
  await page.getByRole('link', { name: tag }).click()
  await expect(page.getByRole('heading', { name: tag, level: 1 })).toBeVisible()
  expect((await page.goto('/campaigns/Nothing%20by%20that%20name'))?.status()).toBe(404)
})

test('stops news from the link in it, with nobody signed in', async ({ browser }) => {
  const luis = 'luis-8@example.com'
  await send(newsFor(luis, 'Garden Committee'))
  const own = await signIn(browser, luis, 'How you hear from us')
  await untilItWaits(own)
  await own.getByRole('radio', { name: 'Each time there is news' }).first().click()
  await save(own)
  await expect(own.getByText('It is saved')).toBeVisible()
  const ana = await signIn(browser, ANA, 'To do')
  const mailbox = await digestTo(ana, luis)
  const attempts = [...mailbox.slice(mailbox.indexOf(`to ${luis}`)).matchAll(/\/preferences\/stop\/([0-9a-f-]{36})/g)].map(([, id]) => id)
  const page = await (await browser.newContext()).newPage()
  // As a mail program has it, which sends whoever opens it on to a page.
  await page.goto(`/api/unsubscribe/${attempts[0]}`)
  await expect(page).toHaveURL(new RegExp(`/preferences/stop/${attempts[0]}$`))
  await expect(page.getByRole('heading', { name: 'Get no more news?' })).toBeVisible()
  await page.getByRole('button', { name: 'Get No More' }).click()
  await expect(page.getByRole('heading', { name: 'You get no more of it' })).toBeVisible()
  await own.goto('/preferences')
  await expect(own.getByRole('radio', { name: 'Only what every member gets' })).toBeChecked()
})

test('fits a phone', async ({ browser }) => {
  const id = await send({ recipient: { account: 'luis-2@example.com' }, method: 'CertifiedMail', subject: 'Notice of a second hearing', html: '<p>Dear Luis,</p>' })
  const many = await send({ recipients: [{ account: 'gone-4@example.com' }], subject: 'A notice of the annual membership meeting', html: '<p>Come.</p>', text: 'Come.', campaign: 'A campaign with a name that is longer than a phone is wide', tags: ['Meetings'] }, 'members', 'mailings')
  const page = await signIn(browser, ANA, 'To do', { viewport: { width: 320, height: 700 } })
  const news = await send(newsFor('luis-2@example.com', 'The Committee for Compost, Water and Everything That Grows'))
  const theirs = '/preferences/people/luis-2@example.com'
  for (const path of ['/', '/sent', '/mailings', '/campaigns', '/campaigns/A%20campaign%20with%20a%20name%20that%20is%20longer%20than%20a%20phone%20is%20wide', '/incoming', '/settings', `/deliveries/${id}`, `/mailings/${many}`, `/deliveries/${news}`, '/preferences', '/preferences/people', theirs, `${theirs}/sheet`, '/preferences/sheet']) {
    await page.goto(path)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), path).toBeLessThanOrEqual(0)
    const past = await page.evaluate(() => [...document.querySelectorAll('main input, main textarea, main button, main iframe')].filter((each) => each.getBoundingClientRect().right > document.documentElement.clientWidth).map((each) => each.outerHTML.slice(0, 80)))
    expect(past, path).toEqual([])
  }
})
