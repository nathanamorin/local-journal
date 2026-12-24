import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { api, ApiError } from '../lib/api'
import { clearDraft, loadDraft, saveDraft, type Draft } from '../lib/drafts'
import { invalidate, setCached, useResource } from '../lib/resource'
import type { Entry, EntryPatch, Mood } from '../lib/types'
import { isValidISODate, longDate, timeOrDate, todayISO } from '../lib/dates'
import { dailyPrompt, plural } from '../lib/format'
import { countWords, prefixLines, wrapSelection, type Selection } from '../lib/markdown'
import { Icon, type IconName } from '../components/Icon'
import { Markdown } from '../components/Markdown'
import { MoodPicker } from '../components/MoodPicker'
import { TagInput } from '../components/TagInput'
import { useToast } from '../components/Toast'
import { EmptyState, ErrorState, Segmented } from '../components/ui'

interface Fields {
  title: string
  body: string
  entry_date: string
  mood: Mood | null
  tags: string[]
  starred: boolean
}

type Status = 'loading' | 'idle' | 'dirty' | 'saving' | 'saved' | 'offline' | 'error' | 'conflict'

const AUTOSAVE_MS = 800
const FIELD_KEYS: (keyof Fields)[] = ['title', 'body', 'entry_date', 'mood', 'tags', 'starred']

function fieldsOf(e: Entry): Fields {
  return { title: e.title, body: e.body, entry_date: e.entry_date, mood: e.mood, tags: e.tags, starred: e.starred }
}

function same(a: Fields[keyof Fields], b: Fields[keyof Fields]) {
  return Array.isArray(a) && Array.isArray(b) ? a.join('\u0000') === b.join('\u0000') : a === b
}

/** The fields of next that differ from base. */
function diff(base: Fields, next: Fields): EntryPatch {
  const patch: Record<string, unknown> = {}
  for (const k of FIELD_KEYS) if (!same(base[k], next[k])) patch[k] = next[k]
  return patch as EntryPatch
}

function hasContent(f: Fields) {
  return !!(f.title.trim() || f.body.trim() || f.tags.length || f.mood)
}

const FORMATS: { icon: IconName; label: string; keys?: string; apply: (s: Selection) => Selection }[] = [
  { icon: 'bold', label: 'Bold', keys: 'b', apply: (s) => wrapSelection(s, '**') },
  { icon: 'italic', label: 'Italic', keys: 'i', apply: (s) => wrapSelection(s, '_') },
  { icon: 'heading', label: 'Heading', apply: (s) => prefixLines(s, '## ') },
  { icon: 'list', label: 'Bulleted list', apply: (s) => prefixLines(s, '- ') },
  { icon: 'checklist', label: 'Checklist', apply: (s) => prefixLines(s, '- [ ] ') },
  { icon: 'quote', label: 'Quote', apply: (s) => prefixLines(s, '> ') },
]

export default function EntryEditor() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const toast = useToast()
  const isNew = params.get('new') === '1'
  const { data: allTags } = useResource('tags', api.tags)

  const [fields, setFields] = useState<Fields>(() => ({
    title: '',
    body: '',
    entry_date: isValidISODate(params.get('date') ?? '') ? params.get('date')! : todayISO(),
    mood: null,
    tags: [],
    starred: false,
  }))
  const [status, setStatus] = useState<Status>('loading')
  const [loadError, setLoadError] = useState<unknown>(null)
  const [notFound, setNotFound] = useState(false)
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const [mode, setMode] = useState<'write' | 'preview'>('write')
  const [staleDraft, setStaleDraft] = useState<Draft | null>(null)

  const fieldsRef = useRef(fields)
  const serverRef = useRef<Entry | null>(null)
  const savingRef = useRef(false)
  const timerRef = useRef<number | undefined>(undefined)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const savePromise = useRef<Promise<boolean>>(Promise.resolve(true))

  // ---- Saving ---------------------------------------------------------

  const baseFields = () => (serverRef.current ? fieldsOf(serverRef.current) : null)

  /** Saves pending edits; resolves true when the server has everything. */
  const doSave = useCallback(async (): Promise<boolean> => {
    window.clearTimeout(timerRef.current)
    timerRef.current = undefined
    if (savingRef.current) return false
    const snapshot = fieldsRef.current
    const base = baseFields()
    if (base && Object.keys(diff(base, snapshot)).length === 0) {
      clearDraft(id)
      setStatus((s) => (s === 'conflict' || s === 'loading' ? s : 'saved'))
      return true
    }
    if (serverRef.current?.deleted_at) return false
    if (!base && !hasContent(snapshot)) {
      clearDraft(id)
      setStatus((s) => (s === 'loading' ? s : 'idle'))
      return true
    }

    savingRef.current = true
    setStatus('saving')
    try {
      let saved: Entry
      if (!base) {
        try {
          saved = await api.createEntry({ id, ...snapshot })
        } catch (e) {
          // A retried create that already reached the server: continue from it.
          if (!(e instanceof ApiError && e.code === 'already_exists')) throw e
          const existing = await api.getEntry(id)
          saved = await api.updateEntry(id, diff(fieldsOf(existing), snapshot), existing.version)
        }
        navigate(`/entries/${id}/edit`, { replace: true })
      } else {
        saved = await api.updateEntry(id, diff(base, snapshot), serverRef.current!.version)
      }
      serverRef.current = saved
      setCached(`entry:${id}`, saved)
      setSavedAt(saved.updated_at)
      invalidate('entries:', 'stats', 'calendar:', 'tags')
      const changedSince = Object.keys(diff(fieldsOf(saved), fieldsRef.current)).length > 0
      if (changedSince) {
        setStatus('dirty')
        timerRef.current = window.setTimeout(() => void runSave(), AUTOSAVE_MS)
        return false
      }
      clearDraft(id)
      setStatus('saved')
      return true
    } catch (e) {
      if (e instanceof ApiError && e.isConflict) setStatus('conflict')
      else if (e instanceof ApiError && (e.isNetwork || e.status >= 500)) setStatus('offline')
      else {
        setStatus('error')
        toast(e instanceof Error ? e.message : "Couldn't save.", { tone: 'error' })
      }
      return false
    } finally {
      savingRef.current = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, navigate, toast])

  const runSave = useCallback(() => {
    savePromise.current = savePromise.current.then(doSave, doSave)
    return savePromise.current
  }, [doSave])

  const update = (patch: Partial<Fields>) => {
    if (serverRef.current?.deleted_at) return
    const next = { ...fieldsRef.current, ...patch }
    fieldsRef.current = next
    setFields(next)
    saveDraft({ id, fields: next, baseVersion: serverRef.current?.version ?? 0, savedAt: Date.now() })
    if (status === 'conflict') return
    setStatus('dirty')
    window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => void runSave(), AUTOSAVE_MS)
  }

  // ---- Loading --------------------------------------------------------

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const entry = await api.getEntry(id)
        if (cancelled) return
        serverRef.current = entry
        let f = fieldsOf(entry)
        const draft = loadDraft(id)
        if (draft && Object.keys(diff(f, { ...f, ...draft.fields })).length > 0) {
          if (draft.baseVersion === entry.version) {
            // Unsaved edits on top of this exact version: just carry on.
            f = { ...f, ...draft.fields }
            fieldsRef.current = f
            setFields(f)
            setStatus('dirty')
            timerRef.current = window.setTimeout(() => void runSave(), AUTOSAVE_MS)
            return
          }
          setStaleDraft(draft)
        } else if (draft) {
          clearDraft(id)
        }
        fieldsRef.current = f
        setFields(f)
        setSavedAt(entry.updated_at)
        setStatus(entry.deleted_at ? 'idle' : 'saved')
      } catch (e) {
        if (cancelled) return
        if (e instanceof ApiError && e.status === 404) {
          const draft = loadDraft(id)
          if (draft) {
            const f = { ...fieldsRef.current, ...draft.fields }
            fieldsRef.current = f
            setFields(f)
            setStatus('dirty')
            timerRef.current = window.setTimeout(() => void runSave(), AUTOSAVE_MS)
            return
          }
          if (!isNew) {
            setNotFound(true)
            return
          }
          const fromNote = params.get('from_note')
          if (fromNote) {
            try {
              const note = await api.getNote(fromNote)
              update({ title: note.title, body: note.body })
              return
            } catch {
              /* note gone: start blank */
            }
          }
          setStatus('idle')
        } else if (e instanceof ApiError && e.isNetwork && loadDraft(id)) {
          const f = { ...fieldsRef.current, ...loadDraft(id)!.fields }
          fieldsRef.current = f
          setFields(f)
          setStatus('offline')
        } else {
          setLoadError(e)
        }
      }
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  // Retry when the connection comes back (and periodically while offline).
  useEffect(() => {
    if (status !== 'offline') return
    const retry = () => void runSave()
    window.addEventListener('online', retry)
    const t = window.setInterval(retry, 15_000)
    return () => {
      window.removeEventListener('online', retry)
      window.clearInterval(t)
    }
  }, [status, runSave])

  // Flush pending edits when leaving the page or hiding the tab.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') void runSave()
    }
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (savingRef.current || timerRef.current !== undefined) {
        const base = baseFields()
        const pending = base ? Object.keys(diff(base, fieldsRef.current)).length > 0 : hasContent(fieldsRef.current)
        if (pending) {
          void runSave()
          e.preventDefault()
        }
      }
    }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('beforeunload', onBeforeUnload)
      void runSave()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runSave])

  // Auto-grow the writing area (where CSS field-sizing isn't supported).
  useLayoutEffect(() => {
    const el = bodyRef.current
    if (!el || CSS.supports?.('field-sizing', 'content')) return
    el.style.height = 'auto'
    el.style.height = `${Math.max(el.scrollHeight, 240)}px`
  }, [fields.body, mode])

  // ---- Actions --------------------------------------------------------

  const done = async () => {
    let ok = await runSave()
    // A save that raced with more typing finishes on the next pass.
    if (!ok && timerRef.current !== undefined) ok = await runSave()
    if (!ok && (serverRef.current ? Object.keys(diff(fieldsOf(serverRef.current), fieldsRef.current)).length > 0 : hasContent(fieldsRef.current))) {
      toast("Couldn't save yet. Your writing is kept on this device; try again when you're back online.", { tone: 'error' })
      return
    }
    if (serverRef.current) navigate(`/entries/${id}`, { replace: true })
    else navigate('/', { replace: true })
  }

  const resolveConflict = async (keep: 'mine' | 'theirs') => {
    try {
      const latest = await api.getEntry(id)
      serverRef.current = latest
      if (keep === 'theirs') {
        const f = fieldsOf(latest)
        fieldsRef.current = f
        setFields(f)
        clearDraft(id)
        setSavedAt(latest.updated_at)
        setStatus('saved')
      } else {
        setStatus('dirty')
        await runSave()
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't load the latest version.", { tone: 'error' })
    }
  }

  const applyFormat = (fmt: (s: Selection) => Selection) => {
    const el = bodyRef.current
    if (!el) return
    const next = fmt({ value: el.value, start: el.selectionStart, end: el.selectionEnd })
    update({ body: next.value })
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(next.start, next.end)
    })
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault()
      void runSave()
    } else if (mod && e.key === 'Enter') {
      e.preventDefault()
      void done()
    } else if (mod && e.target === bodyRef.current) {
      const f = FORMATS.find((x) => x.keys === e.key.toLowerCase())
      if (f) {
        e.preventDefault()
        applyFormat(f.apply)
      }
    }
  }

  // ---- Render ---------------------------------------------------------

  if (notFound) {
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
  if (loadError) {
    return (
      <div className="page">
        <ErrorState error={loadError} onRetry={() => window.location.reload()} />
      </div>
    )
  }
  if (status === 'loading') return <div className="page-loading" aria-busy="true" aria-label="Loading" />

  const trashed = !!serverRef.current?.deleted_at
  const words = countWords(fields.title, fields.body)
  const statusLabel: Record<Status, string> = {
    loading: '',
    idle: serverRef.current ? '' : 'Not saved yet',
    dirty: 'Editing…',
    saving: 'Saving…',
    saved: savedAt ? `Saved ${timeOrDate(savedAt)}` : 'Saved',
    offline: 'Offline · kept on this device',
    error: "Couldn't save",
    conflict: 'Edited elsewhere',
  }

  return (
    <div className="page editor-page" onKeyDown={onKeyDown}>
      <div className="editor-toolbar">
        <button type="button" className="btn btn-ghost btn-sm" onClick={done} aria-label="Done" title="Done (Ctrl/⌘ + Enter)">
          <Icon name="arrowLeft" size={18} />
          <span className="hide-sm">Done</span>
        </button>
        <span className={`save-status save-${status}`} role="status" aria-live="polite">
          {status === 'saving' && <span className="spinner" aria-hidden="true" />}
          {status === 'saved' && <Icon name="check" size={14} />}
          {status === 'offline' && <Icon name="cloudOff" size={14} />}
          {statusLabel[status]}
          {status === 'error' && (
            <button type="button" className="link-button" onClick={() => void runSave()}>
              Retry
            </button>
          )}
        </span>
        <div className="spacer" />
        <Segmented
          compact
          label="Editor mode"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'write', label: 'Write', icon: 'pencil' },
            { value: 'preview', label: 'Preview', icon: 'eye' },
          ]}
        />
        <button
          type="button"
          className={`icon-button ${fields.starred ? 'starred' : ''}`}
          aria-pressed={fields.starred}
          aria-label={fields.starred ? 'Unstar' : 'Star'}
          title={fields.starred ? 'Unstar' : 'Star'}
          onClick={() => update({ starred: !fields.starred })}
          disabled={trashed}
        >
          <Icon name="star" filled={fields.starred} />
        </button>
      </div>

      {status === 'conflict' && (
        <div className="banner banner-warn" role="alert">
          <Icon name="alert" size={18} />
          <span>This entry was changed on another device while you were editing. Your text is safe on this device.</span>
          <div className="banner-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={() => resolveConflict('mine')}>
              Keep mine
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => resolveConflict('theirs')}>
              Use the other version
            </button>
          </div>
        </div>
      )}
      {staleDraft && (
        <div className="banner" role="status">
          <Icon name="history" size={18} />
          <span>
            There are unsaved changes from this device ({timeOrDate(new Date(staleDraft.savedAt).toISOString())}), but the entry has been
            edited since.
          </span>
          <div className="banner-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                update(staleDraft.fields as Partial<Fields>)
                setStaleDraft(null)
              }}
            >
              Restore my changes
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                clearDraft(id)
                setStaleDraft(null)
              }}
            >
              Discard
            </button>
          </div>
        </div>
      )}
      {trashed && (
        <div className="banner banner-warn" role="status">
          <Icon name="trash" size={18} /> This entry is in the trash. Restore it to edit.
        </div>
      )}

      <div className="editor-sheet">
        <div className="editor-meta">
          <label className="date-pill">
            <Icon name="calendar" size={16} />
            <span className="visually-hidden">Entry date</span>
            <span aria-hidden="true">{isValidISODate(fields.entry_date) ? longDate(fields.entry_date) : 'Pick a date'}</span>
            <input
              type="date"
              value={fields.entry_date}
              onChange={(e) => e.target.value && update({ entry_date: e.target.value })}
              disabled={trashed}
              aria-label="Entry date"
            />
          </label>
          <MoodPicker value={fields.mood} onChange={(mood) => update({ mood })} />
        </div>

        <input
          className="editor-title"
          value={fields.title}
          onChange={(e) => update({ title: e.target.value })}
          placeholder={isValidISODate(fields.entry_date) ? longDate(fields.entry_date) : 'Title'}
          aria-label="Title"
          maxLength={300}
          readOnly={trashed}
          enterKeyHint="next"
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              bodyRef.current?.focus()
            }
          }}
        />

        {mode === 'write' ? (
          <>
            {!trashed && (
              <div className="format-bar" role="toolbar" aria-label="Formatting">
                {FORMATS.map((f) => (
                  <button
                    key={f.label}
                    type="button"
                    className="icon-button icon-button-sm"
                    aria-label={f.label}
                    title={f.keys ? `${f.label} (Ctrl/⌘ + ${f.keys.toUpperCase()})` : f.label}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => applyFormat(f.apply)}
                  >
                    <Icon name={f.icon} size={17} />
                  </button>
                ))}
              </div>
            )}
            <textarea
              ref={bodyRef}
              className="editor-body"
              value={fields.body}
              onChange={(e) => update({ body: e.target.value })}
              placeholder={dailyPrompt(fields.entry_date)}
              aria-label="Write your entry"
              autoFocus={isNew}
              readOnly={trashed}
              spellCheck
            />
          </>
        ) : (
          <div className="editor-preview">
            {fields.body.trim() ? <Markdown className="entry-body">{fields.body}</Markdown> : <p className="muted">Nothing to preview yet.</p>}
          </div>
        )}

        <div className="editor-footer">
          <TagInput value={fields.tags} onChange={(tags) => update({ tags })} suggestions={(allTags ?? []).map((t) => t.tag)} />
          <span className="word-count muted">{plural(words, 'word')}</span>
        </div>
      </div>
    </div>
  )
}
