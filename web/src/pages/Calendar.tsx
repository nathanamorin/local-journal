import { useMemo, useRef, type KeyboardEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api } from '../lib/api'
import { useResource } from '../lib/resource'
import type { CalendarDay } from '../lib/types'
import { addDays, addMonths, isValidISODate, longDate, monthEnd, monthGrid, monthLabel, monthStart, parseISODate, todayISO, weekdayLabels } from '../lib/dates'
import { moodInfo, plural } from '../lib/format'
import { EntryCard } from '../components/EntryCard'
import { Icon } from '../components/Icon'
import { EmptyState, ErrorState, SkeletonList } from '../components/ui'

function intensity(count: number, words: number) {
  if (count === 0) return 0
  if (words >= 600 || count >= 3) return 3
  if (words >= 200 || count >= 2) return 2
  return 1
}

function DayEntries({ day }: { day: string }) {
  const { data, error, loading, reload } = useResource(`entries:list:day:${day}`, () => api.listEntries({ from: day, to: day, limit: 50 }))
  return (
    <section className="day-panel" aria-labelledby="day-heading">
      <div className="day-panel-head">
        <h2 id="day-heading">{longDate(day)}</h2>
        <Link to={`/entries/new?date=${day}`} className="btn btn-secondary btn-sm">
          <Icon name="plus" size={16} /> Write for this day
        </Link>
      </div>
      {loading ? (
        <SkeletonList rows={1} />
      ) : error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : data && data.items.length > 0 ? (
        <div className="timeline-entries">
          {data.items.map((e) => (
            <EntryCard key={e.id} entry={e} />
          ))}
        </div>
      ) : (
        <p className="muted day-none">No entries on this day.</p>
      )}
    </section>
  )
}

export default function CalendarPage() {
  const [params, setParams] = useSearchParams()
  const today = todayISO()
  const monthParam = params.get('month')
  const month = monthParam && /^\d{4}-\d{2}$/.test(monthParam) ? `${monthParam}-01` : monthStart(today)
  const dayParam = params.get('day')
  const selected = dayParam && isValidISODate(dayParam) ? dayParam : month === monthStart(today) ? today : null
  const gridRef = useRef<HTMLDivElement>(null)

  const from = monthStart(month)
  const to = monthEnd(month)
  const cal = useResource(`calendar:${from}`, () => api.calendar(from, to))
  const { data: stats } = useResource('stats', api.stats)

  const byDate = useMemo(() => new Map((cal.data ?? []).map((d) => [d.date, d] as [string, CalendarDay])), [cal.data])
  const weeks = monthGrid(month)
  const monthTotals = (cal.data ?? []).reduce((acc, d) => ({ entries: acc.entries + d.count, words: acc.words + d.words }), { entries: 0, words: 0 })

  const go = (m: string, day?: string | null) => {
    const next = new URLSearchParams()
    next.set('month', m.slice(0, 7))
    if (day) next.set('day', day)
    setParams(next, { replace: true })
  }

  // Arrow keys move between days (crossing months), like a date picker.
  const onGridKey = (e: KeyboardEvent) => {
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]
    if (!delta || !selected) return
    e.preventDefault()
    const next = addDays(selected, delta)
    go(monthStart(next), next)
    requestAnimationFrame(() => gridRef.current?.querySelector<HTMLButtonElement>(`[data-date="${next}"]`)?.focus())
  }

  return (
    <div className="page calendar-page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Calendar</p>
          <h1>{monthLabel(month)}</h1>
        </div>
        <div className="month-nav">
          <button type="button" className="icon-button" aria-label="Previous month" onClick={() => go(addMonths(month, -1))}>
            <Icon name="chevronLeft" />
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => go(today, today)} disabled={month === monthStart(today) && selected === today}>
            Today
          </button>
          <button type="button" className="icon-button" aria-label="Next month" onClick={() => go(addMonths(month, 1))}>
            <Icon name="chevronRight" />
          </button>
        </div>
      </header>

      {stats && stats.total_entries > 0 && (
        <div className="stat-row" aria-label="Statistics">
          <div className="stat-tile">
            <span className="stat-value">
              <Icon name="flame" size={18} className="stat-flame" /> {stats.current_streak}
            </span>
            <span className="stat-label">current streak</span>
          </div>
          <div className="stat-tile">
            <span className="stat-value">{stats.longest_streak}</span>
            <span className="stat-label">longest streak</span>
          </div>
          <div className="stat-tile">
            <span className="stat-value">{monthTotals.entries}</span>
            <span className="stat-label">entries this month</span>
          </div>
          <div className="stat-tile">
            <span className="stat-value">{stats.days_journaled.toLocaleString()}</span>
            <span className="stat-label">days journaled</span>
          </div>
        </div>
      )}

      <div className="calendar-layout">
        <div className="month-card">
          {cal.error ? (
            <ErrorState error={cal.error} onRetry={cal.reload} />
          ) : (
            <div className="month-grid" role="grid" aria-label={monthLabel(month)} ref={gridRef} onKeyDown={onGridKey}>
              <div className="month-row month-weekdays" role="row">
                {weekdayLabels().map((w) => (
                  <span key={w} role="columnheader" className="weekday">
                    {w}
                  </span>
                ))}
              </div>
              {weeks.map((week, i) => (
                <div key={i} className="month-row" role="row">
                  {week.map((day, j) => {
                    if (!day) return <span key={j} role="gridcell" className="day-cell day-empty" />
                    const info = byDate.get(day)
                    const level = info ? intensity(info.count, info.words) : 0
                    const mood = moodInfo(info?.mood)
                    const isSel = day === selected
                    const label = `${longDate(day)}${info ? `, ${plural(info.count, 'entry', 'entries')}` : ', no entries'}`
                    return (
                      <span key={day} role="gridcell" aria-selected={isSel}>
                        <button
                          type="button"
                          data-date={day}
                          className={`day-cell level-${level} ${day === today ? 'is-today' : ''} ${isSel ? 'is-selected' : ''} ${day > today ? 'is-future' : ''}`}
                          aria-label={label}
                          aria-current={day === today ? 'date' : undefined}
                          tabIndex={isSel || (!selected && day === from) ? 0 : -1}
                          onClick={() => go(month, day)}
                        >
                          <span className="day-number">{parseISODate(day).getDate()}</span>
                          {mood ? (
                            <span className="day-mood" aria-hidden="true">
                              {mood.emoji}
                            </span>
                          ) : info ? (
                            <span className="day-dot" aria-hidden="true" />
                          ) : null}
                        </button>
                      </span>
                    )
                  })}
                </div>
              ))}
            </div>
          )}
          {cal.data && cal.data.length === 0 && !cal.loading && (
            <p className="muted month-empty">No entries in {monthLabel(month)}.</p>
          )}
        </div>
        <div className="calendar-side">
          {selected ? (
            <DayEntries day={selected} />
          ) : (
            <EmptyState icon="calendar" title="Pick a day">
              Choose a day to see what you wrote.
            </EmptyState>
          )}
        </div>
      </div>
    </div>
  )
}
