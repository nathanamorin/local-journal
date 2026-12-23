// Calendar-date helpers. Entry dates are plain YYYY-MM-DD strings in the
// user's local time zone; they're parsed as local dates (never UTC) so a
// date never shifts by a day.

const pad = (n: number) => String(n).padStart(2, '0')

export function toISODate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function todayISO(now = new Date()): string {
  return toISODate(now)
}

export function parseISODate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function addDays(iso: string, n: number): string {
  const d = parseISODate(iso)
  d.setDate(d.getDate() + n)
  return toISODate(d)
}

export function isValidISODate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  return toISODate(parseISODate(s)) === s
}

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, opts)

/** "Tuesday, December 23, 2026" */
export function longDate(iso: string): string {
  return fmt({ weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(parseISODate(iso))
}

/** "Tue, Dec 23" (year added when not the current year) */
export function shortDate(iso: string, now = new Date()): string {
  const d = parseISODate(iso)
  const sameYear = d.getFullYear() === now.getFullYear()
  return fmt({ weekday: 'short', month: 'short', day: 'numeric', year: sameYear ? undefined : 'numeric' }).format(d)
}

/** "December 2026" */
export function monthLabel(iso: string): string {
  return fmt({ month: 'long', year: 'numeric' }).format(parseISODate(iso))
}

export function weekdayShort(iso: string): string {
  return fmt({ weekday: 'short' }).format(parseISODate(iso))
}

/** "Today", "Yesterday", or a short date. */
export function relativeDay(iso: string, now = new Date()): string {
  const today = todayISO(now)
  if (iso === today) return 'Today'
  if (iso === addDays(today, -1)) return 'Yesterday'
  if (iso === addDays(today, 1)) return 'Tomorrow'
  return shortDate(iso, now)
}

/** Human time for an RFC 3339 timestamp: "2:31 PM" today, else "Dec 3". */
export function timeOrDate(ts: string, now = new Date()): string {
  const d = new Date(ts)
  if (toISODate(d) === todayISO(now)) return fmt({ hour: 'numeric', minute: '2-digit' }).format(d)
  return fmt({ month: 'short', day: 'numeric', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' }).format(d)
}

export function timeOfDayGreeting(now = new Date()): string {
  const h = now.getHours()
  if (h < 5) return 'Good night'
  if (h < 12) return 'Good morning'
  if (h < 18) return 'Good afternoon'
  return 'Good evening'
}

export function monthStart(iso: string): string {
  return iso.slice(0, 8) + '01'
}

export function monthEnd(iso: string): string {
  const d = parseISODate(monthStart(iso))
  return toISODate(new Date(d.getFullYear(), d.getMonth() + 1, 0))
}

export function addMonths(iso: string, n: number): string {
  const d = parseISODate(monthStart(iso))
  return toISODate(new Date(d.getFullYear(), d.getMonth() + n, 1))
}

/**
 * The weeks to show for a month view: full weeks (Sunday first by
 * default) covering the month, with null for days outside it.
 */
export function monthGrid(iso: string, weekStartsOn = 0): (string | null)[][] {
  const first = parseISODate(monthStart(iso))
  const last = parseISODate(monthEnd(iso))
  const lead = (first.getDay() - weekStartsOn + 7) % 7
  const cells: (string | null)[] = Array(lead).fill(null)
  for (let d = 1; d <= last.getDate(); d++) {
    cells.push(toISODate(new Date(first.getFullYear(), first.getMonth(), d)))
  }
  while (cells.length % 7 !== 0) cells.push(null)
  const weeks: (string | null)[][] = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
  return weeks
}

export function weekdayLabels(weekStartsOn = 0): string[] {
  // 2023-01-01 was a Sunday.
  return Array.from({ length: 7 }, (_, i) => fmt({ weekday: 'short' }).format(new Date(2023, 0, 1 + ((i + weekStartsOn) % 7))))
}
