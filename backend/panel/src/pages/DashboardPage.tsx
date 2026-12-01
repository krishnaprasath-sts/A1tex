import { useQuery } from '@tanstack/react-query'
import {
  ArrowRight,
  Boxes,
  CalendarDays,
  CalendarRange,
  Image as ImageIcon,
  IndianRupee,
  Loader2,
  Package,
  ShoppingBag,
  Users,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Link } from 'react-router-dom'
import {
  getDashboardStats,
  getOrderPipelineCounts,
  getSalesStats,
  getSalesBreakdown,
  type StoreStat,
  type StoreStatKey,
} from '../services/api'
import { useState } from 'react'
import { useAdminAuth } from '../contexts/AdminAuthContext'
import StatCard, { type StatColor } from '../components/StatCard'
import { BarList, DonutChart, SERIES, type Slice } from '../components/Charts'

// Store Overview numbers go stale while the admin leaves the tab open.
const STATS_REFETCH_MS = 60_000
const STATS_STALE_MS = 30_000

/** How many products the "Top products" bars show; the table below lists them all. */
const TOP_PRODUCTS = 6

function formatCurrency(value: number): string {
  return `₹${Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
}

function plural(count: number, one: string): string {
  return `${count.toLocaleString('en-IN')} ${one}${count === 1 ? '' : 's'}`
}

function todayStr(): string {
  const d = new Date()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${mm}-${dd}`
}

/* ─── Store Overview card config ────────────────────────── */
/* Keyed by the backend's stable `key` (not the display label) so renaming a
   card's text can never silently drop it to the fallback style. */
type CardStyle = {
  color: StatColor
  Icon: LucideIcon
  /* Where the card's headline number drills down to. */
  to: string
  /* Per-meta drill-down routes; meta keys without an entry render as plain text. */
  metaLinks?: Record<string, string>
}

const cardConfig: Record<StoreStatKey, CardStyle> = {
  products: {
    color: 'violet',
    Icon: Package,
    to: '/products',
    metaLinks: { outOfStock: '/stock', lowStock: '/stock' },
  },
  categories: {
    color: 'teal',
    Icon: Boxes,
    to: '/categories',
    metaLinks: { parents: '/categories', subcategories: '/subcategories' },
  },
  customers: {
    color: 'green',
    Icon: Users,
    to: '/customers',
  },
  orders: {
    color: 'pink',
    Icon: ShoppingBag,
    to: '/orders',
    metaLinks: { delivered: '/orders/delivered' },
  },
  banners: {
    color: 'olive',
    Icon: ImageIcon,
    to: '/banners',
    metaLinks: { inactive: '/banners' },
  },
}

/* ─── Orders by stage (donut) ───────────────────────────── */
/* Nine pipeline stages are too many to tell apart in a donut, so neighbouring stages share a slice. */
const stageSlices: { label: string; keys: string[]; color: string }[] = [
  { label: 'New', keys: ['pending'], color: SERIES[0] },
  { label: 'Confirmed & packing', keys: ['confirmed', 'packing'], color: SERIES[1] },
  { label: 'On the way', keys: ['dispatched', 'out-for-delivery'], color: SERIES[2] },
  { label: 'Delivered', keys: ['delivered'], color: SERIES[3] },
  { label: 'Cancelled & returned', keys: ['cancelled', 'rto', 'returned'], color: SERIES[4] },
]

/* ─── Quick Actions ─────────────────────────────────────── */
const quickActions = [
  {
    to: '/products',
    Icon: Package,
    title: 'Products',
    description: 'Add, edit, or manage your saree catalog.',
    colorStyle: { color: '#6b2170', backgroundColor: 'rgba(107, 33, 112, 0.1)' },
  },
  {
    to: '/orders',
    Icon: ShoppingBag,
    title: 'Orders',
    description: 'View and process customer orders.',
    colorStyle: { color: '#6A28C4', backgroundColor: 'rgba(124, 92, 230, 0.12)' },
  },
  {
    to: '/banners',
    Icon: ImageIcon,
    title: 'Banners',
    description: 'Update hero banners and promotions.',
    colorStyle: { color: '#A3154F', backgroundColor: 'rgba(200, 36, 107, 0.1)' },
  },
  {
    to: '/categories',
    Icon: Boxes,
    title: 'Categories',
    description: 'Organize product categories and sections.',
    colorStyle: { color: '#0B655C', backgroundColor: 'rgba(15, 127, 117, 0.1)' },
  },
]

const cardClass = 'admin-card p-[18px]'
const cardTitleClass = 'text-[15px] font-bold text-[var(--text)]'
const sectionTitleClass = 'mb-3 text-[17px] font-bold tracking-[-0.01em] text-[var(--text)]'
const fieldLabelClass = 'text-[12.5px] font-semibold text-[var(--text)]'
const dateInputClass = 'h-10 rounded-xl border border-[var(--line)] bg-[var(--panel)] px-3 text-[13.5px] text-[var(--text)] outline-none transition-shadow focus:border-[var(--burgundy)] focus:ring-[3px] focus:ring-[var(--burgundy-soft)]'

/* ─── Skeleton Loaders ──────────────────────────────────── */
function TileSkeleton() {
  return <div className="h-[176px] w-full animate-pulse rounded-[18px] bg-[var(--track)]" />
}

/* ─── Store Overview Card ───────────────────────────────── */
function StoreStatCard({ stat }: { stat: StoreStat }) {
  const config = cardConfig[stat.key] ?? cardConfig.products
  const metaLinks = config.metaLinks ?? {}

  return (
    <StatCard
      label={stat.label}
      value={(stat.value ?? 0).toLocaleString('en-IN')}
      hint={stat.hint}
      Icon={config.Icon}
      color={config.color}
      to={config.to}
    >
      {stat.meta.length > 0 && (
        <dl className="m-0 space-y-0.5 border-t border-white/25 pt-2">
          {stat.meta.map((item) => {
            const row = (
              <>
                <dt className="truncate text-[12px] text-white/90">{item.label}</dt>
                <dd className="m-0 shrink-0 text-[12px] font-semibold tabular-nums text-white">
                  {item.value.toLocaleString('en-IN')}
                </dd>
              </>
            )
            const to = metaLinks[item.key]

            return to ? (
              <Link
                key={item.key}
                to={to}
                className="-mx-1 flex items-center justify-between gap-2 rounded px-1 py-0.5 no-underline transition-colors hover:bg-white/15"
              >
                {row}
              </Link>
            ) : (
              <div key={item.key} className="flex items-center justify-between gap-2 px-1 py-0.5">
                {row}
              </div>
            )
          })}
        </dl>
      )}
    </StatCard>
  )
}

/* ─── Dashboard Page ────────────────────────────────────── */
export default function DashboardPage() {
  const { admin, hasPermission } = useAdminAuth()
  const canViewOrders = hasPermission('view_orders')

  const { data, isLoading, isFetching: statsFetching, error: statsError } = useQuery({
    queryKey: ['dashboard'],
    queryFn: getDashboardStats,
    refetchInterval: STATS_REFETCH_MS,
    staleTime: STATS_STALE_MS,
  })

  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [appliedRange, setAppliedRange] = useState<{ from: string; to: string } | null>(null)
  const today = todayStr()

  const {
    data: salesData,
    isLoading: salesLoading,
    isFetching: salesFetching,
    error: salesError,
  } = useQuery({
    queryKey: ['dashboard-sales', appliedRange?.from, appliedRange?.to],
    queryFn: () => getSalesStats(appliedRange?.from, appliedRange?.to),
  })

  // Validation runs on the raw picker values so the Apply button reflects
  // whatever the admin currently has selected, even before they click Apply.
  let rangeValidationError: string | null = null
  if (fromDate && toDate) {
    if (fromDate > toDate) {
      rangeValidationError = '"From" date must be on or before "To" date.'
    } else if (fromDate > today || toDate > today) {
      rangeValidationError = 'Date range cannot be in the future.'
    }
  }

  const canApplyRange = Boolean(fromDate && toDate) && !rangeValidationError

  function handleApplyRange() {
    if (!canApplyRange) return
    setAppliedRange({ from: fromDate, to: toDate })
  }

  function handleClearRange() {
    setFromDate('')
    setToDate('')
    setAppliedRange(null)
  }

  // Orders/products breakdown auto-fetches as soon as the picker holds a
  // valid state — no separate confirm step. Empty pickers default to "today".
  const breakdownReady = (!fromDate && !toDate) || (Boolean(fromDate && toDate) && !rangeValidationError)

  const {
    data: breakdownData,
    isLoading: breakdownLoading,
    isFetching: breakdownFetching,
    error: breakdownError,
  } = useQuery({
    queryKey: ['dashboard-sales-breakdown', fromDate, toDate, breakdownReady],
    queryFn: () => getSalesBreakdown(fromDate || undefined, toDate || undefined),
    enabled: breakdownReady,
  })

  // Same query the sidebar badges use, so this is normally served from cache.
  const { data: pipelineData, isLoading: pipelineLoading } = useQuery({
    queryKey: ['order-pipeline-counts'],
    queryFn: getOrderPipelineCounts,
    enabled: canViewOrders,
    staleTime: 60000,
  })

  const statsList = data?.stats || []

  const pipelineCounts = pipelineData?.counts || {}
  const stageData: Slice[] = stageSlices.map(slice => ({
    label: slice.label,
    color: slice.color,
    value: slice.keys.reduce((sum, key) => sum + (Number(pipelineCounts[key]) || 0), 0),
  }))

  const periodLabel = breakdownData
    ? (breakdownData.date.from === breakdownData.date.to
      ? breakdownData.date.from
      : `${breakdownData.date.from} to ${breakdownData.date.to}`)
    : ''
  const products = breakdownData?.products ?? []
  const topProducts = [...products].sort((x, y) => y.revenue - x.revenue).slice(0, TOP_PRODUCTS)
  const breakdownMessage = rangeValidationError
    ? { text: 'Fix the date range above to see orders and products.', error: false }
    : breakdownError
      ? { text: breakdownError instanceof Error ? breakdownError.message : 'Failed to load orders/products for the selected range.', error: true }
      : null

  const rangeValue = appliedRange
    ? (salesFetching ? '…' : formatCurrency(salesData?.rangeSales ?? 0))
    : '—'
  const rangeHint = appliedRange
    ? `${appliedRange.from} to ${appliedRange.to}`
    : 'Pick a date range below'

  return (
    <div className="max-w-[1400px] pb-10">

      {/* ── Page header ─────────────────────────────────── */}
      <header className="mb-5">
        <p className="mb-0.5 text-[12.5px] text-[var(--muted)]">
          Welcome back{admin?.name ? `, ${admin.name}` : ''}
        </p>
        <h1 className="text-[22px] font-bold tracking-[-0.02em] text-[var(--text)]">Overview</h1>
      </header>

      {/* ── Sales tiles ─────────────────────────────────── */}
      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4 lg:gap-5">
        <StatCard
          label="Total sales"
          color="green"
          Icon={IndianRupee}
          loading={salesLoading}
          value={formatCurrency(salesData?.totalSales ?? 0)}
          hint={salesData ? `${plural(salesData.orderCount.total, 'order')} · all time` : undefined}
        />
        <StatCard
          label="Today's sales"
          color="violet"
          Icon={CalendarDays}
          loading={salesLoading}
          value={formatCurrency(salesData?.todaySales ?? 0)}
          hint={salesData ? `${plural(salesData.orderCount.today, 'order')} today` : undefined}
        />
        <StatCard
          label="Range sales"
          color="pink"
          Icon={CalendarRange}
          loading={salesLoading}
          value={rangeValue}
          hint={rangeHint}
        />
        <StatCard
          label="Total orders"
          color="teal"
          Icon={ShoppingBag}
          loading={breakdownLoading && breakdownReady}
          value={breakdownData ? breakdownData.totalOrdersAllTime.toLocaleString('en-IN') : '–'}
          hint="All time"
          to={canViewOrders ? '/orders' : undefined}
        />
      </div>

      {/* ── Date range filter ───────────────────────────── */}
      <section className={`${cardClass} mb-5`} aria-label="Date range">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <label htmlFor="dashboard-from" className={fieldLabelClass}>From</label>
            <input
              id="dashboard-from"
              type="date"
              value={fromDate}
              max={today}
              onChange={(e) => setFromDate(e.target.value)}
              className={dateInputClass}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="dashboard-to" className={fieldLabelClass}>To</label>
            <input
              id="dashboard-to"
              type="date"
              value={toDate}
              max={today}
              onChange={(e) => setToDate(e.target.value)}
              className={dateInputClass}
            />
          </div>
          <button type="button" disabled={!canApplyRange} onClick={handleApplyRange} className="admin-btn-primary !min-h-[40px]">
            Apply
          </button>
          {appliedRange && (
            <button type="button" onClick={handleClearRange} className="admin-btn-outline !min-h-[40px]">
              Clear
            </button>
          )}
          <p className="basis-full text-[12.5px] text-[var(--muted)] lg:ml-auto lg:basis-auto">
            Orders and products below follow these dates. Apply updates Range sales.
          </p>
        </div>
        {rangeValidationError && (
          <p className="mt-2 text-[12.5px] font-medium text-red-600">{rangeValidationError}</p>
        )}
        {!rangeValidationError && salesError && (
          <p className="mt-2 text-[12.5px] font-medium text-red-600">
            {salesError instanceof Error ? salesError.message : 'Failed to load sales for the selected range.'}
          </p>
        )}
      </section>

      {/* ── Charts ──────────────────────────────────────── */}
      <div className={`mb-5 grid grid-cols-1 gap-5 ${canViewOrders ? 'md:grid-cols-2' : ''}`}>
        {canViewOrders && (
          <section className={cardClass}>
            <h2 className={`${cardTitleClass} mb-4`}>Orders by stage</h2>
            <DonutChart loading={pipelineLoading} data={stageData} centerLabel="Orders" />
          </section>
        )}

        <section className={cardClass}>
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h2 className={cardTitleClass}>Top products by revenue (₹)</h2>
            {periodLabel && <span className="text-[12.5px] text-[var(--muted)]">{periodLabel}</span>}
          </div>
          {breakdownMessage ? (
            <p className={`text-[13px] ${breakdownMessage.error ? 'font-medium text-red-600' : 'text-[var(--muted)]'}`}>
              {breakdownMessage.text}
            </p>
          ) : !breakdownLoading && topProducts.length === 0 ? (
            <p className="py-3 text-[13px] text-[var(--muted)]">No products sold in this range.</p>
          ) : (
            <BarList
              loading={breakdownLoading}
              rows={TOP_PRODUCTS}
              color={SERIES[2]}
              data={topProducts.map(p => ({
                label: p.name,
                value: p.revenue,
                display: formatCurrency(p.revenue),
                hint: `${p.name}: ${p.quantity} sold`,
              }))}
            />
          )}
        </section>
      </div>

      {/* ── Orders & products for the selected date/range — auto-fetches, no Apply needed ── */}
      <section className={`${cardClass} mb-8`}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className={cardTitleClass}>
            Orders &amp; products
            {periodLabel && <span className="ml-2 text-[12.5px] font-normal text-[var(--muted)]">({periodLabel})</span>}
          </h2>
          {breakdownFetching && <Loader2 className="h-4 w-4 animate-spin text-[var(--muted)]" />}
        </div>

        <div className="mb-4 flex flex-wrap gap-x-10 gap-y-3">
          <div>
            <p className="text-[12.5px] text-[var(--muted)]">Orders in this period</p>
            <p className="text-[22px] font-extrabold tabular-nums text-[var(--text)]">{breakdownData?.orderCount ?? '–'}</p>
          </div>
          <div>
            <p className="text-[12.5px] text-[var(--muted)]">Different products sold</p>
            <p className="text-[22px] font-extrabold tabular-nums text-[var(--text)]">{breakdownData ? products.length : '–'}</p>
          </div>
        </div>

        {breakdownMessage ? (
          <p className={`text-[13px] ${breakdownMessage.error ? 'font-medium text-red-600' : 'text-[var(--muted)]'}`}>
            {breakdownMessage.text}
          </p>
        ) : breakdownLoading ? (
          <div className="h-32 w-full animate-pulse rounded-xl bg-[var(--track)]" />
        ) : products.length === 0 ? (
          <p className="py-3 text-[13px] text-[var(--muted)]">No products sold in this range.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[13.5px]">
              <thead>
                <tr className="text-left text-[12.5px] text-white">
                  <th className="rounded-tl-xl bg-[#6b2170] px-3.5 py-2.5 font-semibold">Product</th>
                  <th className="bg-[#6b2170] px-3.5 py-2.5 text-right font-semibold">Qty sold</th>
                  <th className="rounded-tr-xl bg-[#6b2170] px-3.5 py-2.5 text-right font-semibold">Revenue</th>
                </tr>
              </thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p.productId ?? p.name} className="border-b border-[var(--line)] transition-colors last:border-0 hover:bg-[var(--panel-strong)]">
                    <td className="px-3.5 py-2.5 text-[var(--text)]">{p.name}</td>
                    <td className="px-3.5 py-2.5 text-right tabular-nums text-[var(--text)]">{p.quantity}</td>
                    <td className="px-3.5 py-2.5 text-right tabular-nums text-[var(--text)]">{formatCurrency(p.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ── Store overview ──────────────────────────────── */}
      <section className="mb-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className={sectionTitleClass}>Store overview</h2>
          {statsFetching && !isLoading && <Loader2 className="h-4 w-4 animate-spin text-[var(--muted)]" />}
        </div>

        {statsError ? (
          <p className="text-[12.5px] font-medium text-red-600">
            {statsError instanceof Error ? statsError.message : 'Failed to load store overview.'}
          </p>
        ) : isLoading ? (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:gap-5 xl:grid-cols-5">
            {Array.from({ length: 5 }).map((_, i) => <TileSkeleton key={i} />)}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:gap-5 xl:grid-cols-5">
            {statsList.map((stat) => (
              <StoreStatCard key={stat.key} stat={stat} />
            ))}
          </div>
        )}
      </section>

      {/* ── Quick actions ───────────────────────────────── */}
      <section>
        <h2 className={sectionTitleClass}>Quick actions</h2>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-4">
          {quickActions.map((action) => (
            <Link
              key={action.to}
              to={action.to}
              className="admin-card group flex flex-col p-[18px] no-underline hover:-translate-y-0.5 hover:border-[var(--burgundy)]"
            >
              <div
                className="mb-3 flex h-10 w-10 items-center justify-center rounded-[10px] transition-transform group-hover:scale-105"
                style={action.colorStyle}
              >
                <action.Icon className="h-5 w-5" />
              </div>
              <h3 className="mb-1 text-[15px] font-bold text-[var(--text)]">{action.title}</h3>
              <p className="mb-4 flex-1 text-[13.5px] leading-relaxed text-[var(--muted)]">{action.description}</p>
              <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--burgundy)]">
                Go to {action.title}
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
              </div>
            </Link>
          ))}
        </div>
      </section>
    </div>
  )
}
