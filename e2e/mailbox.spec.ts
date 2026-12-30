import { expect, test } from '@playwright/test'

/** After every other test, as it has everybody's digest go: those that wait in one of theirs would wait no longer. */
test('sends the digests from the mailbox, without waiting for the day', async ({ page }) => {
  const [account, title] = ['max-11@example.com', `At once ${Date.now().toString(36)}`]
  const digest = { summary: 'Seeds are in the shed.', url: 'http://localhost:3151/members/news/spring' }
  const spec = { from: { name: 'Garden Committee' }, recipient: { account }, subject: title, html: '<p>Seeds.</p>', text: 'Seeds.', category: 'CanWait', digest }
  expect((await fetch('http://localhost:3151/test/send?by=members&what=deliveries', { method: 'POST', body: JSON.stringify({ spec }) })).status).toBe(201)
  // Nobody has to be signed in, as whoever works on this is reading what would sign them in.
  const send = page.getByRole('button', { name: 'Send the Digests Now' })
  // It sends what is held by then. The news of a moment ago may not be yet, and then the button is there again.
  await expect(async () => {
    await page.goto('/dev/mailbox')
    if (await send.isVisible()) await send.click()
    await expect(page.getByText(`to ${account}`).first()).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 20_000 })
  await expect(send).toHaveCount(0)
})
