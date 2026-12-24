import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import EntryEditor from './EntryEditor'
import { renderAt } from '../test/render'
import { entry, mockApi, problem, type MockCall } from '../test/fetchMock'
import { saveDraft } from '../lib/drafts'

const ID = '11111111-1111-4111-8111-111111111111'
const routes = [
  { path: '/entries/:id/edit', element: <EntryEditor /> },
  { path: '/entries/:id', element: <div data-testid="view" /> },
]
const tagsRoute = { 'GET /tags': { items: [], next_cursor: null } }
const writes = (calls: MockCall[]) => calls.filter((c) => c.method !== 'GET')

describe('EntryEditor', () => {
  it('creates a new entry on first autosave, then sends minimal patches', async () => {
    const user = userEvent.setup()
    let version = 0
    const { calls } = mockApi({
      ...tagsRoute,
      'GET /entries/:id': () => problem(404, 'not_found'),
      'POST /entries': ({ body }) => ({ status: 201, body: entry({ ...(body as object), version: ++version }) }),
      'PATCH /entries/:id': ({ body }) => ({ body: entry({ title: '', body: 'Dear diary, today', entry_date: '2026-12-01', tags: [], ...(body as object), version: ++version }) }),
    })
    renderAt(`/entries/${ID}/edit?new=1&date=2026-12-01`, routes)
    const body = await screen.findByRole('textbox', { name: 'Write your entry' })
    expect(screen.getByText('Not saved yet')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveAttribute('placeholder', expect.stringMatching(/December 1, 2026/))
    await user.type(body, 'Dear diary')
    await waitFor(() => expect(writes(calls)).toHaveLength(1), { timeout: 3000 })
    const create = writes(calls)[0]
    expect(create.method).toBe('POST')
    expect(create.body).toMatchObject({ id: ID, body: 'Dear diary', entry_date: '2026-12-01', mood: null, tags: [] })
    await screen.findByText(/^Saved/)

    await user.type(body, ', today')
    await user.click(screen.getByRole('radio', { name: 'Great' }))
    await waitFor(() => expect(writes(calls)).toHaveLength(2), { timeout: 3000 })
    const patch = writes(calls)[1]
    expect(patch.method).toBe('PATCH')
    expect(patch.headers['If-Match']).toBe('"1"')
    expect(patch.body).toEqual({ body: 'Dear diary, today', mood: 5 })
    await waitFor(() => expect(localStorage.length).toBe(0))
  })

  it('offers to resolve an edit conflict', async () => {
    const user = userEvent.setup()
    let gets = 0
    mockApi({
      ...tagsRoute,
      'GET /entries/:id': () => ({ body: gets++ === 0 ? entry({ body: 'mine' }) : entry({ body: 'theirs', version: 2 }) }),
      'PATCH /entries/:id': () => problem(412, 'version_conflict', { current_version: 2 }),
    })
    renderAt(`/entries/${ID}/edit`, routes)
    const body = await screen.findByRole('textbox', { name: 'Write your entry' })
    await user.type(body, ' edited')
    expect(await screen.findByRole('alert', {}, { timeout: 3000 })).toHaveTextContent('changed on another device')
    await user.click(screen.getByRole('button', { name: 'Use the other version' }))
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Write your entry' })).toHaveValue('theirs'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('recovers unsaved text left on this device and saves it', async () => {
    saveDraft({ id: ID, fields: { body: 'unsaved words' }, baseVersion: 1, savedAt: Date.now() })
    const { calls } = mockApi({
      ...tagsRoute,
      'GET /entries/:id': entry({ body: 'saved words' }),
      'PATCH /entries/:id': ({ body }) => ({ body: entry({ ...(body as object), version: 2 }) }),
    })
    renderAt(`/entries/${ID}/edit`, routes)
    expect(await screen.findByRole('textbox', { name: 'Write your entry' })).toHaveValue('unsaved words')
    await waitFor(() => expect(writes(calls)[0]?.body).toEqual({ body: 'unsaved words' }), { timeout: 3000 })
  })

  it('asks before restoring a draft based on an older version', async () => {
    const user = userEvent.setup()
    saveDraft({ id: ID, fields: { body: 'old draft' }, baseVersion: 1, savedAt: Date.now() })
    mockApi({ ...tagsRoute, 'GET /entries/:id': entry({ body: 'newer', version: 3 }) })
    renderAt(`/entries/${ID}/edit`, routes)
    expect(await screen.findByRole('textbox', { name: 'Write your entry' })).toHaveValue('newer')
    await user.click(screen.getByRole('button', { name: 'Discard' }))
    expect(localStorage.length).toBe(0)
  })

  it('keeps text and stays put when saving fails offline', async () => {
    const user = userEvent.setup()
    mockApi({ ...tagsRoute, 'GET /entries/:id': entry({ body: '' }) })
    renderAt(`/entries/${ID}/edit`, routes)
    const body = await screen.findByRole('textbox', { name: 'Write your entry' })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    await user.type(body, 'on a plane')
    expect(await screen.findByText(/Offline/, {}, { timeout: 3000 })).toBeInTheDocument()
    expect(localStorage.getItem(`journal:draft:${ID}`)).toContain('on a plane')
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.queryByTestId('view')).not.toBeInTheDocument()
  })

  it('finishes to the entry view after saving', async () => {
    const user = userEvent.setup()
    mockApi({
      ...tagsRoute,
      'GET /entries/:id': entry(),
      'PATCH /entries/:id': ({ body }) => ({ body: entry({ ...(body as object), version: 2 }) }),
    })
    renderAt(`/entries/${ID}/edit`, routes)
    await user.type(await screen.findByRole('textbox', { name: 'Title' }), '!')
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(await screen.findByTestId('view')).toBeInTheDocument()
  })
})
