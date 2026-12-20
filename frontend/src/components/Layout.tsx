import type { ReactNode } from 'react'
import { NavLink } from 'react-router'
import { useDashboard } from '../api/queries'
import { Icon, type IconName } from './Icon'

type NavItem = { label: string; icon: IconName } & (
  | { to: string } // migrated to React
  | { legacyHref: string } // still served by the old UI until migrated
)

const navItems: NavItem[] = [
  { label: 'Dashboard', icon: 'grid', to: '/' },
  { label: 'Invoices', icon: 'receipt', legacyHref: '/#invoices' },
  { label: 'Review Queue', icon: 'checklist', legacyHref: '/#queue' },
  { label: 'Reports', icon: 'chart', legacyHref: '/#reports' },
]

const todayLabel = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
}).format(new Date())

export function Layout({ title, children }: { title: string; children: ReactNode }) {
  const pending = useDashboard().data?.kpis.pending_reviews ?? 0

  return (
    <>
      <aside className="sidebar" aria-label="Main navigation">
        <NavLink className="brand" to="/" aria-label="LedgerLens dashboard">
          <span className="brand-mark" aria-hidden="true">L</span>
          <span className="brand-name">LedgerLens</span>
        </NavLink>
        <div className="workspace-label">FINANCE WORKSPACE</div>
        <nav className="primary-nav">
          {navItems.map((item) => {
            const content = (
              <>
                <Icon name={item.icon} />
                <span>{item.label}</span>
                {item.label === 'Review Queue' && pending > 0 && <span className="nav-count">{pending}</span>}
              </>
            )
            return 'to' in item ? (
              <NavLink
                key={item.label}
                to={item.to}
                end
                className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}
              >
                {content}
              </NavLink>
            ) : (
              <a key={item.label} className="nav-link" href={item.legacyHref}>
                {content}
              </a>
            )
          })}
        </nav>
        <div className="sidebar-footer">
          <span className="connection-dot" />
          <span>Workspace data</span>
        </div>
      </aside>
      <div className="app-shell">
        <header className="topbar">
          <div>
            <h1 id="page-title">{title}</h1>
          </div>
          <div className="topbar-meta">
            <span className="today-label">{todayLabel}</span>
            <span className="avatar" aria-label="Finance team">FT</span>
          </div>
        </header>
        <main className="page-content">{children}</main>
      </div>
    </>
  )
}
