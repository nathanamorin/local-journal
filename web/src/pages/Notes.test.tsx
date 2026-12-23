import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import Notes from './Notes'
import { renderAt } from '../test/render'
import { mockApi, note, problem } from '../test/fetchMock'

const routes = [{ path: '/notes', element: <Notes /> }]

describe('Notes page', () => {
  it('shows pinned notes first and toggles checklist items in place', async () => {
    const user = userEvent.setup()
    const { calls } = mockApi({
      'GET /notes': { items: [note({ id: 'a', title: 'Pinned one', pinned: true }), note({ id: 'b', title: 'Other', body: 'text' })], next_cursor: null },
      'PATCH /notes/:id': ({ body }) => ({ body: note({ id: 'a', title: 'Pinned one', pinned: true, version: 2, ...(body as object) }) }),
    })
    renderAt('/notes', routes)
    const pinned = await screen.findByRole('region', { name: 'Pinned' })
    expect(within(pinned).getByText('Pinned one')).toBeInTheDocument()
    await user.click(within(pinned).getByRole('checkbox'))
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ body: '- [x] milk' }))
    expect(calls.find((c) => c.method === 'PATCH')?.headers['If-Match']).toBe('"1"')
    expect(within(pinned).getByRole('checkbox')).toBeChecked()
  })

  it('adds a note from the composer', async () => {
    const user = userEvent.setup()
    const { calls } = mockApi({
      'GET /notes': { items: [], next_cursor: null },
      'POST /notes': ({ body }) => ({ status: 201, body: note({ id: 'n', ...(body as object) }) }),
    })
    renderAt('/notes', routes)
    expect(await screen.findByText('No current notes')).toBeInTheDocument()
    await user.click(screen.getByRole('textbox', { name: 'New note text' }))
    await user.type(screen.getByRole('textbox', { name: 'New note title' }), 'Plan')
    await user.type(screen.getByRole('textbox', { name: 'New note text' }), 'Pack bags')
    await user.click(screen.getByRole('radio', { name: 'Yellow' }))
    await user.click(screen.getByRole('button', { name: 'Add note' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ title: 'Plan', body: 'Pack bags', color: 'yellow' }))
    expect(await screen.findByText('Pack bags')).toBeInTheDocument()
  })

  it('archives with undo, and rolls back failed updates', async () => {
    const user = userEvent.setup()
    let fail = false
    mockApi({
      'GET /notes': { items: [note({ id: 'a', title: 'Errand' })], next_cursor: null },
      'PATCH /notes/:id': ({ body }) => (fail ? problem(500, 'internal') : { body: note({ id: 'a', title: 'Errand', version: 2, ...(body as object) }) }),
    })
    renderAt('/notes', routes)
    await user.click(await screen.findByRole('button', { name: 'Archive note' }))
    expect(await screen.findByText('Note archived')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText('Errand')).not.toBeInTheDocument())
    fail = true
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(await screen.findByText(/went wrong|failed/i)).toBeInTheDocument()
  })

  it('edits a note in the dialog and saves on Done', async () => {
    const user = userEvent.setup()
    const { calls } = mockApi({
      'GET /notes': { items: [note({ id: 'a', title: 'Old title' })], next_cursor: null },
      'PATCH /notes/:id': ({ body }) => ({ body: note({ id: 'a', version: 2, ...(body as object) }) }),
    })
    renderAt('/notes', routes)
    await user.click(await screen.findByRole('button', { name: 'Edit note Old title' }))
    const title = screen.getByRole('textbox', { name: 'Note title' })
    await user.clear(title)
    await user.type(title, 'New title')
    await user.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ title: 'New title', body: '- [ ] milk', color: 'default' }))
    expect(await screen.findByText('New title')).toBeInTheDocument()
  })
})
