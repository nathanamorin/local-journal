import { Link, useNavigate, useParams } from 'react-router'
import { api, ApiError } from '../lib/api'
import { invalidate, setCached, useResource } from '../lib/resource'
import type { Entry } from '../lib/types'
import { longDate, timeOrDate } from '../lib/dates'
import { entryTitle, moodInfo, plural } from '../lib/format'
import { useHotkey } from '../lib/hotkeys'
import { Icon } from '../components/Icon'
import { Markdown } from '../components/Markdown'
import { useToast } from '../components/Toast'
import { EmptyState, ErrorState } from '../components/ui'

export default function EntryView() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  const key = `entry:${id}`
  const { data: entry, error, loading, reload } = useResource<Entry>(key, () => api.getEntry(id))

  useHotkey('e', () => navigate(`/entries/${id}/edit`), !!entry && !entry.deleted_at)

  const save = async (patch: Partial<Entry>) => {
    if (!entry) return
    setCached<Entry>(key, { ...entry, ...patch })
    try {
      const saved = await api.updateEntry(entry.id, patch, entry.version)
      setCached(key, saved)
      invalidate('entries:', 'stats')
    } catch (e) {
      setCached(key, entry)
      if (e instanceof ApiError && e.isConflict) {
        toast('This entry changed on another device; showing the latest version.', { tone: 'error' })
        void reload()
      } else {
        toast(e instanceof Error ? e.message : "Couldn't save.", { tone: 'error' })
      }
    }
  }

  const trash = async () => {
    if (!entry) return
    try {
      await api.trashEntry(entry.id)
      invalidate('entries:', 'stats', 'calendar:', 'tags', `entry:${entry.id}`)
      navigate('/')
      toast('Moved to trash', {
        action: {
          label: 'Undo',
          onClick: async () => {
            await api.restoreEntry(entry.id)
            invalidate('entries:', 'stats', 'calendar:', 'tags', `entry:${entry.id}`)
            navigate(`/entries/${entry.id}`)
          },
        },
      })
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't delete.", { tone: 'error' })
    }
  }

  if (loading) return <div className="page-loading" aria-busy="true" aria-label="Loading" />
  if (error) {
    if (error instanceof ApiError && error.status === 404) {
      return (
        <div className="page">
          <EmptyState
            icon="journal"
            title="Entry not found"
            action={
              <Link to="/" className="btn btn-primary">
                Back to journal
              </Link>
            }
          >
            It may have been deleted.
          </EmptyState>
        </div>
      )
    }
    return (
      <div className="page">
        <ErrorState error={error} onRetry={reload} />
      </div>
    )
  }
  if (!entry) return null
  const mood = moodInfo(entry.mood)
  const trashed = !!entry.deleted_at
  const calendarLink = `/calendar?month=${entry.entry_date.slice(0, 7)}&day=${entry.entry_date}`

  return (
    <div className="page entry-page">
      <div className="entry-toolbar">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => (history.length > 1 ? navigate(-1) : navigate('/'))}>
          <Icon name="arrowLeft" size={18} /> Back
        </button>
        <div className="spacer" />
        {!trashed && (
          <>
            <button
              type="button"
              className={`icon-button ${entry.starred ? 'starred' : ''}`}
              aria-pressed={entry.starred}
              aria-label={entry.starred ? 'Unstar' : 'Star'}
              title={entry.starred ? 'Unstar' : 'Star'}
              onClick={() => save({ starred: !entry.starred })}
            >
              <Icon name="star" filled={entry.starred} />
            </button>
            <button type="button" className="icon-button" aria-label="Move to trash" title="Move to trash" onClick={trash}>
              <Icon name="trash" />
            </button>
            <Link to={`/entries/${entry.id}/edit`} className="btn btn-primary btn-sm" aria-keyshortcuts="e">
              <Icon name="pencil" size={16} /> Edit
            </Link>
          </>
        )}
      </div>

      {trashed && (
        <div className="banner banner-warn" role="status">
          <Icon name="trash" size={18} />
          <span>This entry is in the trash and will be deleted 30 days after it was moved there.</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={async () => {
              const restored = await api.restoreEntry(entry.id)
              setCached(key, restored)
              invalidate('entries:', 'stats', 'calendar:', 'tags')
              toast('Entry restored')
            }}
          >
            Restore
          </button>
        </div>
      )}

      <article className="entry-article">
        <header className="entry-article-header">
          {entry.title.trim() ? (
            <>
              <p className="eyebrow">
                <Link to={calendarLink}>{longDate(entry.entry_date)}</Link>
              </p>
              <h1 className="entry-title">{entry.title}</h1>
            </>
          ) : (
            // Untitled entries are titled by their date.
            <h1 className="entry-title">
              <Link to={calendarLink} className="title-link">
                {entryTitle(entry)}
              </Link>
            </h1>
          )}
          {(mood || entry.tags.length > 0) && (
            <div className="entry-article-meta">
              {mood && (
                <span className="mood-badge">
                  <span aria-hidden="true">{mood.emoji}</span> {mood.label}
                </span>
              )}
              {entry.tags.map((t) => (
                <Link key={t} to={`/?tag=${encodeURIComponent(t)}`} className="tag-chip tag-chip-button">
                  #{t}
                </Link>
              ))}
            </div>
          )}
        </header>
        {entry.body.trim() ? (
          <Markdown className="entry-body" onChange={trashed ? undefined : (body) => save({ body })}>
            {entry.body}
          </Markdown>
        ) : (
          <p className="muted">This entry is empty.</p>
        )}
        <footer className="entry-article-footer muted">
          {plural(entry.word_count, 'word')} · Written {timeOrDate(entry.created_at)}
          {entry.updated_at !== entry.created_at && <> · Edited {timeOrDate(entry.updated_at)}</>}
        </footer>
      </article>
    </div>
  )
}
