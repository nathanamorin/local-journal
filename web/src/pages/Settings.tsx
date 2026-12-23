import { useRef, useState } from 'react'
import { Link } from 'react-router'
import { api } from '../lib/api'
import { clearAllDrafts } from '../lib/drafts'
import { invalidate, useResource } from '../lib/resource'
import type { EntrySummary } from '../lib/types'
import { shortDate, timeOrDate } from '../lib/dates'
import { initials, plural } from '../lib/format'
import { useTheme } from '../lib/theme'
import { useInstallPrompt } from '../lib/pwa'
import { ConfirmDialog } from '../components/Dialog'
import { Icon } from '../components/Icon'
import { useToast } from '../components/Toast'
import { Segmented } from '../components/ui'

function Trash() {
  const { data, reload } = useResource('entries:list:trash', () => api.listEntries({ trashed: true, limit: 100 }))
  const toast = useToast()
  const [confirmEmpty, setConfirmEmpty] = useState(false)
  const [busy, setBusy] = useState(false)
  const items = data?.items ?? []

  const act = async (fn: () => Promise<unknown>, message: string) => {
    try {
      await fn()
      invalidate('entries:', 'stats', 'calendar:', 'tags')
      void reload()
      toast(message)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Something went wrong.', { tone: 'error' })
    }
  }

  return (
    <section className="settings-card" aria-labelledby="trash-heading">
      <div className="settings-card-head">
        <h2 id="trash-heading">
          <Icon name="trash" size={18} /> Trash
        </h2>
        {items.length > 0 && (
          <button type="button" className="btn btn-ghost btn-sm danger-text" onClick={() => setConfirmEmpty(true)}>
            Empty trash
          </button>
        )}
      </div>
      <p className="muted">Deleted entries stay here for 30 days.</p>
      {items.length === 0 ? (
        <p className="muted trash-empty">The trash is empty.</p>
      ) : (
        <ul className="trash-list">
          {items.map((e: EntrySummary) => (
            <li key={e.id}>
              <Link to={`/entries/${e.id}`} className="trash-title">
                {e.title || e.excerpt || 'Untitled'}
              </Link>
              <span className="muted trash-meta">
                {shortDate(e.entry_date)} · deleted {timeOrDate(e.deleted_at!)}
              </span>
              <div className="trash-actions">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => act(() => api.restoreEntry(e.id), 'Entry restored')}>
                  Restore
                </button>
                <button
                  type="button"
                  className="icon-button icon-button-sm"
                  aria-label={`Delete “${e.title || 'Untitled'}” forever`}
                  title="Delete forever"
                  onClick={() => act(() => api.deleteEntryForever(e.id), 'Entry deleted forever')}
                >
                  <Icon name="x" size={16} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={confirmEmpty}
        onClose={() => setConfirmEmpty(false)}
        busy={busy}
        title="Empty the trash?"
        message={`${plural(items.length, 'entry', 'entries')} will be deleted forever. This can't be undone.`}
        confirmLabel="Delete forever"
        onConfirm={async () => {
          setBusy(true)
          await act(() => api.emptyTrash(), 'Trash emptied')
          setBusy(false)
          setConfirmEmpty(false)
        }}
      />
    </section>
  )
}

export default function Settings() {
  const { data: user } = useResource('me', api.me)
  const { data: stats } = useResource('stats', api.stats)
  const [theme, setTheme] = useTheme()
  const install = useInstallPrompt()
  const toast = useToast()
  const fileRef = useRef<HTMLInputElement>(null)
  const [importing, setImporting] = useState(false)
  const label = user ? user.name || user.username || user.email || user.user_id : ''

  const onImport = async (file: File) => {
    setImporting(true)
    try {
      const data = JSON.parse(await file.text())
      const res = await api.importJournal(data)
      invalidate('entries:', 'stats', 'calendar:', 'tags', 'notes:')
      toast(
        `Imported ${plural(res.entries_imported, 'entry', 'entries')} and ${plural(res.notes_imported, 'note')}` +
          (res.skipped ? ` (${res.skipped} already here)` : ''),
      )
    } catch (e) {
      toast(e instanceof SyntaxError ? "That file isn't a journal export (.json)." : e instanceof Error ? e.message : 'Import failed.', {
        tone: 'error',
      })
    } finally {
      setImporting(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  return (
    <div className="page settings-page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Settings</p>
          <h1>Your journal</h1>
        </div>
      </header>

      <div className="settings-grid">
        <section className="settings-card profile-card" aria-label="Account">
          {user?.picture ? (
            <img className="avatar avatar-lg" src={user.picture} alt="" referrerPolicy="no-referrer" />
          ) : (
            <span className="avatar avatar-lg avatar-fallback" aria-hidden="true">
              {initials(label || '?')}
            </span>
          )}
          <div>
            <p className="profile-name">{label || '…'}</p>
            {user?.email && user.email !== label && <p className="muted">{user.email}</p>}
            {stats && (
              <p className="muted profile-stats">
                {plural(stats.total_entries, 'entry', 'entries')} · {plural(stats.total_words, 'word')}
                {stats.first_entry_date && <> · since {shortDate(stats.first_entry_date)}</>}
              </p>
            )}
          </div>
        </section>

        <section className="settings-card" aria-labelledby="appearance-heading">
          <h2 id="appearance-heading">
            <Icon name="palette" size={18} /> Appearance
          </h2>
          <Segmented
            label="Theme"
            value={theme}
            onChange={setTheme}
            options={[
              { value: 'system', label: 'System', icon: 'monitor' },
              { value: 'light', label: 'Light', icon: 'sun' },
              { value: 'dark', label: 'Dark', icon: 'moon' },
            ]}
          />
        </section>

        <section className="settings-card" aria-labelledby="data-heading">
          <h2 id="data-heading">
            <Icon name="download" size={18} /> Your data
          </h2>
          <p className="muted">Your journal is stored in its own private database. Download a copy any time.</p>
          <div className="button-row">
            <a className="btn btn-secondary" href={api.exportUrl('markdown')} download>
              <Icon name="download" size={16} /> Markdown
            </a>
            <a className="btn btn-secondary" href={api.exportUrl('json')} download>
              <Icon name="download" size={16} /> JSON backup
            </a>
            <button type="button" className="btn btn-ghost" onClick={() => fileRef.current?.click()} disabled={importing}>
              <Icon name="upload" size={16} /> {importing ? 'Importing…' : 'Import JSON'}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              hidden
              aria-label="Import a JSON backup"
              onChange={(e) => e.target.files?.[0] && onImport(e.target.files[0])}
            />
          </div>
        </section>

        <Trash />

        <section className="settings-card" aria-labelledby="app-heading">
          <h2 id="app-heading">
            <Icon name="install" size={18} /> App
          </h2>
          {install.installed ? (
            <p className="muted">Journal is installed on this device.</p>
          ) : install.canPrompt ? (
            <>
              <p className="muted">Install Journal for a full-screen app with its own icon that opens instantly.</p>
              <button type="button" className="btn btn-primary" onClick={() => install.prompt()}>
                Install app
              </button>
            </>
          ) : install.ios ? (
            <p className="muted">To install, tap the Share button in Safari, then “Add to Home Screen”.</p>
          ) : (
            <p className="muted">Use your browser's “Install” or “Add to Home Screen” option to install Journal as an app.</p>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              clearAllDrafts()
              navigator.serviceWorker?.controller?.postMessage('clear-api-cache')
              toast('Cleared offline copies from this device')
            }}
          >
            Clear offline data on this device
          </button>
        </section>

        <section className="settings-card" aria-labelledby="keys-heading">
          <h2 id="keys-heading">
            <Icon name="keyboard" size={18} /> Keyboard shortcuts
          </h2>
          <dl className="shortcuts">
            <dt><kbd>N</kbd></dt>
            <dd>New entry</dd>
            <dt><kbd>/</kbd></dt>
            <dd>Search</dd>
            <dt><kbd>E</kbd></dt>
            <dd>Edit the open entry</dd>
            <dt><kbd>Ctrl/⌘</kbd> <kbd>S</kbd></dt>
            <dd>Save now</dd>
            <dt><kbd>Ctrl/⌘</kbd> <kbd>Enter</kbd></dt>
            <dd>Finish editing</dd>
            <dt><kbd>Ctrl/⌘</kbd> <kbd>B</kbd> / <kbd>I</kbd></dt>
            <dd>Bold / italic</dd>
          </dl>
          <p className="muted small">
            Developers: the API is described in <a href="/api/v1/openapi.yaml">OpenAPI</a>.
          </p>
        </section>
      </div>
    </div>
  )
}
