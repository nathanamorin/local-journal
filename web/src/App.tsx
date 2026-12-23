import { Component, Suspense, lazy, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useParams, useSearchParams } from 'react-router'
import { AppShell } from './components/AppShell'
import { ToastProvider } from './components/Toast'
import { ErrorState } from './components/ui'
import { Journal } from './pages/Journal'
import { newId } from './lib/api'

// The journal is the landing page, so it ships in the main bundle; every
// other page loads on demand.
const EntryView = lazy(() => import('./pages/EntryView'))
const EntryEditor = lazy(() => import('./pages/EntryEditor'))
const CalendarPage = lazy(() => import('./pages/Calendar'))
const Notes = lazy(() => import('./pages/Notes'))
const Settings = lazy(() => import('./pages/Settings'))
const NotFound = lazy(() => import('./pages/NotFound'))

class ErrorBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  state = { error: null as unknown }
  static getDerivedStateFromError(error: unknown) {
    return { error }
  }
  render() {
    if (this.state.error) return <ErrorState error={this.state.error} onRetry={() => window.location.reload()} />
    return this.props.children
  }
}

function PageFallback() {
  return <div className="page-loading" aria-busy="true" aria-label="Loading" />
}

// /entries/new picks the new entry's ID up front, so the editor has a
// stable URL and its first autosave can create the entry idempotently.
function NewEntry() {
  const [params] = useSearchParams()
  params.set('new', '1')
  return <Navigate to={`/entries/${newId()}/edit?${params}`} replace />
}

function EditorRoute() {
  const { id } = useParams()
  // Remount per entry so state never leaks between entries.
  return <EntryEditor key={id} />
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Journal />} />
      <Route path="/entries/new" element={<NewEntry />} />
      <Route path="/entries/:id" element={<EntryView />} />
      <Route path="/entries/:id/edit" element={<EditorRoute />} />
      <Route path="/calendar" element={<CalendarPage />} />
      <Route path="/notes" element={<Notes />} />
      <Route path="/settings" element={<Settings />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AppShell>
          <ErrorBoundary>
            <Suspense fallback={<PageFallback />}>
              <AppRoutes />
            </Suspense>
          </ErrorBoundary>
        </AppShell>
      </ToastProvider>
    </BrowserRouter>
  )
}
