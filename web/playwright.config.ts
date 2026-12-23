import { defineConfig, devices } from '@playwright/test'

// End-to-end tests run against the real Go server (with the built UI
// embedded) and a throwaway data directory. Each test signs in as its own
// user by sending the SSO identity header (see e2e/fixtures.ts), so every
// test starts with an empty journal and tests can run in parallel.
const port = Number(process.env.E2E_PORT || 4317)

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // The production build registers a service worker; keep tests deterministic.
    serviceWorkers: 'block',
    timezoneId: 'America/Chicago',
    locale: 'en-US',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1360, height: 900 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'rm -rf ../.e2e-data && cd .. && go run ./cmd/server',
    url: `http://127.0.0.1:${port}/healthz`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    env: {
      JOURNAL_ADDR: `127.0.0.1:${port}`,
      JOURNAL_DATA_DIR: '.e2e-data',
      JOURNAL_LOG_LEVEL: 'warn',
    },
  },
})
