import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { Icon } from './Icon'

export interface ToastOptions {
  tone?: 'default' | 'error'
  action?: { label: string; onClick: () => void }
  duration?: number
}

type ToastFn = (message: string, opts?: ToastOptions) => void

const ToastContext = createContext<ToastFn>(() => {})

export function useToast() {
  return useContext(ToastContext)
}

interface ToastItem extends ToastOptions {
  id: number
  message: string
}

// Non-blocking feedback for saves/deletes/errors, announced via a polite
// live region; an optional action (e.g. Undo) gets its own button.
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const nextId = useRef(1)

  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), [])

  const toast = useCallback<ToastFn>(
    (message, { tone = 'default', action, duration } = {}) => {
      const id = nextId.current++
      setToasts((t) => [...t.slice(-2), { id, message, tone, action }])
      window.setTimeout(() => dismiss(id), duration ?? (action ? 7000 : 4000))
    },
    [dismiss],
  )

  const value = useMemo(() => toast, [toast])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-region" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.tone}`}>
            <Icon name={t.tone === 'error' ? 'alert' : 'check'} size={18} />
            <span className="toast-message">{t.message}</span>
            {t.action && (
              <button
                type="button"
                className="toast-action"
                onClick={() => {
                  t.action!.onClick()
                  dismiss(t.id)
                }}
              >
                {t.action.label}
              </button>
            )}
            <button type="button" className="icon-button icon-button-sm" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
              <Icon name="x" size={16} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}
