import { useCallback, useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, ChevronDown, LogOut, Menu, X } from 'lucide-react'
import { getMaintenanceMode, getOrderPipelineCounts } from '../services/api'
import { isSidebarSection, sidebarItems, type SidebarEntry } from '../app/resources'
import { useAdminAuth } from '../contexts/AdminAuthContext'

const SIDEBAR_WIDTH = 236
const COLLAPSE_KEY = 'a1tex.sidebarCollapsed'
/** Sidebar open/close timing, shared by the sidebar and the content so they move together. */
const SLIDE = '260ms cubic-bezier(0.4, 0, 0.2, 1)'

// Built once: creating Intl formatters every second is wasted work.
const CLOCK_DATE = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })
const CLOCK_TIME = new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

/** Live date-time pill in the top bar (desktop only). */
function Clock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])
  return (
    <div className="whitespace-nowrap rounded-full bg-[var(--track)] px-4 py-1.5 text-[12.5px] tabular-nums text-[var(--text)]">
      {`${CLOCK_DATE.format(now)} · ${CLOCK_TIME.format(now)}`}
    </div>
  )
}

function initialsOf(name: string) {
  const letters = name.split(/\s+/).filter(Boolean).map(word => word[0]).join('').slice(0, 2).toUpperCase()
  return letters || 'A1'
}

function roleLabel(role: string) {
  return role.replace(/[_-]+/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase())
}

function readCollapsed() {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === '1'
  } catch {
    return false
  }
}

export default function AdminLayout() {
  const navigate = useNavigate()
  const location = useLocation()
  const { admin, hasPermission, logout: logoutAdmin } = useAdminAuth()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const [accountOpen, setAccountOpen] = useState(false)
  // Sections the admin opened or closed by hand. Otherwise a section is open while one of its pages is open.
  const [sectionsOpen, setSectionsOpen] = useState<Record<string, boolean>>({})
  const accountRef = useRef<HTMLDivElement>(null)

  const canViewOrders = hasPermission('view_orders')
  const { data: countsData } = useQuery({
    queryKey: ['order-pipeline-counts'],
    queryFn: getOrderPipelineCounts,
    enabled: canViewOrders,
    staleTime: 60000,
    refetchInterval: 60000,
    refetchOnWindowFocus: false,
  })
  const counts = countsData?.counts || {}

  // A closed shop sells nothing, so every admin is reminded on every page while maintenance mode is on.
  const { data: maintenance } = useQuery({
    queryKey: ['maintenance-mode'],
    queryFn: getMaintenanceMode,
    staleTime: 60000,
    refetchInterval: 60000,
  })

  const closeMobile = useCallback(() => setMobileOpen(false), [])

  useEffect(() => {
    if (!accountOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (!accountRef.current?.contains(event.target as Node)) setAccountOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setAccountOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [accountOpen])

  function toggleSidebar() {
    setCollapsed(prev => {
      try {
        localStorage.setItem(COLLAPSE_KEY, prev ? '0' : '1')
      } catch {
        /* storage unavailable: keep in memory only */
      }
      return !prev
    })
  }

  async function logout() {
    setAccountOpen(false)
    await logoutAdmin()
    navigate('/login', { replace: true })
  }

  const isUnder = (path: string) => location.pathname === path || location.pathname.startsWith(`${path}/`)

  // Entries the signed-in admin may see, with sections reduced to their visible children.
  const visibleEntries: SidebarEntry[] = []
  for (const entry of sidebarItems) {
    if (isSidebarSection(entry)) {
      const children = entry.children.filter(child => !child.permission || hasPermission(child.permission))
      if (children.length > 0) visibleEntries.push({ ...entry, children })
    } else if (!entry.permission || hasPermission(entry.permission)) {
      visibleEntries.push(entry)
    }
  }

  // Consecutive entries with the same group share one heading.
  const groups: { title: string; entries: SidebarEntry[] }[] = []
  for (const entry of visibleEntries) {
    const title = entry.group || ''
    const last = groups[groups.length - 1]
    if (last && last.title === title) last.entries.push(entry)
    else groups.push({ title, entries: [entry] })
  }

  const adminName = admin?.name?.trim() || 'Admin'
  const adminRole = roleLabel(admin?.role || 'admin')

  const sidebarContent = (
    <div className="admin-sidebar flex h-full flex-col">
      {/* Brand: the logo is dark-on-light, so it sits in a white box. */}
      <div className="flex justify-center px-5 pb-2 pt-5">
        <div className="rounded-2xl bg-white px-3.5 py-2.5 shadow-[0_6px_16px_rgba(0,0,0,0.18)]">
          <img src="/logo.png" alt="A1 TEX" className="h-10 w-auto object-contain" />
        </div>
      </div>

      <nav aria-label="Main" className="admin-sidebar-scroll flex-1 overflow-y-auto overflow-x-hidden px-3.5 pb-4">
        {groups.map(group => (
          <div key={group.title || group.entries[0].label} className="mt-3.5">
            {group.title && (
              <p className="mb-1 px-3 text-[11px] font-semibold uppercase leading-7 tracking-[0.14em] text-white/60">
                {group.title}
              </p>
            )}

            {group.entries.map(entry => {
              if (!isSidebarSection(entry)) {
                return (
                  <NavLink
                    key={entry.path}
                    to={entry.path}
                    end={entry.path === '/'}
                    onClick={closeMobile}
                    className={({ isActive }) => `admin-nav-item ${isActive ? 'is-active' : ''}`}
                  >
                    <entry.Icon className="h-5 w-5" />
                    <span className="flex-1 truncate">{entry.label}</span>
                  </NavLink>
                )
              }

              const hasActive = entry.children.some(child => isUnder(child.path))
              const isOpen = sectionsOpen[entry.label] ?? hasActive
              const listId = `nav-section-${entry.label.replace(/\W+/g, '-').toLowerCase()}`

              return (
                <div key={entry.label}>
                  <button
                    type="button"
                    onClick={() => setSectionsOpen(prev => ({ ...prev, [entry.label]: !isOpen }))}
                    aria-expanded={isOpen}
                    aria-controls={listId}
                    className={`admin-nav-item ${hasActive && !isOpen ? 'bg-white/10' : ''}`}
                  >
                    <entry.Icon className="h-5 w-5" />
                    <span className="flex-1 truncate">{entry.label}</span>
                    <ChevronDown
                      aria-hidden
                      className={`h-4 w-4 !text-white/70 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
                    />
                  </button>

                  {isOpen && (
                    <div id={listId} className="mb-1 ml-3.5 border-l border-white/15 pl-1.5">
                      {entry.children.map(child => {
                        const count = child.badgeKey ? (counts[child.badgeKey] ?? 0) : 0
                        return (
                          <NavLink
                            key={child.path}
                            to={child.path}
                            onClick={closeMobile}
                            className={({ isActive }) => `admin-nav-item is-nested ${isActive ? 'is-active' : ''}`}
                          >
                            <child.Icon className="h-[18px] w-[18px]" />
                            <span className="flex-1 truncate">{child.label}</span>
                            {count > 0 && (
                              <span className="admin-nav-badge">
                                {count}
                              </span>
                            )}
                          </NavLink>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        ))}
      </nav>

      <div className="mx-4 border-t border-white/10" />
      <p className="truncate px-6 py-3.5 text-[12px] text-white/60">A1 Tex · {adminRole}</p>
    </div>
  )

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      {/* Desktop sidebar: stays mounted and slides out of view when hidden, so open/close animates. */}
      <aside
        aria-hidden={collapsed}
        className="fixed inset-y-0 left-0 z-30 hidden lg:block"
        style={{
          width: SIDEBAR_WIDTH,
          transform: collapsed ? `translateX(-${SIDEBAR_WIDTH}px)` : 'translateX(0)',
          visibility: collapsed ? 'hidden' : 'visible',
          transition: `transform ${SLIDE}, visibility ${SLIDE}`,
        }}
      >
        {sidebarContent}
      </aside>

      {/* Mobile backdrop */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-40 bg-black/45 lg:hidden" onClick={closeMobile} />
      ) : null}

      {/* Mobile drawer */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 transition-transform duration-300 lg:hidden ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
        style={{ width: SIDEBAR_WIDTH }}
      >
        <button
          type="button"
          onClick={closeMobile}
          className="absolute left-full top-3 ml-2 rounded-lg bg-black/30 p-2 text-white transition-colors hover:bg-black/50"
          aria-label="Close menu"
        >
          <X className="h-5 w-5" />
        </button>
        {sidebarContent}
      </aside>

      {/* Main column. The left padding only applies from the lg breakpoint (see the class below). */}
      <div
        className="admin-main"
        style={{ ['--sidebar-offset' as string]: collapsed ? '0px' : `${SIDEBAR_WIDTH}px`, transition: `padding-left ${SLIDE}` }}
      >
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-[var(--line)] bg-[var(--panel)] px-4 lg:h-16 lg:px-6">
          {/* Desktop: hide / show the sidebar */}
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label={collapsed ? 'Show menu' : 'Hide menu'}
            className="hidden h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[10px] text-[var(--text)] transition-colors hover:text-[var(--burgundy)] lg:flex"
          >
            <Menu className="h-5 w-5" />
          </button>
          {/* Mobile: open the drawer */}
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open menu"
            className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[10px] text-[var(--text)] transition-colors hover:text-[var(--burgundy)] lg:hidden"
          >
            <Menu className="h-5 w-5" />
          </button>

          <img src="/logo.png" alt="A1 TEX" className="h-8 w-auto object-contain lg:hidden" />

          <div className="hidden flex-1 justify-center lg:flex">
            <Clock />
          </div>
          <div className="flex-1 lg:hidden" />

          {/* Account */}
          <div ref={accountRef} className="relative">
            <button
              type="button"
              onClick={() => setAccountOpen(prev => !prev)}
              aria-label="Account menu"
              aria-haspopup="menu"
              aria-expanded={accountOpen}
              className="flex items-center gap-3 rounded-full py-1 pl-0 sm:pl-3"
            >
              <span className="hidden text-right sm:block">
                <span className="block text-[13.5px] font-bold leading-tight text-[var(--text)]">{adminName}</span>
                <span className="block text-[12px] text-[var(--muted)]">{adminRole}</span>
              </span>
              <span className="flex h-[38px] w-[38px] items-center justify-center rounded-full bg-[#6b2170] text-[14px] font-bold text-white shadow-[0_6px_16px_rgba(107,33,112,0.35)]">
                {initialsOf(adminName)}
              </span>
            </button>

            {accountOpen && (
              <div role="menu" className="admin-menu absolute right-0 top-full z-40 mt-2 min-w-[230px] py-1.5">
                <div className="px-4 py-2">
                  <p className="text-[14px] font-semibold text-[var(--text)]">{adminName}</p>
                  {admin?.email && <p className="break-all text-[12.5px] text-[var(--muted)]">{admin.email}</p>}
                </div>
                <div className="my-1 border-t border-[var(--line)]" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={logout}
                  className="flex w-full items-center gap-3 px-4 py-2 text-left text-[13.5px] font-medium text-[var(--text)] transition-colors hover:bg-[var(--burgundy-soft)]"
                >
                  <LogOut className="h-4 w-4 text-[var(--muted)]" />
                  Sign out
                </button>
              </div>
            )}
          </div>
        </header>

        {maintenance?.enabled && (
          <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-amber-300 bg-amber-100 px-4 py-2.5 text-[13px] text-amber-950 lg:px-6">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
            <span><strong className="font-bold">The website is under maintenance.</strong> Customers cannot see the shop or place orders.</span>
            {hasPermission('manage_settings') && location.pathname !== '/maintenance' && (
              <NavLink to="/maintenance" className="font-bold underline underline-offset-2 hover:no-underline">Turn it off</NavLink>
            )}
          </div>
        )}

        <main className="px-4 py-5 md:px-6 md:py-6 lg:px-8 lg:py-7">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
