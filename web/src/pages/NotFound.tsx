import { Link } from 'react-router'
import { EmptyState } from '../components/ui'

export default function NotFound() {
  return (
    <div className="page">
      <EmptyState
        icon="journal"
        title="Page not found"
        action={
          <Link to="/" className="btn btn-primary">
            Back to your journal
          </Link>
        }
      >
        That page doesn't exist. It may have been moved or deleted.
      </EmptyState>
    </div>
  )
}
