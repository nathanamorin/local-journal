import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Journal } from './Journal'
import { renderAt } from '../test/render'
import { entry, mockApi, note } from '../test/fetchMock'

const stats = { total_entries: 2, total_words: 10, days_journaled: 2, current_streak: 2, longest_streak: 2, entries_this_month: 2, first_entry_date: '2026-12-01', active_notes: 1 }

function setup(extra = {}) {
  return mockApi({
    'GET /me': { user_id: 'u1', name: 'Ada Lovelace' },
    'GET /tags': { items: [{ tag: 'work', count: 1 }], next_cursor: null },
    'GET /stats': stats,
    'GET /notes': { items: [note({ title: 'Groceries' })], next_cursor: null },
    'GET /entries': ({ url }) => {
      const q = url.searchParams.get('q')
      if (url.searchParams.get('month_day')) return { body: { items: [], next_cursor: null } }
      if (url.searchParams.get('from')) return { body: { items: [], next_cursor: null } }
      if (q === 'river') return { body: { items: [{ ...entry({ id: 'e2', title: 'River walk' }), excerpt: '', snippet: 'the \u0002river\u0003' }], next_cursor: null } }
      if (url.searchParams.get('cursor')) return { body: { items: [{ ...entry({ id: 'e3', title: 'Older', entry_date: '2026-11-02' }), excerpt: 'old' }], next_cursor: null } }
      return { body: { items: [{ ...entry({ id: 'e1', title: 'First day' }), excerpt: 'Hello' }], next_cursor: 'c1' } }
    },
    ...extra,
  })
}

describe('Journal page', () => {
  it('greets the user and lists entries grouped by month, with sidebar notes', async () => {
    setup()
    renderAt('/', [{ path: '/', element: <Journal /> }])
    expect(await screen.findByText('First day')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(', Ada')
    expect(screen.getByRole('heading', { name: 'December 2026' })).toBeInTheDocument()
    expect(await screen.findByText('Groceries')).toBeInTheDocument()
    expect(await screen.findByText('day streak')).toBeInTheDocument()
  })

  it('loads older entries on demand', async () => {
    const user = userEvent.setup()
    setup()
    renderAt('/', [{ path: '/', element: <Journal /> }])
    await user.click(await screen.findByRole('button', { name: 'Load older entries' }))
    expect(await screen.findByText('Older')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'November 2026' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Load older entries' })).not.toBeInTheDocument()
  })

  it('searches with highlighted snippets', async () => {
    const user = userEvent.setup()
    const { calls } = setup()
    renderAt('/', [{ path: '/', element: <Journal /> }])
    await user.type(screen.getByRole('searchbox', { name: 'Search your journal' }), 'river')
    expect(await screen.findByText('River walk')).toBeInTheDocument()
    expect(screen.getByText('river', { selector: 'mark' })).toBeInTheDocument()
    expect(calls.some((c) => c.url.searchParams.get('q') === 'river')).toBe(true)
  })

  it('adds a quick note from the sidebar', async () => {
    const user = userEvent.setup()
    const { calls } = setup({ 'POST /notes': ({ body }: { body: { body: string } }) => ({ status: 201, body: note({ id: 'n2', title: '', body: body.body }) }) })
    renderAt('/', [{ path: '/', element: <Journal /> }])
    await user.type(await screen.findByRole('textbox', { name: 'Quick note' }), 'Buy stamps{Enter}')
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ body: 'Buy stamps' }))
    const side = screen.getByRole('region', { name: 'Current notes' })
    expect(await within(side).findByText('Buy stamps')).toBeInTheDocument()
  })

  it('shows an inviting empty state', async () => {
    setup({ 'GET /entries': { items: [], next_cursor: null }, 'GET /stats': { ...stats, total_entries: 0 } })
    renderAt('/', [{ path: '/', element: <Journal /> }])
    expect(await screen.findByText('Your journal is empty')).toBeInTheDocument()
  })
})
