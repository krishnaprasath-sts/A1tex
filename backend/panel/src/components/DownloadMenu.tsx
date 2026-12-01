import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Download, Loader2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

export type DownloadOption = {
  key: string
  label: string
  /** Second line under the label, e.g. the file type. */
  hint?: string
  Icon: LucideIcon
  /** Tailwind text colour for the icon, e.g. "text-emerald-600". */
  iconClass?: string
  onSelect: () => Promise<unknown> | void
}

const MENU_WIDTH = 264

/** One "Download" button that opens a menu of every file the page can export. */
export default function DownloadMenu({ options, label = 'Download' }: { options: DownloadOption[]; label?: string }) {
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [position, setPosition] = useState({ top: 0, left: 0 })

  // The menu is drawn on <body> so a card with overflow hidden cannot cut it off.
  useLayoutEffect(() => {
    if (!open || !buttonRef.current) return
    const rect = buttonRef.current.getBoundingClientRect()
    const left = Math.max(8, Math.min(rect.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8))
    setPosition({ top: rect.bottom + 6, left })
  }, [open])

  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (buttonRef.current?.contains(target) || menuRef.current?.contains(target)) return
      close()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      close()
      buttonRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [open])

  if (options.length === 0) return null

  async function choose(option: DownloadOption) {
    setOpen(false)
    setBusyKey(option.key)
    try {
      await option.onSelect()
    } catch {
      // The download helpers surface their own errors; nothing more to show here.
    } finally {
      setBusyKey(null)
    }
  }

  const busy = busyKey !== null

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        disabled={busy}
        onClick={() => setOpen(prev => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="admin-btn-primary"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
        {busy ? 'Preparing…' : label}
        <ChevronDown className={`h-4 w-4 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && createPortal(
        <div
          ref={menuRef}
          role="menu"
          aria-label={label}
          className="admin-menu fixed z-[70] p-1.5"
          style={{ top: position.top, left: position.left, width: MENU_WIDTH }}
        >
          {options.map(option => (
            <button
              key={option.key}
              type="button"
              role="menuitem"
              onClick={() => choose(option)}
              className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-[var(--burgundy-soft)] focus-visible:bg-[var(--burgundy-soft)] focus-visible:outline-none"
            >
              <option.Icon className={`h-[18px] w-[18px] shrink-0 ${option.iconClass || 'text-[var(--muted)]'}`} />
              <span className="min-w-0">
                <span className="block text-[13.5px] font-semibold text-[var(--text)]">{option.label}</span>
                {option.hint && <span className="block text-[12px] text-[var(--muted)]">{option.hint}</span>}
              </span>
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  )
}
