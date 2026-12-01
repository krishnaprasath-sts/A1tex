import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { LucideIcon } from 'lucide-react'

/** Gradient fills for dashboard stat cards. White text passes contrast (4.5:1) on every stop. */
export const STAT_GRADIENTS = {
  green: 'linear-gradient(135deg, #2A8538 0%, #1F6F2E 100%)',
  olive: 'linear-gradient(135deg, #76761E 0%, #5C5C14 100%)',
  pink: 'linear-gradient(135deg, #C8246B 0%, #A3154F 100%)',
  violet: 'linear-gradient(135deg, #8B45E0 0%, #6A28C4 100%)',
  teal: 'linear-gradient(135deg, #0F7F75 0%, #0B655C 100%)',
} as const

export type StatColor = keyof typeof STAT_GRADIENTS

type Props = {
  label: string
  value: ReactNode
  Icon: LucideIcon
  color: StatColor
  /** Where the headline number drills down to. */
  to?: string
  loading?: boolean
  hint?: ReactNode
  /** Extra rows under the headline, e.g. a breakdown with its own links. */
  children?: ReactNode
}

function valueSizeClass(value: ReactNode) {
  if (typeof value !== 'string') return 'text-[24px] sm:text-[28px]'
  if (value.length > 11) return 'text-[17px] sm:text-[22px]'
  if (value.length > 8) return 'text-[20px] sm:text-[24px]'
  return 'text-[24px] sm:text-[28px]'
}

/** Colourful gradient stat tile: icon square, big number, label, decorative circle. */
export default function StatCard({ label, value, Icon, color, to, loading, hint, children }: Props) {
  const headline = (
    <>
      <span aria-hidden className="mb-2 grid h-9 w-9 place-items-center rounded-[10px] bg-white/[0.22]">
        <Icon className="h-[19px] w-[19px]" />
      </span>
      {loading ? (
        <span className="block h-[31px] w-20 animate-pulse rounded-md bg-white/30" />
      ) : (
        <span className={`block whitespace-nowrap font-extrabold leading-[1.1] tracking-[-0.02em] tabular-nums ${valueSizeClass(value)}`}>
          {value}
        </span>
      )}
      <span className="mt-0.5 block text-[12.5px] font-medium sm:text-[13.5px]">{label}</span>
      {hint && <span className="mt-0.5 block text-[12.5px] leading-snug text-white/90">{hint}</span>}
    </>
  )

  return (
    <article
      className={`relative flex h-full min-h-[104px] flex-col overflow-hidden rounded-[18px] p-3.5 text-white shadow-[0_12px_28px_rgba(15,40,60,0.12)] transition-[transform,box-shadow] duration-200 sm:min-h-[116px] sm:p-4 ${
        to ? 'hover:-translate-y-[3px] hover:shadow-[0_16px_36px_rgba(15,40,60,0.22)]' : ''
      }`}
      style={{ background: STAT_GRADIENTS[color] }}
    >
      {/* Decorative circle, top-right */}
      <span aria-hidden className="pointer-events-none absolute -right-10 -top-[55px] h-[140px] w-[140px] rounded-full bg-white/[0.13]" />

      {to ? (
        <Link to={to} className="relative block rounded-lg text-white no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
          {headline}
        </Link>
      ) : (
        <div className="relative">{headline}</div>
      )}

      {children && <div className="relative mt-auto pt-3">{children}</div>}
    </article>
  )
}
