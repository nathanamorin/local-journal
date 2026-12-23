import type { Note } from '../lib/types'
import { taskProgress } from '../lib/markdown'
import { timeOrDate } from '../lib/dates'
import { Icon } from './Icon'
import { Markdown } from './Markdown'

interface Props {
  note: Note
  onOpen: (note: Note) => void
  onChangeBody: (note: Note, body: string) => void
  onTogglePin: (note: Note) => void
  onToggleArchive: (note: Note) => void
  compact?: boolean
}

// A sticky-note style card. Clicking the card opens the editor; task-list
// checkboxes toggle in place; pin/archive are one tap away.
export function NoteCard({ note, onOpen, onChangeBody, onTogglePin, onToggleArchive, compact = false }: Props) {
  const progress = taskProgress(note.body)
  return (
    <article className={`note-card note-${note.color} ${compact ? 'note-card-compact' : ''}`} aria-label={note.title || 'Note'}>
      <button type="button" className="note-card-open" onClick={() => onOpen(note)} aria-label={`Edit note ${note.title || ''}`.trim()} />
      <header className="note-card-header">
        {note.title && <h3 className="note-card-title">{note.title}</h3>}
        <button
          type="button"
          className={`icon-button icon-button-sm note-pin ${note.pinned ? 'active' : ''}`}
          aria-label={note.pinned ? 'Unpin note' : 'Pin note'}
          aria-pressed={note.pinned}
          title={note.pinned ? 'Unpin' : 'Pin'}
          onClick={() => onTogglePin(note)}
        >
          <Icon name="pin" size={16} filled={note.pinned} />
        </button>
      </header>
      {note.body && (
        <Markdown className="note-card-body" onChange={note.archived ? undefined : (body) => onChangeBody(note, body)}>
          {note.body}
        </Markdown>
      )}
      <footer className="note-card-footer">
        {progress.total > 0 && (
          <span className="note-progress" title={`${progress.done} of ${progress.total} done`}>
            <Icon name="check" size={14} /> {progress.done}/{progress.total}
          </span>
        )}
        <span className="note-updated">{timeOrDate(note.updated_at)}</span>
        {!compact && (
          <button
            type="button"
            className="icon-button icon-button-sm"
            aria-label={note.archived ? 'Unarchive note' : 'Archive note'}
            title={note.archived ? 'Move back to current notes' : 'Archive (no longer current)'}
            onClick={() => onToggleArchive(note)}
          >
            <Icon name={note.archived ? 'unarchive' : 'archive'} size={16} />
          </button>
        )}
      </footer>
    </article>
  )
}
