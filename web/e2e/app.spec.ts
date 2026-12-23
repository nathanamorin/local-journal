import AxeBuilder from '@axe-core/playwright'
import { test, expect, createEntry, createNote, isMobile } from './fixtures'

test('navigation works on desktop and phone layouts', async ({ page }) => {
  await page.goto('/')
  const nav = isMobile(page) ? page.locator('.tabbar') : page.locator('.topnav')
  await expect(nav).toBeVisible()
  await nav.getByRole('link', { name: 'Calendar' }).click()
  await expect(page).toHaveURL(/\/calendar$/)
  await expect(page.getByRole('grid')).toBeVisible()
  await nav.getByRole('link', { name: 'Notes' }).click()
  await expect(page.getByRole('heading', { name: "What's going on now" })).toBeVisible()
  if (isMobile(page)) {
    await nav.getByRole('link', { name: 'Settings' }).click()
  } else {
    await page.getByRole('link', { name: 'Settings' }).click()
  }
  await expect(page.getByRole('heading', { name: 'Your journal' })).toBeVisible()
  // No horizontal scrolling at any size.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
})

test('keyboard shortcuts', async ({ page }) => {
  test.skip(isMobile(page), 'no hardware keyboard on phones')
  await page.goto('/')
  await page.locator('body').press('/')
  await expect(page.getByRole('searchbox', { name: 'Search your journal' })).toBeFocused()
  await page.keyboard.press('Escape')
  await page.locator('h1').click()
  await page.keyboard.press('n')
  await expect(page).toHaveURL(/\/edit\?new=1/)
})

test('unknown pages and entries show friendly errors', async ({ page }) => {
  await page.goto('/nope')
  await expect(page.getByText('Page not found')).toBeVisible()
  await page.goto('/entries/00000000-0000-4000-8000-000000000000')
  await expect(page.getByText('Entry not found')).toBeVisible()
})

test('the API refuses requests without an SSO identity', async ({ baseURL }) => {
  // Plain fetch: Playwright's request contexts would add the test user's header.
  const res = await fetch(`${baseURL}/api/v1/entries`)
  expect(res.status).toBe(401)
  expect((await res.json()).code).toBe('unauthenticated')
  expect((await fetch(`${baseURL}/healthz`)).ok).toBe(true)
})

test('PWA manifest and service worker are served', async ({ request }) => {
  const manifest = await request.get('/manifest.webmanifest')
  expect(manifest.headers()['content-type']).toContain('application/manifest+json')
  expect((await manifest.json()).display).toBe('standalone')
  const sw = await request.get('/sw.js')
  expect(sw.ok()).toBe(true)
  expect(await sw.text()).toMatch(/const PRECACHE = \["\/"/)
})

for (const [name, path] of [
  ['journal', '/'],
  ['calendar', '/calendar'],
  ['notes', '/notes'],
  ['settings', '/settings'],
  ['entry', 'ENTRY'],
  ['editor', 'EDITOR'],
] as const) {
  test(`no serious accessibility violations: ${name}`, async ({ page, request }) => {
    const e = await createEntry(request, { title: 'Accessible', body: '- [ ] task\n\nSome **text**', tags: ['a11y'], mood: 3 })
    await createNote(request, { title: 'Note', body: '- [x] done', color: 'yellow', pinned: true })
    await page.goto(path === 'ENTRY' ? `/entries/${e.id}` : path === 'EDITOR' ? `/entries/${e.id}/edit` : path)
    await page.waitForLoadState('networkidle')
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
    const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
    expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([])
  })
}
