import { test, expect, createEntry, isMobile, localToday } from './fixtures'

test('write an entry with autosave, then find it again', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Your journal is empty')).toBeVisible()
  if (isMobile(page)) await page.getByRole('link', { name: 'New entry' }).last().click()
  else await page.getByRole('banner').getByRole('link', { name: 'New entry' }).click()

  await expect(page).toHaveURL(/\/entries\/[0-9a-f-]+\/edit/)
  await page.getByRole('textbox', { name: 'Title' }).fill('Lighthouse trip')
  await page.getByRole('textbox', { name: 'Write your entry' }).fill('Walked to the **lighthouse** at dawn.\n\n- [ ] print photos')
  await page.getByRole('radio', { name: 'Great' }).click()
  await page.getByLabel('Add tag').fill('travel')
  await page.getByLabel('Add tag').press('Enter')
  await expect(page.getByRole('status').filter({ hasText: /^Saved/ })).toBeVisible()

  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByRole('heading', { name: 'Lighthouse trip' })).toBeVisible()
  await expect(page.locator('.entry-body strong')).toHaveText('lighthouse')
  await expect(page.getByText('Great')).toBeVisible()

  // Survives a reload (it's really on the server).
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Lighthouse trip' })).toBeVisible()

  // Checklist items can be ticked from the reading view.
  await page.getByRole('checkbox', { name: 'print photos' }).check()
  await expect(page.getByRole('checkbox', { name: 'print photos' })).toBeChecked()
  await expect.poll(async () => (await (await page.request.get(page.url().replace('/entries/', '/api/v1/entries/'))).json()).body).toContain('- [x] print photos')
  await page.reload()
  await expect(page.getByRole('checkbox', { name: 'print photos' })).toBeChecked()

  await page.goto('/')
  await expect(page.getByRole('link', { name: /Lighthouse trip/ })).toBeVisible()
  await page.getByRole('searchbox', { name: 'Search your journal' }).fill('lightho')
  await expect(page.locator('mark', { hasText: 'lighthouse' })).toBeVisible()
  await expect(page).toHaveURL(/q=lightho/)
  await page.getByRole('searchbox', { name: 'Search your journal' }).fill('zebra')
  await expect(page.getByText('No matching entries')).toBeVisible()
})

test('star, filter by tag, and edit an existing entry', async ({ page, request }) => {
  const e = await createEntry(request, { title: 'Quarterly planning', body: 'Goals for Q1', tags: ['work'], entry_date: localToday() })
  await createEntry(request, { title: 'Pottery class', body: 'Made a bowl', tags: ['hobby'] })
  await page.goto(`/entries/${e.id}`)
  await page.getByRole('button', { name: 'Star' }).click()
  await expect(page.getByRole('button', { name: 'Unstar' })).toBeVisible()

  await page.goto('/')
  await page.getByRole('button', { name: 'Starred' }).click()
  await expect(page.getByRole('link', { name: /Quarterly planning/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /Pottery class/ })).toHaveCount(0)
  await page.getByRole('button', { name: 'Starred' }).click()
  await page.getByRole('button', { name: '#hobby' }).click()
  await expect(page.getByRole('link', { name: /Pottery class/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /Quarterly planning/ })).toHaveCount(0)

  await page.goto(`/entries/${e.id}/edit`)
  await page.getByRole('textbox', { name: 'Write your entry' }).fill('Goals for Q1: ship the journal')
  await expect(page.getByRole('status').filter({ hasText: /^Saved/ })).toBeVisible()
  const saved = await (await request.get(`/api/v1/entries/${e.id}`)).json()
  expect(saved.body).toBe('Goals for Q1: ship the journal')
  expect(saved.starred).toBe(true)
})

test('untitled entries are titled by their date', async ({ page, request }) => {
  const e = await createEntry(request, { entry_date: '2026-03-14', body: 'No title today' })
  await page.goto(`/entries/${e.id}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Saturday, March 14, 2026')
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Saturday, March 14, 2026' })).toBeVisible()
  await page.goto(`/entries/${e.id}/edit`)
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveAttribute('placeholder', 'Saturday, March 14, 2026')
})

test('trash with undo, then restore from settings', async ({ page, request }) => {
  const e = await createEntry(request, { title: 'Throwaway thought', body: 'not sure about this' })
  await page.goto(`/entries/${e.id}`)
  await page.getByRole('button', { name: 'Move to trash' }).click()
  await expect(page.getByText('Moved to trash')).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('heading', { name: 'Throwaway thought' })).toBeVisible()

  await page.getByRole('button', { name: 'Move to trash' }).click()
  await page.goto('/settings')
  const trash = page.getByRole('region', { name: 'Trash' })
  await expect(trash.getByText('Throwaway thought')).toBeVisible()
  await trash.getByRole('button', { name: 'Restore' }).click()
  await expect(trash.getByText('The trash is empty.')).toBeVisible()
  await page.goto('/')
  await expect(page.getByRole('link', { name: /Throwaway thought/ })).toBeVisible()
})

test('resolves an edit conflict from another device', async ({ page, request }) => {
  const e = await createEntry(request, { body: 'original' })
  await page.goto(`/entries/${e.id}/edit`)
  await expect(page.getByRole('textbox', { name: 'Write your entry' })).toHaveValue('original')

  // Another device saves first.
  const other = await request.patch(`/api/v1/entries/${e.id}`, { data: { body: 'from my phone' }, headers: { 'If-Match': '"1"' } })
  expect(other.status()).toBe(200)

  await page.getByRole('textbox', { name: 'Write your entry' }).fill('from my laptop')
  await expect(page.getByRole('alert')).toContainText('changed on another device')
  await page.getByRole('button', { name: 'Keep mine' }).click()
  await expect(page.getByRole('status').filter({ hasText: /^Saved/ })).toBeVisible()
  const saved = await (await request.get(`/api/v1/entries/${e.id}`)).json()
  expect(saved.body).toBe('from my laptop')
  expect(saved.version).toBe(3)
})

test('keeps writing offline and syncs when back online', async ({ page, context, request }) => {
  const e = await createEntry(request, { body: '' })
  await page.goto(`/entries/${e.id}/edit`)
  await expect(page.getByRole('textbox', { name: 'Write your entry' })).toBeVisible()
  await context.setOffline(true)
  await page.getByRole('textbox', { name: 'Write your entry' }).fill('Written on the train')
  await expect(page.getByText('Offline · kept on this device')).toBeVisible()
  await expect(page.getByText(/You're offline/)).toBeVisible()
  await context.setOffline(false)
  await expect(page.getByRole('status').filter({ hasText: /^Saved/ })).toBeVisible()
  const saved = await (await request.get(`/api/v1/entries/${e.id}`)).json()
  expect(saved.body).toBe('Written on the train')
})
