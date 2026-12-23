import { test as base, expect, type APIRequestContext, type Page } from '@playwright/test'

// Every test signs in as its own user: the server trusts the SSO header
// (as it would behind oauth2-proxy), so each test gets a fresh, empty
// per-user database and tests can't see each other's data.
export const test = base.extend<{ user: string }>({
  user: async ({}, use, testInfo) => {
    await use(`e2e-${testInfo.project.name}-${testInfo.testId}-${testInfo.retry}`)
  },
  extraHTTPHeaders: async ({ user }, use) => {
    await use({ 'X-Auth-Request-User': user, 'X-Auth-Request-Email': `${user}@example.test` })
  },
})

export { expect }

export function localToday(): string {
  // Matches playwright.config.ts timezoneId.
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date())
}

export async function createEntry(request: APIRequestContext, data: Record<string, unknown>) {
  const res = await request.post('/api/v1/entries', { data })
  expect(res.status()).toBe(201)
  return res.json()
}

export async function createNote(request: APIRequestContext, data: Record<string, unknown>) {
  const res = await request.post('/api/v1/notes', { data })
  expect(res.status()).toBe(201)
  return res.json()
}

export const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1000) < 720
