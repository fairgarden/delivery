import { defineConfig, devices } from '@playwright/test'

/**
 * Browser tests, run against a production build with a stand-in for the id
 * service and for an app beside it (e2e/mock-id.ts). Email goes into the mock
 * mailbox, and comes in the way a mail server hands it over. Nothing outside
 * this repository is needed: `pnpm test:e2e`.
 */

const DELIVERY = 'http://localhost:3150'
const MOCK_ID = 'http://localhost:3151'

export default defineConfig({
  testDir: 'e2e',
  workers: 4,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 40_000,
  expect: { timeout: 8_000 },
  use: { baseURL: DELIVERY, trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', testIgnore: /mailbox/, use: { ...devices['Desktop Chrome'] } },
    { name: 'mailbox', testMatch: /mailbox/, dependencies: ['chromium'], use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: [
    {
      command: 'node e2e/mock-id.ts',
      url: `${MOCK_ID}/health`,
      env: { MOCK_ID_PORT: '3151', DELIVERY_URL: DELIVERY },
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'node e2e/serve.ts',
      url: DELIVERY,
      timeout: 300_000,
      reuseExistingServer: !process.env.CI,
      env: {
        // One tenant, so nothing has a tenant in its path.
        FG_TENANT: 'localhost',
        // What it goes by, built in: the id service here would say something else.
        FG_BRAND_DIR: 'e2e/brand',
        FG_DELIVERY_ID_URL: MOCK_ID,
        FG_DELIVERY_URL: DELIVERY,
        FG_DELIVERY_SECRET: 'e2e-session-secret',
        FG_DELIVERY_SERVICE_MEMBERS_URL: `${MOCK_ID}/members`,
        FG_DELIVERY_EMAIL_ADDRESS: '{app}@garden.test',
        FG_DELIVERY_INBOUND: 'smtp',
        FG_DELIVERY_SMTP_LISTEN: '127.0.0.1:3152',
        FG_DELIVERY_DATA_DIR: 'e2e/.data',
        FG_DELIVERY_EMBEDDED_DATABASE_PORT: '54440',
        FG_DELIVERY_EMBEDDED_S3_PORT: '54441',
      },
    },
  ],
})
