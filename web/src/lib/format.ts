import { longDate } from './dates'

export function plural(n: number, one: string, many = one + 's'): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`
}

export function initials(label: string): string {
  const parts = label.replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '?') + (parts[1]?.[0] ?? '')).toUpperCase()
}

export const MOODS = [
  { value: 1, emoji: '😞', label: 'Awful' },
  { value: 2, emoji: '😕', label: 'Bad' },
  { value: 3, emoji: '😐', label: 'Okay' },
  { value: 4, emoji: '🙂', label: 'Good' },
  { value: 5, emoji: '😄', label: 'Great' },
] as const

export function moodInfo(mood: number | null | undefined) {
  if (!mood) return null
  return MOODS[Math.min(5, Math.max(1, Math.round(mood))) - 1]
}

/** Splits a search snippet (matches wrapped in U+0002/U+0003) into parts. */
export function snippetParts(snippet: string): { text: string; match: boolean }[] {
  const parts: { text: string; match: boolean }[] = []
  const re = /\u0002([^\u0003]*)\u0003/g
  let last = 0
  for (const m of snippet.matchAll(re)) {
    if (m.index! > last) parts.push({ text: snippet.slice(last, m.index), match: false })
    parts.push({ text: m[1], match: true })
    last = m.index! + m[0].length
  }
  if (last < snippet.length) parts.push({ text: snippet.slice(last), match: false })
  return parts
}

const PROMPTS = [
  "What's on your mind?",
  'What made today different from yesterday?',
  'What are you grateful for right now?',
  'What did you learn today?',
  'What would make tomorrow great?',
  'Describe a moment from today you want to remember.',
  "What's been taking up most of your attention lately?",
  'What drained you today, and what gave you energy?',
  'Who did you connect with today?',
  "What's something you're looking forward to?",
]

/** A writing prompt that changes daily (stable for a given date). */
export function dailyPrompt(iso: string): string {
  let h = 0
  for (const c of iso) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return PROMPTS[h % PROMPTS.length]
}

/** An entry's title, defaulting to its date ("Wednesday, December 23, 2026"). */
export function entryTitle(e: { title: string; entry_date: string }): string {
  return e.title.trim() || longDate(e.entry_date)
}
