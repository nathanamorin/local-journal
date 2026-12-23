import { vi } from 'vitest'

export interface MockCall {
  method: string
  path: string
  url: URL
  headers: Record<string, string>
  body: unknown
}

type Handler = (call: MockCall) => { status?: number; body?: unknown; headers?: Record<string, string> } | undefined

/**
 * Stubs global fetch with route handlers keyed by "METHOD /path" (path
 * without the /api/v1 prefix and query). Unmatched requests fail the test.
 */
export function mockApi(routes: Record<string, Handler | object>) {
  const calls: MockCall[] = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), 'http://localhost')
    const method = (init.method || 'GET').toUpperCase()
    const path = url.pathname.replace(/^\/api\/v1/, '')
    const headers = Object.fromEntries(Object.entries((init.headers as Record<string, string>) || {}))
    const call: MockCall = { method, path, url, headers, body: init.body ? JSON.parse(String(init.body)) : undefined }
    calls.push(call)
    const key = Object.keys(routes).find((k) => {
      const [m, p] = k.split(' ')
      if (m !== method) return false
      const re = new RegExp('^' + p.replace(/:[^/]+/g, '[^/]+') + '$')
      return re.test(path)
    })
    if (!key) throw new Error(`unmocked request: ${method} ${path}`)
    const route = routes[key]
    const res = typeof route === 'function' ? (route as Handler)(call) ?? {} : { body: route }
    const status = res.status ?? 200
    return new Response(status === 204 ? null : JSON.stringify(res.body ?? null), {
      status,
      headers: { 'Content-Type': status >= 400 ? 'application/problem+json' : 'application/json', ...res.headers },
    })
  })
  vi.stubGlobal('fetch', fetchMock)
  return { calls, fetchMock }
}

export function entry(over: Record<string, unknown> = {}) {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'A day',
    body: 'Hello world',
    entry_date: '2026-12-20',
    mood: null,
    starred: false,
    tags: [],
    word_count: 2,
    version: 1,
    created_at: '2026-12-20T10:00:00.000000Z',
    updated_at: '2026-12-20T10:00:00.000000Z',
    deleted_at: null,
    ...over,
  }
}

export function note(over: Record<string, unknown> = {}) {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    title: 'Todo',
    body: '- [ ] milk',
    color: 'default',
    pinned: false,
    archived: false,
    version: 1,
    created_at: '2026-12-20T10:00:00.000000Z',
    updated_at: '2026-12-20T10:00:00.000000Z',
    ...over,
  }
}

export const problem = (status: number, code: string, extra: object = {}) => ({
  status,
  body: { type: 'about:blank', title: 'Error', status, code, detail: `failed: ${code}`, ...extra },
})
