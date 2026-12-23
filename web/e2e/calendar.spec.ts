import { test, expect, createEntry, localToday } from './fixtures'

test('calendar shows journaled days and opens a day', async ({ page, request }) => {
  const today = localToday()
  const day = `${today.slice(0, 8)}01` === today ? today : `${today.slice(0, 8)}01`
  await createEntry(request, { entry_date: day, title: 'Start of the month', body: 'Fresh start', mood: 4 })
  await createEntry(request, { entry_date: day, title: 'Second thought', body: 'More' })

  await page.goto('/calendar')
  const cell = page.locator(`[data-date="${day}"]`)
  await expect(cell).toHaveAttribute('aria-label', /2 entries/)
  await cell.click()
  await expect(page).toHaveURL(new RegExp(`day=${day}`))
  const panel = page.getByRole('region', { name: /, \d{4}$/ })
  await expect(panel.getByText('Start of the month')).toBeVisible()
  await expect(panel.getByText('Second thought')).toBeVisible()
  await expect(page.getByText('current streak')).toBeVisible()

  await page.getByRole('link', { name: 'Write for this day' }).click()
  await expect(page.getByRole('textbox', { name: 'Write your entry' })).toBeVisible()
  await expect(page.getByLabel('Entry date')).toHaveValue(day)

  await page.goto('/calendar')
  await page.getByRole('button', { name: 'Previous month' }).click()
  await expect(page.locator(`[data-date="${day}"]`)).toHaveCount(0)
})
