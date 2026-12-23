// Small Markdown text utilities used by the editor and note cards.

const TASK_RE = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/

/** Lines that are GFM task-list items, in document order (as line indexes). */
function taskLines(lines: string[]): number[] {
  const out: number[] = []
  let fence = false
  lines.forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence
    else if (!fence && TASK_RE.test(line)) out.push(i)
  })
  return out
}

/** Toggles the n-th task-list checkbox (0-based) in markdown. */
export function toggleTask(markdown: string, n: number, checked?: boolean): string {
  const lines = markdown.split('\n')
  const idx = taskLines(lines)[n]
  if (idx === undefined) return markdown
  lines[idx] = lines[idx].replace(TASK_RE, (_, pre: string, mark: string, post: string) => {
    const next = checked ?? mark === ' '
    return `${pre}${next ? 'x' : ' '}${post}`
  })
  return lines.join('\n')
}

/** Counts done/total task-list items. */
export function taskProgress(markdown: string): { done: number; total: number } {
  const lines = markdown.split('\n')
  const tasks = taskLines(lines)
  const done = tasks.filter((i) => /\[[xX]\]/.test(lines[i])).length
  return { done, total: tasks.length }
}

export function countWords(...parts: string[]): number {
  let n = 0
  for (const p of parts) {
    for (const w of p.split(/\s+/)) if (/[\p{L}\p{N}]/u.test(w)) n++
  }
  return n
}

export interface Selection {
  value: string
  start: number
  end: number
}

/** Wraps the selection in before/after (or inserts a placeholder). */
export function wrapSelection(sel: Selection, before: string, after = before, placeholder = 'text'): Selection {
  const { value, start, end } = sel
  const inner = value.slice(start, end) || placeholder
  const next = value.slice(0, start) + before + inner + after + value.slice(end)
  return { value: next, start: start + before.length, end: start + before.length + inner.length }
}

/** Toggles a line prefix (e.g. "- ", "> ", "## ") on every selected line. */
export function prefixLines(sel: Selection, prefix: string): Selection {
  const { value, start, end } = sel
  const lineStart = value.lastIndexOf('\n', start - 1) + 1
  let lineEnd = value.indexOf('\n', end)
  if (lineEnd === -1) lineEnd = value.length
  const block = value.slice(lineStart, lineEnd)
  const lines = block.split('\n')
  const all = lines.every((l) => l.startsWith(prefix))
  const changed = lines.map((l) => (all ? l.slice(prefix.length) : prefix + l)).join('\n')
  const next = value.slice(0, lineStart) + changed + value.slice(lineEnd)
  const delta = changed.length - block.length
  const firstDelta = all ? -prefix.length : prefix.length
  return {
    value: next,
    start: Math.max(lineStart, start + firstDelta),
    end: Math.max(lineStart, end + delta),
  }
}

/** Toggles the task-list checkbox on a given 0-based line, if there is one. */
export function toggleTaskAtLine(markdown: string, line: number, checked?: boolean): string {
  const lines = markdown.split('\n')
  const n = taskLines(lines).indexOf(line)
  return n === -1 ? markdown : toggleTask(markdown, n, checked)
}
