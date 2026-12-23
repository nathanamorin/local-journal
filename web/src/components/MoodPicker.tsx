import { MOODS } from '../lib/format'
import type { Mood } from '../lib/types'

interface Props {
  value: Mood | null
  onChange: (mood: Mood | null) => void
}

// A radio group of five moods; choosing the selected mood again clears it.
export function MoodPicker({ value, onChange }: Props) {
  return (
    <div className="mood-picker" role="radiogroup" aria-label="Mood">
      {MOODS.map((m) => {
        const selected = value === m.value
        return (
          <button
            key={m.value}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={m.label}
            title={selected ? `${m.label} (click to clear)` : m.label}
            className={`mood-option ${selected ? 'selected' : ''}`}
            onClick={() => onChange(selected ? null : (m.value as Mood))}
          >
            <span aria-hidden="true">{m.emoji}</span>
          </button>
        )
      })}
    </div>
  )
}
