/** Small dependency-free charts for the dashboard: a donut with legend and a horizontal bar list. */
import { useState } from 'react'

/** Fixed categorical order (validated for colour-blind separation). Assign by position, never cycle. */
export const SERIES = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#6250d6']

export type Slice = { label: string; value: number; color: string }

/** Donut with the total in the middle and a legend listing every slice with its count and share. */
export function DonutChart({ data, loading, centerLabel = 'Total' }: { data: Slice[]; loading?: boolean; centerLabel?: string }) {
  const [hover, setHover] = useState<number | null>(null)
  const total = data.reduce((sum, slice) => sum + slice.value, 0)
  const size = 180
  const r = 70
  const stroke = 24
  const C = 2 * Math.PI * r
  const gap = data.filter(slice => slice.value > 0).length > 1 ? 2 : 0 // 2px surface gap between segments

  if (loading) {
    return <div className="mx-auto animate-pulse rounded-full bg-[var(--track)]" style={{ width: size, height: size }} />
  }

  let offset = 0
  const active = hover !== null ? data[hover] : null

  return (
    <div className="flex flex-col items-center gap-6 sm:flex-row">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          role="img"
          aria-label={data.map(slice => `${slice.label}: ${slice.value}`).join(', ')}
        >
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} style={{ stroke: 'var(--track)' }} />
          {total > 0 &&
            data.map((slice, i) => {
              const length = (slice.value / total) * C
              const dash = Math.max(0, length - gap)
              const segment = slice.value > 0 && (
                <circle
                  key={slice.label}
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  fill="none"
                  stroke={slice.color}
                  strokeWidth={hover === i ? stroke + 4 : stroke}
                  strokeDasharray={`${dash} ${C - dash}`}
                  strokeDashoffset={-offset}
                  transform={`rotate(-90 ${size / 2} ${size / 2})`}
                  style={{ cursor: 'pointer', transition: 'stroke-width 120ms ease', opacity: hover === null || hover === i ? 1 : 0.45 }}
                  onMouseEnter={() => setHover(i)}
                  onMouseLeave={() => setHover(null)}
                />
              )
              offset += length
              return segment
            })}
        </svg>
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
          <div>
            <p className="text-[26px] font-extrabold leading-[1.1] tabular-nums text-[var(--text)]">
              {(active ? active.value : total).toLocaleString('en-IN')}
            </p>
            <p className="mx-auto max-w-[100px] text-[12.5px] text-[var(--muted)]">{active ? active.label : centerLabel}</p>
          </div>
        </div>
      </div>

      <ul className="m-0 w-full flex-1 list-none space-y-1 p-0">
        {data.map((slice, i) => (
          <li
            key={slice.label}
            className={`flex cursor-default items-center gap-2.5 rounded-md px-2 py-1 text-[13.5px] text-[var(--text)] ${hover === i ? 'bg-[var(--burgundy-soft)]' : ''}`}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
          >
            <span aria-hidden className="h-3 w-3 shrink-0 rounded-[3px]" style={{ background: slice.color }} />
            <span className="flex-1">{slice.label}</span>
            <span className="font-bold tabular-nums">{slice.value.toLocaleString('en-IN')}</span>
            <span className="w-10 text-right text-[12.5px] tabular-nums text-[var(--muted)]">
              {total ? Math.round((slice.value / total) * 100) : 0}%
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export type Bar = { label: string; value: number; display?: string; hint?: string }

/** Horizontal single-series bars, value labelled at the end. Hovering a row shows its hint. */
export function BarList({ data, loading, color = 'var(--burgundy)', rows = 5 }: { data: Bar[]; loading?: boolean; color?: string; rows?: number }) {
  if (loading) {
    return (
      <div className="space-y-3">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="h-7 animate-pulse rounded-md bg-[var(--track)]" />
        ))}
      </div>
    )
  }

  const max = Math.max(1, ...data.map(bar => bar.value))

  return (
    <div className="space-y-3">
      {data.map(bar => (
        <div key={bar.label} className="group" title={bar.hint}>
          <div className="mb-1 flex justify-between gap-2 text-[13px] text-[var(--text)]">
            <span className="min-w-0 truncate">{bar.label}</span>
            <span className="whitespace-nowrap font-bold tabular-nums">{bar.display ?? bar.value.toLocaleString('en-IN')}</span>
          </div>
          <div
            className="h-3 overflow-hidden rounded-md bg-[var(--track)]"
            role="img"
            aria-label={`${bar.label}: ${bar.display ?? bar.value}`}
          >
            <div
              className="h-full rounded-r transition-[width,filter] duration-300 group-hover:brightness-110"
              style={{ width: `${(bar.value / max) * 100}%`, minWidth: bar.value > 0 ? 6 : 0, background: color }}
            />
          </div>
        </div>
      ))}
    </div>
  )
}
