// Unsaved-edit backup. The editor writes every change here before it's
// sent, and clears it once the server has it, so a crash, a closed tab or a
// dropped connection never loses words. Storage can be unavailable
// (private mode, quota), so every access is best-effort.
import type { EntryPatch } from './types'

export interface Draft {
  id: string
  fields: EntryPatch
  /** Server version the draft was based on (0 = not yet created). */
  baseVersion: number
  savedAt: number
}

const PREFIX = 'journal:draft:'

export function saveDraft(d: Draft) {
  try {
    localStorage.setItem(PREFIX + d.id, JSON.stringify(d))
  } catch {
    /* storage unavailable */
  }
}

export function loadDraft(id: string): Draft | null {
  try {
    const raw = localStorage.getItem(PREFIX + id)
    return raw ? (JSON.parse(raw) as Draft) : null
  } catch {
    return null
  }
}

export function clearDraft(id: string) {
  try {
    localStorage.removeItem(PREFIX + id)
  } catch {
    /* storage unavailable */
  }
}

/** Removes every draft (e.g. when signing out on a shared device). */
export function clearAllDrafts() {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(PREFIX)) localStorage.removeItem(key)
  } catch {
    /* storage unavailable */
  }
}
