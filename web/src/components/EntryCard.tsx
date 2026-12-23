import { Link } from 'react-router'
import type { EntrySummary } from '../lib/types'
import { parseISODate, weekdayShort } from '../lib/dates'
import { moodInfo, plural, snippetParts } from '../lib/format'
import { Icon } from './Icon'

export function Snippet({ text }: { text: string }) {
  return (
    <>
      {snippetParts(text).map((p, i) => (p.match ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}
    </>
  )
}

// One entry in the timeline: a date block, then title, excerpt (or the
// search snippet), tags and mood. The whole card is one link.
export function EntryCard({ entry, showYear = false }: { entry: EntrySummary; showYear?: boolean }) {
  const d = parseISODate(entry.entry_date)
  const mood = moodInfo(entry.mood)
  const preview = entry.snippet ? <Snippet text={entry.snippet} /> : entry.excerpt
  return (
    <article className="entry-card">
      <Link to={`/entries/${entry.id}`} className="entry-card-link">
        <div className="entry-date" aria-hidden="true">
          <span className="entry-date-weekday">{weekdayShort(entry.entry_date)}</span>
          <span className="entry-date-day">{d.getDate()}</span>
          {showYear && <span className="entry-date-year">{d.getFullYear()}</span>}
        </div>
        <div className="entry-card-body">
          <h3 className="entry-card-title">
            <span className="visually-hidden">{entry.entry_date}: </span>
            {entry.title || <span className="untitled">{entry.excerpt ? 'Untitled' : 'Empty entry'}</span>}
            {entry.starred && <Icon name="star" size={15} filled className="entry-star" title="Starred" />}
          </h3>
          {preview && <p className="entry-card-excerpt">{preview}</p>}
          <div className="entry-card-meta">
            {mood && (
              <span className="entry-mood" title={`Mood: ${mood.label}`}>
                <span aria-hidden="true">{mood.emoji}</span>
                <span className="visually-hidden">Mood: {mood.label}</span>
              </span>
            )}
            {entry.tags.slice(0, 4).map((t) => (
              <span key={t} className="tag-chip">
                #{t}
              </span>
            ))}
            {entry.tags.length > 4 && <span className="muted">+{entry.tags.length - 4}</span>}
            <span className="entry-words">{plural(entry.word_count, 'word')}</span>
          </div>
        </div>
      </Link>
    </article>
  )
}
