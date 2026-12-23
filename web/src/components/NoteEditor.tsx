import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { NOTE_COLORS, type Note, type NoteColor } from '../lib/types'
import { useNoteActions } from '../lib/noteActions'

interface Props {
  /** The note to edit, or null to create one. */
  note: Note | null
  open: boolean
  onClose: () => void
}

const COLOR_LABELS: Record<NoteColor, string> = {
  default: 'Plain',
  yellow: 'Yellow',
  green: 'Green',
  blue: 'Blue',
  purple: 'Purple',
  pink: 'Pink',
  orange: 'Orange',
}

// Edit dialog for a note. Closing it any way (Done, Escape, backdrop)
// saves, so there's no way to lose text by dismissing it.
export function NoteEditor({ note, open, onClose }: Props) {
  const { update, create, remove, setArchived } = useNoteActions()
  const navigate = useNavigate()
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [color, setColor] = useState<NoteColor>('default')
  const bodyRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (!open) return
    setTitle(note?.title ?? '')
    setBody(note?.body ?? '')
    setColor(note?.color ?? 'default')
  }, [open, note])

  const dirty = note ? title !== note.title || body !== note.body || color !== note.color : !!(title.trim() || body.trim())

  const save = async () => {
    onClose()
    if (!dirty) return
    if (note) {
      await update(note, { title, body, color })
    } else {
      await create({ title, body, color })
    }
  }

  const insertChecklist = () => {
    const el = bodyRef.current
    const prefix = body && !body.endsWith('\n') ? '\n- [ ] ' : '- [ ] '
    const next = body + prefix
    setBody(next)
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(next.length, next.length)
    })
  }

  return (
    <Dialog
      open={open}
      onClose={save}
      title={note ? 'Edit note' : 'New note'}
      size="md"
      className={`note-dialog note-${color}`}
      footer={
        <>
          {note && (
            <div className="dialog-footer-start">
              <button
                type="button"
                className="icon-button"
                aria-label="Delete note"
                title="Delete"
                onClick={() => {
                  onClose()
                  void remove(note)
                }}
              >
                <Icon name="trash" />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label={note.archived ? 'Unarchive note' : 'Archive note'}
                title={note.archived ? 'Unarchive' : 'Archive'}
                onClick={() => {
                  onClose()
                  void setArchived(note, !note.archived)
                }}
              >
                <Icon name={note.archived ? 'unarchive' : 'archive'} />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label="Copy to a journal entry"
                title="Copy to a journal entry"
                onClick={async () => {
                  await save()
                  navigate(`/entries/new?from_note=${note.id}`)
                }}
              >
                <Icon name="feather" />
              </button>
            </div>
          )}
          <button type="button" className="btn btn-primary" onClick={save}>
            Done
          </button>
        </>
      }
    >
      <div
        className="note-editor"
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault()
            void save()
          }
        }}
      >
        <input
          className="note-editor-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Title"
          aria-label="Note title"
          maxLength={300}
        />
        <textarea
          ref={bodyRef}
          className="note-editor-body"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Write a note… Markdown works, and “- [ ] ” makes a checklist."
          aria-label="Note text"
          rows={8}
          autoFocus={!note}
        />
        <div className="note-editor-tools">
          <button type="button" className="btn btn-ghost btn-sm" onClick={insertChecklist}>
            <Icon name="checklist" size={16} /> Checklist item
          </button>
          <div className="color-swatches" role="radiogroup" aria-label="Color">
            {NOTE_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={color === c}
                aria-label={COLOR_LABELS[c]}
                title={COLOR_LABELS[c]}
                className={`swatch note-${c} ${color === c ? 'selected' : ''}`}
                onClick={() => setColor(c)}
              />
            ))}
          </div>
        </div>
      </div>
    </Dialog>
  )
}
