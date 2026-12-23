// Note mutations shared by the Notes page and the journal sidebar. Updates
// are optimistic (the card changes immediately) and reconciled with the
// server's copy; failures roll back and explain themselves in a toast.
import { useCallback } from 'react'
import { api, ApiError } from './api'
import { getCached, invalidate, setCached } from './resource'
import type { Note, NoteInput, NotePatch } from './types'
import { useToast } from '../components/Toast'

export const NOTES_ACTIVE = 'notes:active'
export const NOTES_ARCHIVED = 'notes:archived'

export function sortNotes(notes: Note[]): Note[] {
  return [...notes].sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || b.updated_at.localeCompare(a.updated_at) || b.id.localeCompare(a.id),
  )
}

/** Puts n into the right cached list (active/archived) in sorted position. */
export function upsertNoteLocally(n: Note) {
  for (const [key, archived] of [
    [NOTES_ACTIVE, false],
    [NOTES_ARCHIVED, true],
  ] as const) {
    if (getCached<Note[]>(key) === undefined) continue
    setCached<Note[]>(key, (list = []) => {
      const rest = list.filter((x) => x.id !== n.id)
      return n.archived === archived ? sortNotes([...rest, n]) : rest
    })
  }
}

function removeNoteLocally(id: string) {
  for (const key of [NOTES_ACTIVE, NOTES_ARCHIVED]) {
    if (getCached<Note[]>(key) !== undefined) setCached<Note[]>(key, (list = []) => list.filter((x) => x.id !== id))
  }
}

export function useNoteActions() {
  const toast = useToast()

  const fail = useCallback(
    (e: unknown, fallback: string) => {
      if (e instanceof ApiError && e.isConflict) {
        toast('That note was changed on another device, so it was reloaded.', { tone: 'error' })
      } else {
        toast(e instanceof Error ? e.message : fallback, { tone: 'error' })
      }
      invalidate('notes:', 'stats')
    },
    [toast],
  )

  const update = useCallback(
    async (note: Note, patch: NotePatch): Promise<Note | null> => {
      upsertNoteLocally({ ...note, ...patch, updated_at: patch.pinned !== undefined || patch.archived !== undefined ? note.updated_at : new Date().toISOString() })
      try {
        const saved = await api.updateNote(note.id, patch, note.version)
        upsertNoteLocally(saved)
        if (patch.archived !== undefined) invalidate('stats')
        return saved
      } catch (e) {
        upsertNoteLocally(note)
        fail(e, "Couldn't save the note.")
        return null
      }
    },
    [fail],
  )

  const create = useCallback(
    async (input: NoteInput): Promise<Note | null> => {
      try {
        const saved = await api.createNote(input)
        upsertNoteLocally(saved)
        invalidate('stats')
        return saved
      } catch (e) {
        fail(e, "Couldn't add the note.")
        return null
      }
    },
    [fail],
  )

  const setArchived = useCallback(
    async (note: Note, archived: boolean) => {
      const saved = await update(note, { archived })
      if (!saved) return
      toast(archived ? 'Note archived' : 'Note moved back to current notes', {
        action: { label: 'Undo', onClick: () => void update(saved, { archived: !archived }) },
      })
    },
    [toast, update],
  )

  const remove = useCallback(
    async (note: Note) => {
      removeNoteLocally(note.id)
      try {
        await api.deleteNote(note.id)
        invalidate('stats')
        toast('Note deleted', {
          action: {
            label: 'Undo',
            onClick: () =>
              void create({ id: note.id, title: note.title, body: note.body, color: note.color, pinned: note.pinned, archived: note.archived }),
          },
        })
      } catch (e) {
        upsertNoteLocally(note)
        fail(e, "Couldn't delete the note.")
      }
    },
    [create, fail, toast],
  )

  return { update, create, setArchived, remove }
}
