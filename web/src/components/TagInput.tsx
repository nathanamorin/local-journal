import { useId, useState, type KeyboardEvent } from 'react'
import { Icon } from './Icon'

export function normalizeTag(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^#+/, '')
    .split(/\s+/)
    .join('-')
    .replace(/[^\p{L}\p{N}_-]+/gu, '')
    .replace(/^[-_]+|[-_]+$/g, '')
}

interface Props {
  value: string[]
  onChange: (tags: string[]) => void
  suggestions?: string[]
  max?: number
}

// Chips plus a text field: Enter, comma or Tab adds a tag; Backspace in an
// empty field removes the last one. Suggestions come from tags in use.
export function TagInput({ value, onChange, suggestions = [], max = 20 }: Props) {
  const [text, setText] = useState('')
  const listId = useId()
  const inputId = useId()

  const add = (raw: string) => {
    const tag = normalizeTag(raw)
    setText('')
    if (!tag || value.includes(tag) || value.length >= max) return
    onChange([...value, tag])
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if ((e.key === 'Enter' || e.key === ',' || (e.key === 'Tab' && text)) && text.trim()) {
      e.preventDefault()
      add(text)
    } else if (e.key === 'Backspace' && !text && value.length) {
      onChange(value.slice(0, -1))
    }
  }

  const available = suggestions.filter((s) => !value.includes(s))

  return (
    <div className="tag-input" onClick={() => document.getElementById(inputId)?.focus()}>
      <Icon name="tag" size={16} className="tag-input-icon" />
      {value.map((t) => (
        <span key={t} className="tag-chip tag-chip-removable">
          #{t}
          <button
            type="button"
            aria-label={`Remove tag ${t}`}
            onClick={(e) => {
              e.stopPropagation()
              onChange(value.filter((x) => x !== t))
            }}
          >
            <Icon name="x" size={12} strokeWidth={2.4} />
          </button>
        </span>
      ))}
      <input
        id={inputId}
        value={text}
        onChange={(e) => {
          const v = e.target.value
          if (v.endsWith(',')) add(v.slice(0, -1))
          else setText(v)
        }}
        onKeyDown={onKeyDown}
        onBlur={() => text.trim() && add(text)}
        placeholder={value.length ? 'Add tag' : 'Add tags'}
        aria-label="Add tag"
        list={available.length ? listId : undefined}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="done"
      />
      {available.length > 0 && (
        <datalist id={listId}>
          {available.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      )}
    </div>
  )
}
