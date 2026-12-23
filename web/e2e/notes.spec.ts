import { test, expect, createNote } from './fixtures'

test('current notes: add, check off, pin, archive and delete', async ({ page }) => {
  await page.goto('/notes')
  await expect(page.getByText('No current notes')).toBeVisible()

  await page.getByRole('textbox', { name: 'New note text' }).click()
  await page.getByRole('textbox', { name: 'New note title' }).fill('Weekend')
  await page.getByRole('textbox', { name: 'New note text' }).fill('- [ ] hardware store\n- [ ] call Sam')
  await page.getByRole('button', { name: 'Add note' }).click()
  const card = page.getByRole('article', { name: 'Weekend' })
  await expect(card).toBeVisible()

  await card.getByRole('checkbox').first().check()
  await expect(card.getByText('1/2')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('article', { name: 'Weekend' }).getByRole('checkbox').first()).toBeChecked()

  await page.getByRole('textbox', { name: 'New note text' }).fill('Second note')
  await page.getByRole('button', { name: 'Add note' }).click()
  await page.getByRole('article', { name: 'Weekend' }).getByRole('button', { name: 'Pin note' }).click()
  await expect(page.getByRole('region', { name: 'Pinned' }).getByRole('article', { name: 'Weekend' })).toBeVisible()

  await page.getByRole('article', { name: 'Weekend' }).getByRole('button', { name: 'Archive note' }).click()
  await expect(page.getByText('Note archived')).toBeVisible()
  await expect(page.getByRole('article', { name: 'Weekend' })).toHaveCount(0)
  await page.getByRole('radio', { name: 'Archived' }).click()
  await expect(page.getByRole('article', { name: 'Weekend' })).toBeVisible()

  await page.getByRole('button', { name: 'Edit note Weekend' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete note' }).click()
  await expect(page.getByText('Note deleted')).toBeVisible()
  await expect(page.getByText('No archived notes')).toBeVisible()
})

test('notes show on the journal home and can become an entry', async ({ page, request }) => {
  await createNote(request, { title: 'Idea', body: 'A garden by the fence', pinned: true })
  await page.goto('/')
  const side = page.getByRole('region', { name: 'Current notes' })
  await expect(side.getByText('A garden by the fence')).toBeVisible()
  await side.getByRole('textbox', { name: 'Quick note' }).fill('Renew passport')
  await side.getByRole('textbox', { name: 'Quick note' }).press('Enter')
  await expect(side.getByText('Renew passport')).toBeVisible()

  await side.getByRole('button', { name: 'Edit note Idea' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Copy to a journal entry' }).click()
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Idea')
  await expect(page.getByRole('textbox', { name: 'Write your entry' })).toHaveValue('A garden by the fence')
  await expect(page.getByRole('status').filter({ hasText: /^Saved/ })).toBeVisible()
})
