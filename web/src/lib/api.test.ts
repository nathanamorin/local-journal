import { api, ApiError, newId } from './api'
import { entry, mockApi, problem } from '../test/fetchMock'

describe('api client', () => {
  it('sends If-Match for versioned updates and JSON bodies', async () => {
    const { calls } = mockApi({ 'PATCH /entries/:id': entry({ version: 3 }) })
    await api.updateEntry('abc', { body: 'x' }, 2)
    expect(calls[0].headers['If-Match']).toBe('"2"')
    expect(calls[0].headers['Content-Type']).toBe('application/json')
    expect(calls[0].body).toEqual({ body: 'x' })
  })

  it('builds query strings, omitting empty values', async () => {
    const { calls } = mockApi({ 'GET /entries': { items: [], next_cursor: null } })
    await api.listEntries({ q: 'river walk', starred: false, tag: '', limit: 5 })
    expect(calls[0].url.search).toBe('?q=river+walk&limit=5')
  })

  it('turns problem+json into ApiError with code and field errors', async () => {
    mockApi({
      'POST /entries': () => problem(422, 'validation_failed', { errors: [{ field: 'mood', message: 'must be between 1 and 5' }] }),
      'PATCH /entries/:id': () => problem(412, 'version_conflict', { current_version: 7 }),
    })
    const err = await api.createEntry({ mood: 9 as never }).catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(422)
    expect(err.message).toBe('mood must be between 1 and 5')
    const conflict = await api.updateEntry('x', {}, 1).catch((e) => e)
    expect(conflict.isConflict).toBe(true)
    expect(conflict.problem.current_version).toBe(7)
  })

  it('reports network failures distinctly', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    const err = await api.me().catch((e) => e)
    expect(err.isNetwork).toBe(true)
  })

  it('handles 204 responses', async () => {
    mockApi({ 'DELETE /notes/:id': () => ({ status: 204 }) })
    await expect(api.deleteNote('n1')).resolves.toBeUndefined()
  })

  it('generates v4 UUIDs', () => {
    expect(newId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })
})
