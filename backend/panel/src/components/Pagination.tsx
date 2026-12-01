import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

export const PAGE_SIZE_OPTIONS = [10, 20, 50, 100]

/** How many rows one list shows per page. The choice is remembered in this browser, per list. */
export function usePageSize(listKey: string, fallback = 10): [number, (size: number) => void] {
  const storageKey = `a1tex.pageSize.${listKey}`
  const [chosen, setChosen] = useState<Record<string, number>>({})

  let pageSize = chosen[storageKey]
  if (!pageSize) {
    pageSize = fallback
    try {
      const saved = Number(localStorage.getItem(storageKey))
      if (PAGE_SIZE_OPTIONS.includes(saved)) pageSize = saved
    } catch {
      // Storage blocked (private window): the default is used.
    }
  }

  const setPageSize = (size: number) => {
    try { localStorage.setItem(storageKey, String(size)) } catch { /* not remembered, still applied */ }
    setChosen(prev => ({ ...prev, [storageKey]: size }))
  }
  return [pageSize, setPageSize]
}

/** Page numbers to offer: first, last and the ones around the current page, with gaps in between. */
function pageWindow(page: number, totalPages: number): Array<number | 'gap'> {
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, i) => i + 1)

  const wanted = new Set([1, totalPages, page - 1, page, page + 1])
  if (page <= 3) [2, 3, 4].forEach(n => wanted.add(n))
  if (page >= totalPages - 2) [totalPages - 1, totalPages - 2, totalPages - 3].forEach(n => wanted.add(n))

  const pages = [...wanted].filter(n => n >= 1 && n <= totalPages).sort((a, b) => a - b)
  const out: Array<number | 'gap'> = []
  pages.forEach((n, i) => {
    if (i > 0 && n - pages[i - 1] > 1) out.push('gap')
    out.push(n)
  })
  return out
}

type PageSizeSelectProps = {
  pageSize: number
  onPageSizeChange: (size: number) => void
  /** Called with 1 after a new size is chosen, so the list starts again from its first page. */
  onPageChange: (page: number) => void
  compact?: boolean
  className?: string
}

/** "Show N entries" chooser. It sits above the list, where it is seen before scrolling. */
export function PageSizeSelect({ pageSize, onPageSizeChange, onPageChange, compact = false, className = '' }: PageSizeSelectProps) {
  const sizes = PAGE_SIZE_OPTIONS.includes(pageSize) ? PAGE_SIZE_OPTIONS : [...PAGE_SIZE_OPTIONS, pageSize].sort((a, b) => a - b)
  return (
    <label className={`flex shrink-0 items-center gap-2 font-semibold text-[var(--muted)] ${compact ? 'text-[11.5px]' : 'text-[13.5px]'} ${className}`}>
      Show
      <select
        value={pageSize}
        onChange={e => {
          onPageSizeChange(Number(e.target.value))
          onPageChange(1)
        }}
        aria-label="Entries per page"
        className={`cursor-pointer rounded-lg border border-[var(--line)] bg-white font-semibold text-[var(--text)] outline-none transition-colors hover:border-[var(--burgundy)] focus:border-[var(--burgundy)] ${compact ? 'px-1.5 py-0.5 text-[11.5px]' : 'px-2.5 py-1.5 text-[13.5px]'}`}
      >
        {sizes.map(size => <option key={size} value={size}>{size}</option>)}
      </select>
      entries
    </label>
  )
}

/** The strip above a list that holds the "Show N entries" chooser; anything passed as children sits on the right. */
export function PageSizeBar({ children, ...select }: PageSizeSelectProps & { children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] px-5 py-3">
      <PageSizeSelect {...select} />
      {children}
    </div>
  )
}

type PaginationProps = {
  page: number
  pageSize: number
  /** Number of rows across all pages. */
  total: number
  onPageChange: (page: number) => void
  /** Small version for narrow boxes: arrows only, no page numbers. */
  compact?: boolean
  className?: string
}

/** List footer: "Showing X to Y of Z entries" and the page buttons. */
export default function Pagination({ page, pageSize, total, onPageChange, compact = false, className = '' }: PaginationProps) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  // Rows were deleted or the page size grew: step back to the last page that still exists.
  useEffect(() => {
    if (total > 0 && page > totalPages) onPageChange(totalPages)
  }, [total, page, totalPages]) // eslint-disable-line react-hooks/exhaustive-deps

  if (total <= 0) return null

  const from = Math.min((page - 1) * pageSize + 1, total)
  const to = Math.min(page * pageSize, total)

  const text = compact ? 'text-[11.5px]' : 'text-[13px]'
  const navBtn = `inline-flex items-center gap-1 rounded-full border border-[var(--line)] bg-white font-semibold text-[var(--text)] transition-colors hover:bg-[var(--burgundy-soft)] disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-white ${compact ? 'px-2 py-1 text-[11.5px]' : 'px-3 py-1.5 text-[13px]'}`
  const numBtn = 'h-8 min-w-8 rounded-full px-2 text-[13px] font-semibold transition-colors'

  return (
    <div className={`flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-[var(--line)] ${compact ? 'px-3 py-2' : 'px-5 py-3.5'} ${className}`}>
      <p className={`font-semibold text-[var(--muted)] ${text}`}>
        Showing <span className="text-[var(--text)]">{from}</span> to <span className="text-[var(--text)]">{to}</span> of{' '}
        <span className="text-[var(--text)]">{total}</span> {total === 1 ? 'entry' : 'entries'}
      </p>

      {totalPages > 1 && (
        <nav className="flex flex-wrap items-center gap-1.5" aria-label="Pages">
          <button type="button" className={navBtn} disabled={page <= 1} onClick={() => onPageChange(Math.max(1, page - 1))} aria-label="Previous page">
            <ChevronLeft className={compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
            {!compact && 'Prev'}
          </button>

          {compact ? (
            <span className="px-1 text-[11.5px] font-semibold text-[var(--muted)]">{page} / {totalPages}</span>
          ) : pageWindow(page, totalPages).map((entry, i) => entry === 'gap' ? (
            <span key={`gap-${i}`} className="px-1 text-[13px] text-[var(--muted)]">…</span>
          ) : (
            <button
              key={entry}
              type="button"
              onClick={() => onPageChange(entry)}
              aria-current={entry === page ? 'page' : undefined}
              className={`${numBtn} ${entry === page
                ? 'bg-[var(--burgundy)] text-white'
                : 'text-[var(--text)] hover:bg-[var(--burgundy-soft)]'}`}
            >
              {entry}
            </button>
          ))}

          <button type="button" className={navBtn} disabled={page >= totalPages} onClick={() => onPageChange(Math.min(totalPages, page + 1))} aria-label="Next page">
            {!compact && 'Next'}
            <ChevronRight className={compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
          </button>
        </nav>
      )}
    </div>
  )
}
