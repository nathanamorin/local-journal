export type Mood = 1 | 2 | 3 | 4 | 5

export interface EntryMeta {
  id: string
  title: string
  entry_date: string
  mood: Mood | null
  starred: boolean
  tags: string[]
  word_count: number
  version: number
  created_at: string
  updated_at: string
  deleted_at: string | null
}

export interface Entry extends EntryMeta {
  body: string
}

export interface EntrySummary extends EntryMeta {
  excerpt: string
  snippet?: string
}

export interface EntryInput {
  id?: string
  title?: string
  body?: string
  entry_date?: string
  mood?: Mood | null
  starred?: boolean
  tags?: string[]
}

export type EntryPatch = Partial<Pick<Entry, 'title' | 'body' | 'entry_date' | 'mood' | 'starred' | 'tags'>>

export interface Page<T> {
  items: T[]
  next_cursor: string | null
}

export interface EntryQuery {
  q?: string
  tag?: string
  starred?: boolean
  from?: string
  to?: string
  month_day?: string
  trashed?: boolean
  limit?: number
  cursor?: string
}

export const NOTE_COLORS = ['default', 'yellow', 'green', 'blue', 'purple', 'pink', 'orange'] as const
export type NoteColor = (typeof NOTE_COLORS)[number]

export interface Note {
  id: string
  title: string
  body: string
  color: NoteColor
  pinned: boolean
  archived: boolean
  version: number
  created_at: string
  updated_at: string
}

export type NoteInput = Partial<Pick<Note, 'id' | 'title' | 'body' | 'color' | 'pinned' | 'archived'>>
export type NotePatch = Partial<Pick<Note, 'title' | 'body' | 'color' | 'pinned' | 'archived'>>

export interface TagCount {
  tag: string
  count: number
}

export interface CalendarDay {
  date: string
  count: number
  words: number
  mood: number | null
}

export interface Stats {
  total_entries: number
  total_words: number
  days_journaled: number
  current_streak: number
  longest_streak: number
  entries_this_month: number
  first_entry_date: string | null
  active_notes: number
}

export interface User {
  user_id: string
  email?: string
  name?: string
  username?: string
  picture?: string
}

export interface ImportResult {
  entries_imported: number
  notes_imported: number
  skipped: number
}

export interface FieldError {
  field: string
  message: string
}

export interface Problem {
  type: string
  title: string
  status: number
  detail?: string
  code: string
  errors?: FieldError[]
  current_version?: number
}
