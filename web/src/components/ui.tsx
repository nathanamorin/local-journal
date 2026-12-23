import type { ReactNode } from 'react'
import { Icon, type IconName } from './Icon'
import { ApiError } from '../lib/api'

export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon: IconName
  title: string
  children?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="empty-state">
      <span className="empty-icon" aria-hidden="true">
        <Icon name={icon} size={28} />
      </span>
      <h2>{title}</h2>
      {children && <p className="muted">{children}</p>}
      {action}
    </div>
  )
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message = error instanceof Error ? error.message : 'Something went wrong.'
  const offline = error instanceof ApiError && error.isNetwork
  return (
    <div className="empty-state" role="alert">
      <span className="empty-icon empty-icon-danger" aria-hidden="true">
        <Icon name={offline ? 'cloudOff' : 'alert'} size={28} />
      </span>
      <h2>{offline ? "You're offline" : "Couldn't load this"}</h2>
      <p className="muted">{message}</p>
      {onRetry && (
        <button type="button" className="btn btn-secondary" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  )
}

export function SkeletonList({ rows = 3 }: { rows?: number }) {
  return (
    <div className="skeleton-list" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton-card">
          <div className="skeleton skeleton-date" />
          <div className="skeleton-lines">
            <div className="skeleton skeleton-line" style={{ width: '40%' }} />
            <div className="skeleton skeleton-line" />
            <div className="skeleton skeleton-line" style={{ width: '75%' }} />
          </div>
        </div>
      ))}
    </div>
  )
}

interface SegmentedProps<T extends string> {
  label: string
  value: T
  options: { value: T; label: string; icon?: IconName }[]
  onChange: (v: T) => void
  className?: string
  /** Show only icons on phones (labels stay available to screen readers). */
  compact?: boolean
}

export function Segmented<T extends string>({ label, value, options, onChange, className = '', compact = false }: SegmentedProps<T>) {
  return (
    <div className={`segmented ${className}`} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          className={value === o.value ? 'active' : ''}
          onClick={() => onChange(o.value)}
          aria-label={compact ? o.label : undefined}
        >
          {o.icon && <Icon name={o.icon} size={16} />}
          <span className={compact && o.icon ? 'seg-label-sm-hide' : undefined}>{o.label}</span>
        </button>
      ))}
    </div>
  )
}

export function TagChip({ tag, onClick, active }: { tag: string; onClick?: () => void; active?: boolean }) {
  if (!onClick) return <span className="tag-chip">#{tag}</span>
  return (
    <button type="button" className={`tag-chip tag-chip-button ${active ? 'active' : ''}`} onClick={onClick} aria-pressed={active}>
      #{tag}
    </button>
  )
}
