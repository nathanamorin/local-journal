// Typed client for the local-journal API (/api/v1). Identity comes from the
// SSO gate in front of the app, so the browser never handles credentials.
import type {
  CalendarDay,
  Entry,
  EntryInput,
  EntryPatch,
  EntryQuery,
  EntrySummary,
  ImportResult,
  Note,
  NoteInput,
  NotePatch,
  Page,
  Problem,
  Stats,
  TagCount,
  User,
} from './types'
import { todayISO } from './dates'

export const API_PREFIX = '/api/v1'

export class ApiError extends Error {
  status: number
  code: string
  problem?: Problem

  constructor(message: string, status: number, code: string, problem?: Problem) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.problem = problem
  }

  get isConflict() {
    return this.code === 'version_conflict'
  }

  /** True when the request never reached the server (offline, DNS, ...). */
  get isNetwork() {
    return this.status === 0
  }
}

interface RequestOptions {
  method?: string
  body?: unknown
  /** Version for optimistic concurrency (sent as If-Match). */
  version?: number
}

async function request<T>(path: string, { method = 'GET', body, version }: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (version !== undefined) headers['If-Match'] = `"${version}"`
  let res: Response
  try {
    res = await fetch(API_PREFIX + path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    })
  } catch {
    throw new ApiError("You're offline or the server can't be reached.", 0, 'network')
  }
  // The SSO gate answers an expired session with a redirect to the login
  // page, which fetch follows to an HTML page on another origin.
  if (res.redirected && !res.url.startsWith(window.location.origin)) {
    throw new ApiError('Your session expired. Reload the page to sign in again.', 401, 'unauthenticated')
  }
  if (res.status === 204) return undefined as T
  const text = await res.text()
  let data: unknown = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = null
    }
  }
  if (!res.ok) {
    const problem = data && typeof data === 'object' && 'code' in data ? (data as Problem) : undefined
    const message =
      problem?.errors?.map((e) => `${e.field} ${e.message}`).join('; ') ||
      problem?.detail ||
      problem?.title ||
      `Request failed (${res.status})`
    throw new ApiError(message, res.status, problem?.code ?? 'error', problem)
  }
  return data as T
}

function qs(params: object): string {
  const sp = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '' || v === false) continue
    sp.set(k, String(v))
  }
  const s = sp.toString()
  return s ? `?${s}` : ''
}

const enc = encodeURIComponent

export const api = {
  me: () => request<User>('/me'),

  listEntries: (q: EntryQuery = {}) => request<Page<EntrySummary>>(`/entries${qs(q)}`),
  getEntry: (id: string) => request<Entry>(`/entries/${enc(id)}`),
  createEntry: (input: EntryInput) => request<Entry>('/entries', { method: 'POST', body: input }),
  updateEntry: (id: string, patch: EntryPatch, version?: number) =>
    request<Entry>(`/entries/${enc(id)}`, { method: 'PATCH', body: patch, version }),
  trashEntry: (id: string) => request<Entry>(`/entries/${enc(id)}`, { method: 'DELETE' }),
  restoreEntry: (id: string) => request<Entry>(`/entries/${enc(id)}/restore`, { method: 'POST' }),
  deleteEntryForever: (id: string) => request<void>(`/entries/${enc(id)}?permanent=true`, { method: 'DELETE' }),
  emptyTrash: () => request<{ deleted: number }>('/trash', { method: 'DELETE' }),

  tags: () => request<Page<TagCount>>('/tags').then((p) => p.items),
  calendar: (from: string, to: string) =>
    request<{ from: string; to: string; days: CalendarDay[] }>(`/calendar${qs({ from, to })}`).then((r) => r.days),
  stats: () => request<Stats>(`/stats${qs({ today: todayISO() })}`),

  getNote: (id: string) => request<Note>(`/notes/${enc(id)}`),
  listNotes: (archived = false, q = '') => request<Page<Note>>(`/notes${qs({ archived, q })}`).then((p) => p.items),
  createNote: (input: NoteInput) => request<Note>('/notes', { method: 'POST', body: input }),
  updateNote: (id: string, patch: NotePatch, version?: number) =>
    request<Note>(`/notes/${enc(id)}`, { method: 'PATCH', body: patch, version }),
  deleteNote: (id: string) => request<void>(`/notes/${enc(id)}`, { method: 'DELETE' }),

  exportUrl: (format: 'json' | 'markdown') => `${API_PREFIX}/export${qs({ format, today: todayISO() })}`,
  importJournal: (data: unknown) => request<ImportResult>('/import', { method: 'POST', body: data }),
}

export function newId(): string {
  const c: Crypto = globalThis.crypto
  if (typeof c.randomUUID === 'function') return c.randomUUID()
  // Fallback for insecure contexts (randomUUID needs HTTPS): RFC 4122 v4.
  const b = c.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
