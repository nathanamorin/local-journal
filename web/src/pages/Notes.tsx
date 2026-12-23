import { useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { api } from '../lib/api'
import { useResource } from '../lib/resource'
import { NOTE_COLORS, type Note, type NoteColor } from '../lib/types'
import { NOTES_ACTIVE, NOTES_ARCHIVED, useNoteActions } from '../lib/noteActions'
import { Icon } from '../components/Icon'
import { NoteCard } from '../components/NoteCard'
import { NoteEditor } from '../components/NoteEditor'
import { EmptyState, ErrorState, Segmented } from '../components/ui'

function Composer() {
  const { create } = useNoteActions()
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [color, setColor] = useState<NoteColor>('default')
  const [expanded, setExpanded] = useState(false)
  const bodyRef = useRef<HTMLTextAreaElement>(null)

  const submit = async () => {
    if (!title.trim() && !body.trim()) return
    const input = { title, body, color }
    setTitle('')
    setBody('')
    setColor('default')
    bodyRef.current?.focus()
    await create(input)
  }

  return (
    <form
      className={`composer note-${color} ${expanded ? 'expanded' : ''}`}
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
      onFocus={() => setExpanded(true)}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
          e.preventDefault()
          void submit()
        }
      }}
    >
      {expanded && (
        <input className="composer-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" aria-label="New note title" />
      )}
      <textarea
        ref={bodyRef}
        className="composer-body"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder="What's going on right now?"
        aria-label="New note text"
        rows={expanded ? 3 : 1}
      />
      {expanded && (
        <div className="composer-actions">
          <div className="color-swatches" role="radiogroup" aria-label="Color">
            {NOTE_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={color === c}
                aria-label={c === 'default' ? 'Plain' : c[0].toUpperCase() + c.slice(1)}
                className={`swatch note-${c} ${color === c ? 'selected' : ''}`}
                onClick={() => setColor(c)}
              />
            ))}
          </div>
          <div className="spacer" />
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setExpanded(false)
              setTitle('')
              setBody('')
            }}
          >
            Cancel
          </button>
          <button type="submit" className="btn btn-primary btn-sm" disabled={!title.trim() && !body.trim()}>
            Add note
          </button>
        </div>
      )}
    </form>
  )
}

export default function Notes() {
  const [params, setParams] = useSearchParams()
  const view = params.get('view') === 'archived' ? 'archived' : 'active'
  const [filter, setFilter] = useState('')
  const [editing, setEditing] = useState<Note | null>(null)
  const archived = view === 'archived'
  const { data: notes, error, loading, reload } = useResource<Note[]>(archived ? NOTES_ARCHIVED : NOTES_ACTIVE, () => api.listNotes(archived))
  const { update, setArchived } = useNoteActions()

  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase()
    if (!f) return notes ?? []
    return (notes ?? []).filter((n) => n.title.toLowerCase().includes(f) || n.body.toLowerCase().includes(f))
  }, [notes, filter])
  const pinned = shown.filter((n) => n.pinned)
  const others = shown.filter((n) => !n.pinned)

  const card = (n: Note) => (
    <NoteCard
      key={n.id}
      note={n}
      onOpen={setEditing}
      onChangeBody={(note, body) => void update(note, { body })}
      onTogglePin={(note) => void update(note, { pinned: !note.pinned })}
      onToggleArchive={(note) => void setArchived(note, !note.archived)}
    />
  )

  return (
    <div className="page notes-page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Current notes</p>
          <h1>What's going on now</h1>
          <p className="muted page-sub">Short-lived notes for things on your mind: to-dos, plans, ideas. Archive them when they're done.</p>
        </div>
      </header>

      {!archived && <Composer />}

      <div className="notes-toolbar">
        <Segmented
          label="Show"
          value={view}
          onChange={(v) => setParams(v === 'archived' ? { view: 'archived' } : {}, { replace: true })}
          options={[
            { value: 'active', label: 'Current' },
            { value: 'archived', label: 'Archived' },
          ]}
        />
        <div className="search-bar search-bar-sm" role="search">
          <Icon name="search" size={16} className="search-icon" />
          <input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter notes" aria-label="Filter notes" />
        </div>
      </div>

      {loading ? (
        <div className="notes-grid" aria-busy="true" aria-label="Loading">
          {[0, 1, 2].map((i) => (
            <div key={i} className="note-card skeleton" style={{ height: 120 }} />
          ))}
        </div>
      ) : error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : shown.length === 0 ? (
        filter ? (
          <EmptyState icon="search" title="No matching notes" />
        ) : archived ? (
          <EmptyState icon="archive" title="No archived notes">
            Notes you archive from your current notes show up here.
          </EmptyState>
        ) : (
          <EmptyState icon="notes" title="No current notes">
            Add a note above for anything you want to keep in view right now.
          </EmptyState>
        )
      ) : (
        <>
          {pinned.length > 0 && (
            <section aria-labelledby="pinned-heading">
              <h2 id="pinned-heading" className="section-label">
                <Icon name="pin" size={14} /> Pinned
              </h2>
              <div className="notes-grid">{pinned.map(card)}</div>
            </section>
          )}
          {others.length > 0 && (
            <section aria-labelledby={pinned.length ? 'others-heading' : undefined} aria-label={pinned.length ? undefined : 'Notes'}>
              {pinned.length > 0 && (
                <h2 id="others-heading" className="section-label">
                  Others
                </h2>
              )}
              <div className="notes-grid">
                {others.map(card)}
              </div>
            </section>
          )}
        </>
      )}
      <NoteEditor note={editing} open={!!editing} onClose={() => setEditing(null)} />
    </div>
  )
}
