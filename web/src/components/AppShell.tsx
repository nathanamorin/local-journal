import { useEffect, useState, type ReactNode } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router'
import { Icon, type IconName } from './Icon'
import { api } from '../lib/api'
import { useResource } from '../lib/resource'
import { initials } from '../lib/format'
import { useHotkey } from '../lib/hotkeys'
import { useOnline } from '../lib/pwa'

const NAV: { to: string; label: string; icon: IconName; end?: boolean }[] = [
  { to: '/', label: 'Journal', icon: 'journal', end: true },
  { to: '/calendar', label: 'Calendar', icon: 'calendar' },
  { to: '/notes', label: 'Notes', icon: 'notes' },
]

function UserBadge() {
  const { data: user } = useResource('me', api.me)
  const [pictureFailed, setPictureFailed] = useState(false)
  const label = user ? user.name || user.username || user.email || user.user_id : ''
  return (
    <NavLink to="/settings" className="user-badge" title={label ? `${label} · Settings` : 'Settings'}>
      <span className="visually-hidden">Settings</span>
      {user?.picture && !pictureFailed ? (
        <img className="avatar" src={user.picture} alt="" referrerPolicy="no-referrer" onError={() => setPictureFailed(true)} />
      ) : (
        <span className="avatar avatar-fallback" aria-hidden="true">
          {user ? initials(label) : ''}
        </span>
      )}
      <Icon name="settings" size={18} className="user-badge-gear" />
    </NavLink>
  )
}

export function AppShell({ children }: { children: ReactNode }) {
  const location = useLocation()
  const navigate = useNavigate()
  const online = useOnline()
  const inEditor = /^\/entries\/[^/]+\/edit$/.test(location.pathname)

  // Move focus to the main region on navigation so keyboard and
  // screen-reader users land on the new page, and reset scroll.
  useEffect(() => {
    window.scrollTo(0, 0)
    document.getElementById('main')?.focus({ preventScroll: true })
  }, [location.pathname])

  useHotkey('n', () => navigate('/entries/new'), !inEditor)

  const showFab = !inEditor && (location.pathname === '/' || location.pathname === '/calendar')

  return (
    <div className={`shell ${inEditor ? 'shell-editor' : ''}`}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/" className="brand" aria-label="Journal home">
            <span className="brand-mark" aria-hidden="true">
              <Icon name="journal" size={18} strokeWidth={2} />
            </span>
            <span className="brand-name">Journal</span>
          </Link>
          <nav className="topnav" aria-label="Main">
            {NAV.map((item) => (
              <NavLink key={item.to} to={item.to} end={item.end} className="topnav-link">
                <Icon name={item.icon} size={18} />
                {item.label}
              </NavLink>
            ))}
          </nav>
          <div className="topbar-actions">
            <Link to="/entries/new" className="btn btn-primary btn-sm topbar-new" title="New entry (N)">
              <Icon name="plus" size={18} />
              New entry
            </Link>
            <UserBadge />
          </div>
        </div>
      </header>
      {!online && (
        <div className="offline-banner" role="status">
          <Icon name="cloudOff" size={16} /> You're offline. Recently viewed pages are available, and edits are kept on this
          device until you reconnect.
        </div>
      )}
      <main id="main" className="main" tabIndex={-1}>
        {children}
      </main>
      {showFab && (
        <Link to="/entries/new" className="fab" aria-label="New entry">
          <Icon name="plus" size={26} strokeWidth={2.2} />
        </Link>
      )}
      <nav className="tabbar" aria-label="Main">
        {[...NAV, { to: '/settings', label: 'Settings', icon: 'settings' as IconName }].map((item) => (
          <NavLink key={item.to} to={item.to} end={item.to === '/'} className="tabbar-link">
            <Icon name={item.icon} size={22} />
            <span>{item.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
