import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api } from '../lib/api'
import { invalidate, useResource } from '../lib/resource'
import type { EntryQuery, EntrySummary, Note } from '../lib/types'
import { longDate, monthLabel, timeOfDayGreeting, todayISO } from '../lib/dates'
import { dailyPrompt, plural } from '../lib/format'
import { useHotkey } from '../lib/hotkeys'
import { NOTES_ACTIVE, useNoteActions } from '../lib/noteActions'
import { EntryCard } from '../components/EntryCard'
import { Icon } from '../components/Icon'
import { NoteCard } from '../components/NoteCard'
import { NoteEditor } from '../components/NoteEditor'
import { EmptyState, ErrorState, SkeletonList, TagChip } from '../components/ui'

const PAGE_SIZE = 20

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms)
    return () => window.clearTimeout(t)
  }, [value, ms])
  return v
}

function groupByMonth(entries: EntrySummary[]) {
  const groups: { month: string; entries: EntrySummary[] }[] = []
  for (const e of entries) {
    const month = e.entry_date.slice(0, 7)
    const last = groups[groups.length - 1]
    if (last && last.month === month) last.entries.push(e)
    else groups.push({ month, entries: [e] })
  }
  return groups
}

function Timeline({ query }: { query: EntryQuery }) {
  const key = `entries:list:${JSON.stringify(query)}`
  const first = useResource(key, () => api.listEntries({ ...query, limit: PAGE_SIZE }))
  const [more, setMore] = useState<EntrySummary[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreError, setMoreError] = useState<unknown>(null)
  const sentinel = useRef<HTMLDivElement>(null)

  // A fresh first page (new query or a refetch) resets pagination.
  useEffect(() => {
    setMore([])
    setCursor(first.data?.next_cursor ?? null)
    setMoreError(null)
  }, [first.data])

  const loadMore = async () => {
    if (!cursor || loadingMore) return
    setLoadingMore(true)
    setMoreError(null)
    try {
      const page = await api.listEntries({ ...query, limit: PAGE_SIZE, cursor })
      setMore((m) => [...m, ...page.items])
      setCursor(page.next_cursor)
    } catch (e) {
      setMoreError(e)
    } finally {
      setLoadingMore(false)
    }
  }

  useEffect(() => {
    const el = sentinel.current
    if (!el || !cursor || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver((es) => es[0]?.isIntersecting && void loadMore(), { rootMargin: '400px' })
    io.observe(el)
    return () => io.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor, loadingMore])

  const entries = useMemo(() => [...(first.data?.items ?? []), ...more], [first.data, more])
  const filtered = !!(query.q || query.tag || query.starred)

  if (first.loading) return <SkeletonList />
  if (first.error) return <ErrorState error={first.error} onRetry={first.reload} />
  if (entries.length === 0) {
    return filtered ? (
      <EmptyState icon="search" title="No matching entries">
        Try a different search or clear the filters.
      </EmptyState>
    ) : (
      <EmptyState
        icon="feather"
        title="Your journal is empty"
        action={
          <Link to="/entries/new" className="btn btn-primary">
            <Icon name="plus" size={18} /> Write your first entry
          </Link>
        }
      >
        Write a few lines about today. Entries are private to you.
      </EmptyState>
    )
  }
  return (
    <div className="timeline">
      {query.q && (
        <p className="result-count muted" role="status">
          {plural(entries.length, 'entry', 'entries')}
          {cursor ? '+' : ''} matching “{query.q}”
        </p>
      )}
      {groupByMonth(entries).map((g) => (
        <section key={g.month} className="timeline-month" aria-label={monthLabel(g.month + '-01')}>
          <h2 className="timeline-month-label">{monthLabel(g.month + '-01')}</h2>
          <div className="timeline-entries">
            {g.entries.map((e) => (
              <EntryCard key={e.id} entry={e} />
            ))}
          </div>
        </section>
      ))}
      <div ref={sentinel} />
      {cursor && (
        <div className="load-more">
          {moreError ? <p className="error-text">Couldn't load more entries.</p> : null}
          <button type="button" className="btn btn-secondary" onClick={loadMore} disabled={loadingMore}>
            {loadingMore ? 'Loading…' : 'Load older entries'}
          </button>
        </div>
      )}
    </div>
  )
}

function TodayCard() {
  const today = todayISO()
  const { data } = useResource(`entries:list:today:${today}`, () => api.listEntries({ from: today, to: today, limit: 5 }))
  const wrote = (data?.items.length ?? 0) > 0
  return (
    <section className="side-card today-card" aria-labelledby="today-heading">
      <h2 id="today-heading" className="side-card-title">
        Today
      </h2>
      {wrote ? (
        <>
          <p className="today-done">
            <Icon name="check" size={18} /> You've written today.
          </p>
          <Link to={`/entries/${data!.items[0].id}`} className="btn btn-secondary btn-sm">
            Open today's entry
          </Link>
        </>
      ) : (
        <>
          <p className="today-prompt">{dailyPrompt(today)}</p>
          <Link to="/entries/new" className="btn btn-primary btn-sm">
            <Icon name="feather" size={16} /> Start writing
          </Link>
        </>
      )}
    </section>
  )
}

function StatsCard() {
  const { data: s } = useResource('stats', api.stats)
  if (!s || s.total_entries === 0) return null
  return (
    <section className="side-card stats-card" aria-label="Your journaling">
      <div className="stat">
        <span className="stat-value">
          <Icon name="flame" size={18} className="stat-flame" /> {s.current_streak}
        </span>
        <span className="stat-label">day streak</span>
      </div>
      <div className="stat">
        <span className="stat-value">{s.total_entries.toLocaleString()}</span>
        <span className="stat-label">{s.total_entries === 1 ? 'entry' : 'entries'}</span>
      </div>
      <div className="stat">
        <span className="stat-value">{s.total_words.toLocaleString()}</span>
        <span className="stat-label">words</span>
      </div>
    </section>
  )
}

function CurrentNotes() {
  const { data: notes } = useResource<Note[]>(NOTES_ACTIVE, () => api.listNotes(false))
  const { update, create, setArchived } = useNoteActions()
  const [editing, setEditing] = useState<Note | null>(null)
  const [draft, setDraft] = useState('')
  const shown = (notes ?? []).slice(0, 4)
  return (
    <section className="side-card notes-side" aria-labelledby="notes-side-heading">
      <div className="side-card-head">
        <h2 id="notes-side-heading" className="side-card-title">
          Current notes
        </h2>
        <Link to="/notes" className="side-link">
          {notes && notes.length > shown.length ? `All ${notes.length}` : 'Open'}
          <Icon name="chevronRight" size={16} />
        </Link>
      </div>
      <form
        className="quick-note"
        onSubmit={async (e) => {
          e.preventDefault()
          if (!draft.trim()) return
          const text = draft
          setDraft('')
          await create({ body: text })
        }}
      >
        <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Jot something down…" aria-label="Quick note" />
        <button type="submit" className="icon-button" aria-label="Add note" disabled={!draft.trim()}>
          <Icon name="plus" />
        </button>
      </form>
      {notes && notes.length === 0 && <p className="muted side-empty">Nothing here yet. Notes are for what's going on right now.</p>}
      <div className="notes-side-list">
        {shown.map((n) => (
          <NoteCard
            key={n.id}
            note={n}
            compact
            onOpen={setEditing}
            onChangeBody={(note, body) => void update(note, { body })}
            onTogglePin={(note) => void update(note, { pinned: !note.pinned })}
            onToggleArchive={(note) => void setArchived(note, !note.archived)}
          />
        ))}
      </div>
      <NoteEditor note={editing} open={!!editing} onClose={() => setEditing(null)} />
    </section>
  )
}

function OnThisDay() {
  const today = todayISO()
  const md = today.slice(5)
  const { data } = useResource(`entries:onthisday:${today}`, () => api.listEntries({ month_day: md, to: `${Number(today.slice(0, 4)) - 1}-12-31`, limit: 5 }))
  if (!data || data.items.length === 0) return null
  return (
    <section className="side-card" aria-labelledby="otd-heading">
      <h2 id="otd-heading" className="side-card-title">
        <Icon name="history" size={18} /> On this day
      </h2>
      <div className="otd-list">
        {data.items.map((e) => (
          <EntryCard key={e.id} entry={e} showYear />
        ))}
      </div>
    </section>
  )
}

export function Journal() {
  const [params, setParams] = useSearchParams()
  const [text, setText] = useState(params.get('q') ?? '')
  const q = useDebounced(text.trim(), 250)
  const tag = params.get('tag') ?? ''
  const starred = params.get('starred') === 'true'
  const searchRef = useRef<HTMLInputElement>(null)
  const { data: user } = useResource('me', api.me)
  const { data: tags } = useResource('tags', api.tags)

  useHotkey('/', () => searchRef.current?.focus())

  // Keep the URL in sync with the search box (shareable, back-button friendly).
  useEffect(() => {
    if ((params.get('q') ?? '') === q) return
    const next = new URLSearchParams(params)
    if (q) next.set('q', q)
    else next.delete('q')
    setParams(next, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q])

  // Fresh data whenever the page is shown again.
  useEffect(() => invalidate('entries:', 'stats', 'tags', 'notes:'), [])

  const setFilter = (key: string, value: string | null) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }

  const query: EntryQuery = { q: q || undefined, tag: tag || undefined, starred: starred || undefined }
  const firstName = (user?.name || user?.username || '').split(' ')[0]
  const today = todayISO()

  return (
    <div className="page journal-page">
      <header className="page-header journal-header">
        <div>
          <p className="eyebrow">{longDate(today)}</p>
          <h1>
            {timeOfDayGreeting()}
            {firstName ? `, ${firstName}` : ''}
          </h1>
        </div>
      </header>

      <div className="journal-layout">
        <div className="journal-main">
          <div className="search-bar" role="search">
            <Icon name="search" size={18} className="search-icon" />
            <input
              ref={searchRef}
              type="search"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Search your journal"
              aria-label="Search your journal"
              aria-keyshortcuts="/"
              enterKeyHint="search"
            />
            {text ? (
              <button type="button" className="icon-button icon-button-sm" aria-label="Clear search" onClick={() => setText('')}>
                <Icon name="x" size={16} />
              </button>
            ) : (
              <kbd className="kbd-hint" aria-hidden="true">
                /
              </kbd>
            )}
          </div>
          <div className="filter-row" aria-label="Filters">
            <button
              type="button"
              className={`filter-chip ${starred ? 'active' : ''}`}
              aria-pressed={starred}
              onClick={() => setFilter('starred', starred ? null : 'true')}
            >
              <Icon name="star" size={14} filled={starred} /> Starred
            </button>
            {(tags ?? []).slice(0, 10).map((t) => (
              <TagChip key={t.tag} tag={t.tag} active={tag === t.tag} onClick={() => setFilter('tag', tag === t.tag ? null : t.tag)} />
            ))}
            {tag && !(tags ?? []).slice(0, 10).some((t) => t.tag === tag) && (
              <TagChip tag={tag} active onClick={() => setFilter('tag', null)} />
            )}
          </div>
          <Timeline query={query} />
        </div>

        <aside className="journal-side" aria-label="Today and current notes">
          <TodayCard />
          <StatsCard />
          <CurrentNotes />
          <OnThisDay />
        </aside>
      </div>
    </div>
  )
}
