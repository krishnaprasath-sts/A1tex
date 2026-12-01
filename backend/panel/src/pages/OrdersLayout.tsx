import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle, Download, Eye, FileSpreadsheet, FileText, Loader2, MapPin, Search, ShoppingBag, X, XCircle } from 'lucide-react'
import { apiBaseUrl, downloadDispatchedCodPendingInvoicesPdf, downloadSalesDetailsExcel, downloadStageAddressesPdf, downloadStageInvoicesPdf, getOrderPipelineCounts, getOrdersByStage, transitionOrderStatus, listResource } from '../services/api'
import Pagination, { PageSizeSelect, usePageSize } from '../components/Pagination'
import { displayValue } from './ResourceShared'
import { useAdminAuth } from '../contexts/AdminAuthContext'
import DownloadMenu from '../components/DownloadMenu'


const stages = [
  { key: 'pending', label: 'New Orders', status: 'pending' },
  { key: 'confirmed', label: 'Confirmed', status: 'confirmed' },
  { key: 'packing', label: 'Packing', status: 'packing' },
  { key: 'dispatched', label: 'Dispatched', status: 'dispatched' },
  { key: 'out-for-delivery', label: 'Out for Delivery', status: 'out_for_delivery' },
  { key: 'delivered', label: 'Delivered', status: 'delivered' },
  { key: 'cancelled', label: 'Cancelled', status: 'cancelled' },
  { key: 'rto', label: 'RTO', status: 'rto' },
  { key: 'returned', label: 'Returned', status: 'returned' },
] as const

const stageLabels: Record<string, string> = {
  all: 'All Orders',
  pending_payment: 'Pending Payment',
  'pending-payment': 'Pending Payment',
  pending: 'New Orders',
  confirmed: 'Confirmed',
  packing: 'Packing',
  dispatched: 'Dispatched',
  shipped: 'Dispatched',
  out_for_delivery: 'Out for Delivery',
  'out-for-delivery': 'Out for Delivery',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  rto: 'RTO',
  returned: 'Returned',
}

const stageBadgeClass: Record<string, string> = {
  all: 'bg-stone-100 text-stone-800 dark:bg-stone-800 dark:text-stone-200',
  pending_payment: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300',
  'pending-payment': 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300',
  pending: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300',
  confirmed: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300',
  packing: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300',
  dispatched: 'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300',
  shipped: 'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300',
  out_for_delivery: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300',
  'out-for-delivery': 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300',
  delivered: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300',
  cancelled: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300',
  rto: 'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300',
  returned: 'bg-gray-100 text-gray-800 dark:bg-gray-900/30 dark:text-gray-300',
}

const advanceSteps: Record<string, { nextStatus: string; label: string }> = {
  pending_payment: { nextStatus: 'pending', label: 'Place Order' },
  'pending-payment': { nextStatus: 'pending', label: 'Place Order' },
  pending: { nextStatus: 'confirmed', label: 'Confirm' },
  confirmed: { nextStatus: 'packing', label: 'Pack' },
  packing: { nextStatus: 'dispatched', label: 'Dispatch / Ship' },
  dispatched: { nextStatus: 'out_for_delivery', label: 'Out for Delivery' },
  shipped: { nextStatus: 'out_for_delivery', label: 'Out for Delivery' },
  out_for_delivery: { nextStatus: 'delivered', label: 'Deliver' },
  'out-for-delivery': { nextStatus: 'delivered', label: 'Deliver' },
}

export default function OrdersLayout() {
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const queryClient = useQueryClient()
  const { hasPermission } = useAdminAuth()
  const canTransitionOrders = hasPermission('transition_orders')
  const canManageInvoices = hasPermission('manage_invoices')
  const pathParts = location.pathname.split('/').filter(Boolean)

  let activeTab = 'pending'
  if (pathParts.length >= 2 && pathParts[0] === 'orders') {
    const tab = pathParts[1]
    if (stages.some(s => s.key === tab)) activeTab = tab
  }

  // Restore page & search query from URL search parameters (fallback to sessionStorage if returning from detail)
  const pageParam = parseInt(searchParams.get('page') || '', 10)
  const savedPage = typeof window !== 'undefined' ? parseInt(sessionStorage.getItem(`orders_page_${activeTab}`) || '1', 10) : 1
  const initialPage = !isNaN(pageParam) && pageParam >= 1 ? pageParam : (!isNaN(savedPage) && savedPage >= 1 ? savedPage : 1)

  const [currentPage, setCurrentPage] = useState(initialPage)
  const [searchInput, setSearchInput] = useState(searchParams.get('q') || '')
  const [searchTerm, setSearchTerm] = useState(searchParams.get('q') || '')

  const [shippingModal, setShippingModal] = useState<{ orderId: number; orderNumber: string; targetStatus: string } | null>(null)
  const [courierName, setCourierName] = useState('')
  const [trackingNumber, setTrackingNumber] = useState('')
  const [trackingUrl, setTrackingUrl] = useState('')
  const [agentName, setAgentName] = useState('')
  const [agentPhone, setAgentPhone] = useState('')
  const [confirmCancel, setConfirmCancel] = useState<{ orderId: number; orderNumber: string } | null>(null)
  const [pageSize, setPageSize] = usePageSize('orders')

  // Keep state in sync when URL changes (e.g. browser Back / Forward buttons)
  useEffect(() => {
    const p = parseInt(searchParams.get('page') || '', 10)
    if (!isNaN(p) && p >= 1) {
      if (p !== currentPage) setCurrentPage(p)
    } else if (searchParams.get('page') === null && currentPage !== 1) {
      setCurrentPage(1)
    }

    const q = searchParams.get('q') || ''
    if (q !== searchTerm) {
      setSearchTerm(q)
      setSearchInput(q)
    }
  }, [searchParams])

  // Persist current page for the active tab in sessionStorage
  useEffect(() => {
    try {
      sessionStorage.setItem(`orders_page_${activeTab}`, String(currentPage))
    } catch {}
  }, [currentPage, activeTab])

  const handlePageChange = (newPage: number) => {
    const pageNum = Math.max(1, newPage)
    setCurrentPage(pageNum)
    setSearchParams(prev => {
      const next = new URLSearchParams(prev)
      if (pageNum > 1) {
        next.set('page', String(pageNum))
      } else {
        next.delete('page')
      }
      return next
    })
    try {
      sessionStorage.setItem(`orders_page_${activeTab}`, String(pageNum))
    } catch {}
  }

  const handleViewOrder = (orderId: number | string) => {
    const params = new URLSearchParams()
    params.set('from', activeTab)
    if (currentPage > 1) {
      params.set('page', String(currentPage))
    }
    if (searchTerm) {
      params.set('q', searchTerm)
    }
    try {
      sessionStorage.setItem(`orders_page_${activeTab}`, String(currentPage))
    } catch {}
    navigate(`/orders/${orderId}?${params.toString()}`)
  }

  // Fetch dynamic courier partners from settings
  const { data: settingsData } = useQuery({
    queryKey: ['resource', 'settings'],
    queryFn: () => listResource('settings'),
  })
  const couriersList: Array<{ id: string; name: string; code: string; trackingUrlTemplate?: string }> = useMemo(() => {
    const row = settingsData?.items?.find((i: any) => i.key === 'courier_config')
    if (Array.isArray(row?.value) && row.value.length > 0) {
      return row.value.filter((c: any) => c.active !== false)
    }
    return [
      { id: 'st_courier', name: 'ST Courier', code: 'st_courier', trackingUrlTemplate: 'https://stcourier.com/track' },
      { id: 'dtdc', name: 'DTDC Courier', code: 'dtdc', trackingUrlTemplate: 'https://track.dtdc.com' },
      { id: 'professional', name: 'The Professional Couriers', code: 'professional', trackingUrlTemplate: 'https://www.tpcindia.com' },
      { id: 'indiapost', name: 'India Post (Speed Post)', code: 'indiapost', trackingUrlTemplate: 'https://www.indiapost.gov.in' },
    ]
  }, [settingsData])

  const { data: countsData, isLoading: countsLoading } = useQuery({
    queryKey: ['order-pipeline-counts'],
    queryFn: getOrderPipelineCounts,
    refetchInterval: 30000,
  })
  const counts = countsData?.counts || {}

  // Auto-trigger search when user types (debounced 300ms)
  useEffect(() => {
    const timer = setTimeout(() => {
      const trimmed = searchInput.trim()
      if (trimmed !== searchTerm) {
        setSearchTerm(trimmed)
        setCurrentPage(1)
        setSearchParams(prev => {
          const next = new URLSearchParams(prev)
          if (trimmed) {
            next.set('q', trimmed)
          } else {
            next.delete('q')
          }
          next.delete('page')
          return next
        })
      }
    }, 300)
    return () => clearTimeout(timer)
  }, [searchInput, searchTerm, setSearchParams])

  // When searching, search globally across all orders regardless of active tab
  const queryStage = searchTerm.trim() ? 'all' : activeTab

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['orders-pipeline', queryStage, currentPage, pageSize, searchTerm],
    queryFn: () => getOrdersByStage(queryStage, currentPage, pageSize, searchTerm),
    refetchInterval: 15000,
  })

  const rawItems = (data?.items || []) as Array<Record<string, unknown>>

  const displayItems = rawItems
  const totalItems = data?.total ?? rawItems.length

  function handleSearch(e?: React.FormEvent) {
    if (e) e.preventDefault()
    const trimmed = searchInput.trim()
    setSearchTerm(trimmed)
    setCurrentPage(1)
    setSearchParams(prev => {
      const next = new URLSearchParams(prev)
      if (trimmed) {
        next.set('q', trimmed)
      } else {
        next.delete('q')
      }
      next.delete('page')
      return next
    })
  }

  function handleClearSearch() {
    setSearchInput('')
    setSearchTerm('')
    setCurrentPage(1)
    setSearchParams(prev => {
      const next = new URLSearchParams(prev)
      next.delete('q')
      next.delete('page')
      return next
    })
    try {
      sessionStorage.removeItem(`orders_page_${activeTab}`)
    } catch {}
  }

  const advanceMut = useMutation({
    mutationFn: (args: {
      orderId: number
      nextStatus: string
      courierName?: string
      deliveryAgentName?: string
      deliveryAgentPhone?: string
      trackingNumber?: string
      trackingUrl?: string
      isManualShipping?: boolean
    }) =>
      transitionOrderStatus(args.orderId, args.nextStatus, args),
    onSuccess: () => {
      setShippingModal(null)
      setCourierName('')
      setTrackingNumber('')
      setTrackingUrl('')
      setAgentName('')
      setAgentPhone('')
      queryClient.invalidateQueries({ queryKey: ['orders-pipeline'] })
      queryClient.invalidateQueries({ queryKey: ['order-pipeline-counts'] })
    },
  })

  const cancelMut = useMutation({
    mutationFn: (orderId: number) => transitionOrderStatus(orderId, 'cancelled'),
    onSuccess: () => {
      setConfirmCancel(null)
      queryClient.invalidateQueries({ queryKey: ['orders-pipeline'] })
      queryClient.invalidateQueries({ queryKey: ['order-pipeline-counts'] })
    },
  })



  function formatDate(val: unknown): string {
    if (!val) return '–'
    const d = new Date(String(val))
    if (isNaN(d.getTime())) return String(val).substring(0, 10)
    return d.toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: 'numeric' })
  }

  function handleAdvanceClick(item: Record<string, unknown>) {
    const rawStatus = String(item.status || '').toLowerCase().replace(/_/g, '-')
    const stage = advanceSteps[rawStatus] || advanceSteps[activeTab]
    if (!stage) return

    const meta = (item.metadata as Record<string, unknown>) || {}
    const existingCourier = String(meta.courierName || item.deliveryAgentName || '')
    const existingTracking = String(item.trackingNumber || meta.shiprocketAwbCode || '')
    const existingUrl = String(meta.trackingUrl || '')
    const existingAgentName = String(item.deliveryAgentName || '')
    const existingAgentPhone = String(item.deliveryAgentPhone || '')

    // If advancing from 'dispatched' to 'out_for_delivery':
    // If courier details / tracking already exists, DO NOT ask again! Advance directly!
    if (stage.nextStatus === 'out_for_delivery' && (existingCourier || existingTracking)) {
      advanceMut.mutate({
        orderId: item.id as number,
        nextStatus: 'out_for_delivery',
        courierName: existingCourier || undefined,
        deliveryAgentName: existingAgentName || existingCourier || undefined,
        deliveryAgentPhone: existingAgentPhone || undefined,
        trackingNumber: existingTracking || undefined,
        trackingUrl: existingUrl || undefined,
        isManualShipping: true,
      })
      return
    }

    if (stage.nextStatus === 'dispatched' || stage.nextStatus === 'out_for_delivery') {
      // Pre-fill existing details so admin does not have to retype them
      const defaultCourier = couriersList.find(c => c.name.toLowerCase() === existingCourier.toLowerCase())?.name
        || existingCourier
        || (couriersList[0]?.name || 'DTDC Courier')

      setCourierName(defaultCourier)
      setTrackingNumber(existingTracking)
      setTrackingUrl(existingUrl)
      setAgentName(existingAgentName)
      setAgentPhone(existingAgentPhone)

      setShippingModal({
        orderId: item.id as number,
        orderNumber: String(item.orderNumber || ''),
        targetStatus: stage.nextStatus,
      })
      return
    }
    advanceMut.mutate({ orderId: item.id as number, nextStatus: stage.nextStatus, isManualShipping: true })
  }

  function handleShippingConfirm() {
    if (!shippingModal) return
    advanceMut.mutate({
      orderId: shippingModal.orderId,
      nextStatus: shippingModal.targetStatus,
      courierName: courierName.trim() || undefined,
      deliveryAgentName: courierName.trim() || agentName.trim() || undefined,
      deliveryAgentPhone: agentPhone.trim() || undefined,
      trackingNumber: trackingNumber.trim() || undefined,
      trackingUrl: trackingUrl.trim() || undefined,
      isManualShipping: true,
    })
  }

  return (
    <div className="space-y-6">
      <section>
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
          <div>
            <p className="text-[12.5px] text-[var(--muted)]">
              Order Desk
            </p>
            <h1 className="flex items-center gap-2.5 text-[22px] font-bold tracking-[-0.02em] text-[var(--text)]">
              <ShoppingBag className="h-6 w-6 text-[var(--burgundy)]" />
              Orders
            </h1>
          </div>
          <form onSubmit={handleSearch} className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <input
                type="text"
                value={searchInput}
                onChange={e => setSearchInput(e.target.value)}
                placeholder="Search customer, phone, order #, email, address..."
                className="h-10 w-72 md:w-96 rounded-lg border border-[var(--line)] bg-[var(--panel-strong)] pl-9 pr-8 text-sm outline-none transition-colors placeholder:text-[var(--muted)]/60 focus:border-[var(--burgundy)] focus:ring-2 focus:ring-[var(--burgundy-soft)]"
              />
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]" />
              {searchInput ? (
                <button
                  type="button"
                  onClick={handleClearSearch}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                  title="Clear"
                >
                  <X className="h-4 w-4" />
                </button>
              ) : null}
            </div>
            <button
              type="submit"
              className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[var(--burgundy)] px-4 text-sm font-bold text-white transition-colors hover:opacity-90"
            >
              <Search className="h-4 w-4" />
              Search
            </button>
            {searchTerm ? (
              <button
                type="button"
                onClick={handleClearSearch}
                className="inline-flex h-10 items-center gap-1 rounded-lg border border-[var(--line)] px-3 text-xs font-bold text-[var(--muted)] hover:bg-[var(--panel-strong)]"
              >
                Reset
              </button>
            ) : null}
          </form>
        </div>
      </section>

      {searchTerm ? (
        <div className="flex items-center justify-between rounded-lg bg-[var(--burgundy-soft)] px-4 py-2.5 text-sm text-[var(--burgundy)] border border-[var(--burgundy)]/20">
          <div className="flex items-center gap-2 font-medium">
            <Search className="h-4 w-4 flex-shrink-0" />
            <span>
              Search results for <strong>"{searchTerm}"</strong> across all orders — {totalItems} {totalItems === 1 ? 'order' : 'orders'} found
            </span>
          </div>
          <button
            type="button"
            onClick={handleClearSearch}
            className="text-xs font-bold hover:underline"
          >
            Clear Search
          </button>
        </div>
      ) : null}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Order stage">
        {stages.map(stage => {
          const count = counts[stage.key] ?? 0
          return (
            <button
              key={stage.key}
              type="button"
              onClick={() => navigate(`/orders/${stage.key}`)}
              aria-pressed={activeTab === stage.key}
              className={`flex min-h-[36px] items-center gap-2 rounded-full border px-4 text-[13.5px] font-semibold transition-colors ${
                activeTab === stage.key
                  ? 'border-transparent bg-[#6b2170] text-white shadow-[0_8px_20px_rgba(107,33,112,0.28)]'
                  : 'border-[var(--line)] bg-[var(--panel)] text-[var(--text)] hover:border-[var(--burgundy)] hover:bg-[var(--burgundy-soft)]'
              }`}
            >
              {stage.label}
              {countsLoading ? (
                <span className="h-5 w-8 animate-pulse rounded-full bg-[var(--line)]" />
              ) : count > 0 ? (
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${stageBadgeClass[stage.key] || ''}`}>
                  {count}
                </span>
              ) : null}
            </button>
          )
        })}
      </div>

      {/* Table */}
      <section className="admin-card overflow-hidden rounded-lg">
        {(isLoading || displayItems.length > 0) ? (
          <div className="border-b border-[var(--line)] px-5 py-3 flex justify-between items-center">
            <PageSizeSelect pageSize={pageSize} onPageSizeChange={setPageSize} onPageChange={handlePageChange} />
            <DownloadMenu
              options={[
                ...(canManageInvoices ? [{
                  key: 'sales-details',
                  label: 'Sales details',
                  hint: 'Excel (.xlsx)',
                  Icon: FileSpreadsheet,
                  iconClass: 'text-emerald-600',
                  onSelect: () => downloadSalesDetailsExcel(),
                }] : []),
                ...(canManageInvoices && activeTab !== 'all' ? [{
                  key: 'stage-invoices',
                  label: 'All invoices',
                  hint: `PDF · ${stageLabels[activeTab] || activeTab}`,
                  Icon: FileText,
                  iconClass: 'text-red-600',
                  onSelect: () => downloadStageInvoicesPdf(activeTab),
                }] : []),
                ...(canManageInvoices && activeTab === 'dispatched' ? [{
                  key: 'cod-pending-invoices',
                  label: 'COD pending invoices',
                  hint: 'PDF · dispatched COD orders',
                  Icon: FileText,
                  iconClass: 'text-red-600',
                  onSelect: () => downloadDispatchedCodPendingInvoicesPdf(),
                }] : []),
                ...(activeTab !== 'all' ? [{
                  key: 'stage-addresses',
                  label: 'All addresses',
                  hint: `PDF · ${stageLabels[activeTab] || activeTab}`,
                  Icon: MapPin,
                  iconClass: 'text-[var(--burgundy)]',
                  onSelect: () => downloadStageAddressesPdf(activeTab),
                }] : []),
              ]}
            />
          </div>
        ) : null}

        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] border-collapse text-left text-[15px]">
            <thead className="border-b border-[var(--line)] bg-[var(--panel-strong)] text-[13.5px] font-bold uppercase tracking-wider text-[var(--muted)]">
              <tr>
                <th className="px-3.5 py-3 font-bold">S.No</th>
                <th className="px-3.5 py-3 font-bold">Order ID</th>
                <th className="px-3.5 py-3 font-bold">Ordered Date</th>
                <th className="px-3.5 py-3 font-bold">Name</th>
                <th className="px-3.5 py-3 font-bold">Payment</th>
                <th className="px-3.5 py-3 font-bold">Status</th>
                <th className="px-3.5 py-3 font-bold">Total</th>
                <th className="admin-col-actions px-3.5 py-3 font-bold">Actions</th>
              </tr>
            </thead>
            <tbody>
              {displayItems.map((item, idx) => {
                const serialNo = (currentPage - 1) * pageSize + idx + 1
                let shippingInfo: Record<string, any> | null = null
                if (typeof item.shippingAddress === 'string') {
                  try { shippingInfo = JSON.parse(item.shippingAddress) } catch {}
                } else if (item.shippingAddress && typeof item.shippingAddress === 'object') {
                  shippingInfo = item.shippingAddress as Record<string, any>
                }

                const customerObj = item.Customer as Record<string, unknown> | null | undefined
                const shipName = shippingInfo ? [shippingInfo.firstName, shippingInfo.lastName].filter(Boolean).join(' ').trim() : ''
                const rawName = (
                  String(item.customerName || '').trim() ||
                  String(customerObj?.name || '').trim() ||
                  shipName ||
                  String(item.customerEmail || 'Guest')
                )
                const customerName = `${rawName} (${item.customerId ? 'Customer' : 'Guest'})`
                const customerPhone = String(
                  item.customerMobile || customerObj?.mobile || (shippingInfo && shippingInfo.phone) || '',
                )
                const customerEmail = String(item.customerEmail || customerObj?.email || (shippingInfo && shippingInfo.email) || '')
                const payment = String(item.paymentStatus || '')
                let payClass = 'admin-badge '
                if (payment === 'paid') payClass += 'admin-badge-success'
                else if (payment === 'pending') payClass += 'admin-badge-warning'
                else payClass += 'admin-badge-muted'
                const rawStatus = String(item.status || '').toLowerCase().replace(/_/g, '-')
                const currentStep = advanceSteps[rawStatus] || advanceSteps[String(item.status || '')] || advanceSteps[activeTab]
                const canAdvance = canTransitionOrders && Boolean(currentStep)
                const canCancel = canTransitionOrders && rawStatus !== 'delivered' && rawStatus !== 'cancelled' && rawStatus !== 'rto' && rawStatus !== 'returned'

                return (
                  <tr
                    key={item.id as number}
                    className="admin-table-row border-b border-[var(--line)] last:border-0"
                  >
                    <td className="px-3.5 py-3.5 text-[var(--muted)] font-semibold">{serialNo}</td>
                    <td className="px-3.5 py-3.5 font-mono text-sm font-bold text-[var(--burgundy)]">
                      <button
                        type="button"
                        onClick={() => handleViewOrder(item.id as number)}
                        className="whitespace-nowrap font-mono text-[13px] font-bold text-[var(--burgundy)] hover:underline text-left cursor-pointer"
                        title="Inspect Order"
                      >
                        {String(item.orderNumber || '')}
                      </button>
                      {((item as any).metadata?.prebooking) ? (
                        <span className="ml-2 inline-block rounded bg-amber-100 px-1.5 py-0.5 align-middle font-sans text-[9px] font-bold uppercase tracking-wider text-amber-800">Pre-book</span>
                      ) : null}
                    </td>
                    <td className="px-3.5 py-3.5 text-[var(--text)]">
                      {formatDate(item.createdAt)}
                    </td>
                    <td className="max-w-[240px] whitespace-normal break-words px-5 py-4">
                      <div className="font-semibold text-[var(--text)]">{customerName}</div>
                      {customerPhone ? (
                        <div className="mt-0.5 text-xs text-[var(--muted)]">{customerPhone}</div>
                      ) : null}
                      {customerEmail ? (
                        <div className="text-xs text-[var(--muted)]">{customerEmail}</div>
                      ) : null}
                    </td>
                    <td className="px-3.5 py-3.5">
                      <span className={payClass}>{displayValue(item.paymentStatus)}</span>
                    </td>
                    <td className="px-3.5 py-3.5">
                      <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ${stageBadgeClass[rawStatus] || stageBadgeClass[String(item.status || '')] || (rawStatus === 'cancelled' ? 'bg-red-100 text-red-800' : 'bg-blue-100 text-blue-800')}`}>
                        {stageLabels[rawStatus] || stageLabels[String(item.status || '')] || String(item.status || '–')}
                      </span>
                    </td>
                    <td className="px-3.5 py-3.5 font-semibold">
                      ₹{Number(item.grandTotal || 0).toLocaleString('en-IN')}
                    </td>
                    <td className="admin-col-actions px-3.5 py-3.5">
                      <div className="flex gap-1.5 flex-nowrap">
                        <button
                          type="button"
                          onClick={() => handleViewOrder(item.id as number)}
                          className="rounded-lg border border-[var(--line)] p-1.5 text-[var(--gold)] transition-colors hover:bg-[var(--burgundy-soft)]"
                          title="View Details"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        <a
                          href={`${apiBaseUrl}/admin/orders/${item.id}/pdf`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-lg border border-[var(--line)] p-1.5 text-[var(--muted)] transition-colors hover:bg-[var(--panel-strong)]"
                          title="Download PDF"
                        >
                          <Download className="h-4 w-4" />
                        </a>

                        {canAdvance && currentStep ? (
                          <button
                            type="button"
                            onClick={() => handleAdvanceClick(item)}
                            disabled={advanceMut.isPending}
                            className="rounded-full bg-[var(--burgundy)] px-3 py-1.5 text-[11px] font-semibold text-white transition-colors hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
                          >
                            {advanceMut.isPending ? '…' : currentStep.label}
                          </button>
                        ) : null}
                        {canCancel ? (
                          <button
                            type="button"
                            onClick={() => setConfirmCancel({ orderId: item.id as number, orderNumber: String(item.orderNumber || '') })}
                            disabled={cancelMut.isPending}
                            className="rounded-lg border border-red-200 p-1.5 text-red-500 transition-colors hover:bg-red-50 disabled:opacity-50"
                            title="Cancel Order"
                          >
                            <XCircle className="h-4 w-4" />
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                )
              })}

              {!displayItems.length && !isLoading ? (
                <tr>
                  <td colSpan={8} className="px-5 py-16 text-center">
                    <div className="flex flex-col items-center gap-3">
                      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--burgundy-soft)]">
                        <ShoppingBag className="h-7 w-7 text-[var(--burgundy)]" />
                      </div>
                      <p className="text-sm font-semibold text-[var(--muted)]">
                        {searchTerm ? `No orders found matching "${searchTerm}"` : 'No orders in this stage'}
                      </p>
                      {searchTerm ? (
                        <button
                          type="button"
                          onClick={handleClearSearch}
                          className="text-xs font-bold text-[var(--burgundy)] hover:underline"
                        >
                          Clear search filter
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        {!isLoading && totalItems > 0 ? (
          <Pagination page={currentPage} pageSize={pageSize} total={totalItems} onPageChange={handlePageChange} />
        ) : null}

        {isLoading ? (
          <div className="flex items-center justify-center gap-3 py-12">
            <Loader2 className="h-5 w-5 animate-spin text-[var(--gold)]" />
            <p className="text-sm font-semibold text-[var(--muted)]">Loading orders…</p>
          </div>
        ) : null}

      </section>

      {/* Manual Dispatch / Shipping Modal */}
      {shippingModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
          <div className="mx-4 w-full max-w-md rounded-[18px] border border-[var(--line)] bg-[var(--panel)] p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-[var(--burgundy)]">
              {shippingModal.targetStatus === 'dispatched' ? 'Dispatch / Ship Order' : 'Out for Delivery / Courier Details'}
            </h3>
            <p className="mt-1 text-sm text-[var(--muted)]">
              Order: <strong>{shippingModal.orderNumber}</strong>
            </p>
            <p className="mt-2 text-xs text-[var(--muted)]">
              Enter courier & tracking details below for manual shipping:
            </p>
            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-[12.5px] font-semibold text-[var(--text)]">
                  Courier Partner
                </label>
                <div className="space-y-2">
                  <select
                    value={couriersList.some(c => c.name.toLowerCase() === courierName.toLowerCase()) ? courierName : (courierName ? '__custom__' : (couriersList[0]?.name || ''))}
                    onChange={e => {
                      const val = e.target.value
                      if (val === '__custom__') {
                        setCourierName('')
                      } else {
                        setCourierName(val)
                        const cObj = couriersList.find(c => c.name === val)
                        if (cObj?.trackingUrlTemplate && !trackingUrl) {
                          setTrackingUrl(cObj.trackingUrlTemplate)
                        }
                      }
                    }}
                    className="admin-input w-full rounded px-3 py-2 text-sm bg-white font-medium"
                  >
                    {couriersList.map(c => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                    <option value="__custom__">+ Other / Custom Courier</option>
                  </select>

                  {(!couriersList.some(c => c.name.toLowerCase() === courierName.toLowerCase()) || !courierName) && (
                    <input
                      type="text"
                      value={courierName}
                      onChange={e => setCourierName(e.target.value)}
                      placeholder="Enter custom courier name..."
                      className="admin-input w-full rounded px-3 py-2 text-sm"
                    />
                  )}
                </div>
              </div>
              <div>
                <label className="mb-1 block text-[12.5px] font-semibold text-[var(--text)]">
                  AWB / Tracking Number
                </label>
                <input
                  type="text"
                  value={trackingNumber}
                  onChange={e => setTrackingNumber(e.target.value)}
                  placeholder="e.g. DTDC12345678"
                  className="admin-input w-full rounded px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12.5px] font-semibold text-[var(--text)]">
                  Tracking URL (optional)
                </label>
                <input
                  type="text"
                  value={trackingUrl}
                  onChange={e => setTrackingUrl(e.target.value)}
                  placeholder="https://..."
                  className="admin-input w-full rounded px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12.5px] font-semibold text-[var(--text)]">
                  Agent / Driver Phone (optional)
                </label>
                <input
                  type="text"
                  value={agentPhone}
                  onChange={e => setAgentPhone(e.target.value)}
                  placeholder="+91..."
                  className="admin-input w-full rounded px-3 py-2 text-sm"
                />
              </div>
            </div>
            {advanceMut.isError ? (
              <p className="mt-3 text-sm font-semibold text-red-600">
                {(advanceMut.error as Error).message}
              </p>
            ) : null}
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => { setShippingModal(null); setCourierName(''); setTrackingNumber(''); setTrackingUrl(''); setAgentName(''); setAgentPhone('') }}
                disabled={advanceMut.isPending}
                className="rounded-full border border-[var(--line)] px-4 py-2 text-sm font-semibold text-[var(--burgundy)] transition-colors hover:bg-[var(--gold-soft)] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleShippingConfirm}
                disabled={advanceMut.isPending}
                className="flex items-center gap-2 rounded-full bg-[var(--burgundy)] px-4 py-2 text-sm font-semibold text-white transition-colors hover:opacity-90 disabled:opacity-50"
              >
                {advanceMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                {advanceMut.isPending ? 'Updating…' : 'Confirm & Save'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Cancel Confirmation */}
      {confirmCancel ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
          <div className="mx-4 w-full max-w-md rounded-[18px] border border-[var(--line)] bg-[var(--panel)] p-6 shadow-2xl">
            <div className="flex items-start gap-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="flex-1">
                <h3 className="text-lg font-bold text-[var(--burgundy)]">Cancel Order</h3>
                <p className="mt-2 text-sm text-[var(--muted)]">
                  Are you sure you want to cancel order <strong>{confirmCancel.orderNumber}</strong>?
                </p>
              </div>
            </div>
            {cancelMut.isError ? (
              <p className="mt-3 text-sm font-semibold text-red-600">
                {(cancelMut.error as Error).message}
              </p>
            ) : null}
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmCancel(null)}
                disabled={cancelMut.isPending}
                className="rounded-full border border-[var(--line)] px-4 py-2 text-sm font-semibold text-[var(--burgundy)] transition-colors hover:bg-[var(--gold-soft)] disabled:opacity-50"
              >
                No
              </button>
              <button
                type="button"
                onClick={() => cancelMut.mutate(confirmCancel.orderId)}
                disabled={cancelMut.isPending}
                className="flex items-center gap-2 rounded-full bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50"
              >
                {cancelMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                {cancelMut.isPending ? 'Cancelling…' : 'Yes, Cancel'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
