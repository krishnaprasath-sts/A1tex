import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, ExternalLink, Loader2, MapPin, Printer, RefreshCcw, Truck, XCircle } from 'lucide-react'
import {
  bookShiprocketShipment,
  cancelShiprocketShipment,
  getShiprocketLabel,
  getShiprocketRates,
  getShiprocketSummary,
  getShiprocketTracking,
  type ShiprocketCourier,
  type ShiprocketParcel,
  type ShiprocketTracking,
} from '../services/api'

type Props = {
  orderId: string
  /** Order status from the page, so the card refreshes when the order moves stage. */
  orderStatus: string
  canManage: boolean
  /** Tracking number already entered by hand, if any — booking here replaces it. */
  manualTracking?: string
}

const labelClass = 'mb-1 block text-[12.5px] font-semibold text-[var(--text)]'
const secondaryBtn = 'inline-flex items-center gap-2 rounded-full border border-[var(--line)] bg-[var(--panel)] px-4 py-2 text-xs font-semibold text-[var(--text)] transition-colors hover:bg-[var(--burgundy-soft)] disabled:opacity-50 cursor-pointer'
const primaryBtn = 'inline-flex items-center gap-2 rounded-full bg-[var(--burgundy)] px-5 py-2 text-xs font-semibold text-white transition-all hover:bg-[var(--burgundy-dark)] disabled:opacity-50 cursor-pointer'

const rupees = (value: number) => `₹${Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
const num = (value: number) => String(Math.round(Number(value || 0) * 100) / 100)
const kg = (value: number) => `${num(value)} kg`
const size = (p: { lengthCm: number; breadthCm: number; heightCm: number }) => `${num(p.lengthCm)} × ${num(p.breadthCm)} × ${num(p.heightCm)}`

/** Couriers bill volumetric weight as L x B x H (cm) / 5000. */
const VOLUMETRIC_DIVISOR = 5000

/** Body of the Shiprocket tab in the order's shipping card (see ShippingSection). */
export default function ShiprocketPanel({ orderId, orderStatus, canManage, manualTracking }: Props) {
  const queryClient = useQueryClient()
  const [parcel, setParcel] = useState<Record<keyof ShiprocketParcel, string>>({ weightKg: '', lengthCm: '', breadthCm: '', heightCm: '' })
  const [couriers, setCouriers] = useState<ShiprocketCourier[] | null>(null)
  const [ratesFor, setRatesFor] = useState('')
  const [selectedCourier, setSelectedCourier] = useState<number | null>(null)
  const [tracking, setTracking] = useState<ShiprocketTracking | null>(null)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [warnings, setWarnings] = useState<string[]>([])

  const { data: summary, isLoading } = useQuery({
    queryKey: ['shiprocket', orderId, orderStatus],
    queryFn: () => getShiprocketSummary(orderId),
  })

  // Fill the parcel form with the server's suggestion once, without clobbering what the admin typed.
  useEffect(() => {
    if (!summary) return
    setParcel(prev => prev.weightKg ? prev : {
      weightKg: String(summary.parcel.weightKg),
      lengthCm: String(summary.parcel.lengthCm),
      breadthCm: String(summary.parcel.breadthCm),
      heightCm: String(summary.parcel.heightCm),
    })
  }, [summary])

  function refreshOrder() {
    queryClient.invalidateQueries({ queryKey: ['shiprocket', orderId] })
    queryClient.invalidateQueries({ queryKey: ['order-detail', orderId] })
    queryClient.invalidateQueries({ queryKey: ['orders-pipeline'] })
  }

  function fail(err: unknown) {
    setNotice('')
    setError(err instanceof Error ? err.message : 'Something went wrong talking to Shiprocket.')
  }

  function parsedParcel(): ShiprocketParcel | null {
    const values = {
      weightKg: Number(parcel.weightKg),
      lengthCm: Number(parcel.lengthCm),
      breadthCm: Number(parcel.breadthCm),
      heightCm: Number(parcel.heightCm),
    }
    if (Object.values(values).some(v => !Number.isFinite(v) || v <= 0)) {
      setError('Enter the parcel weight and all three dimensions before checking couriers.')
      return null
    }
    return values
  }

  const parcelKey = `${parcel.weightKg}|${parcel.lengthCm}|${parcel.breadthCm}|${parcel.heightCm}`
  // Rates are only valid for the parcel they were fetched for.
  const ratesAreCurrent = couriers !== null && ratesFor === parcelKey

  const ratesMut = useMutation({
    mutationFn: (values: ShiprocketParcel) => getShiprocketRates(orderId, values),
    onMutate: () => { setError(''); setNotice(''); setWarnings([]) },
    onSuccess: res => {
      setCouriers(res.couriers)
      setRatesFor(parcelKey)
      setSelectedCourier((res.couriers.find(c => c.recommended) || res.couriers[0])?.courierId ?? null)
    },
    onError: fail,
  })

  const bookMut = useMutation({
    mutationFn: (payload: ShiprocketParcel & { courierId: number }) => bookShiprocketShipment(orderId, payload),
    onMutate: () => { setError(''); setNotice(''); setWarnings([]) },
    onSuccess: res => {
      setCouriers(null)
      setWarnings(res.warnings || [])
      setNotice(`Shipment booked. AWB ${res.shipment?.awb || ''}`.trim())
      refreshOrder()
    },
    // A failed booking may still have created the shipment in Shiprocket, so reload either way.
    onError: err => { fail(err); refreshOrder() },
  })

  const labelMut = useMutation({
    mutationFn: () => getShiprocketLabel(orderId),
    onMutate: () => { setError(''); setNotice('') },
    onSuccess: res => {
      window.open(res.labelUrl, '_blank', 'noopener,noreferrer')
      refreshOrder()
    },
    onError: fail,
  })

  const trackMut = useMutation({
    mutationFn: () => getShiprocketTracking(orderId),
    onMutate: () => { setError(''); setNotice('') },
    onSuccess: res => setTracking(res),
    onError: fail,
  })

  const cancelMut = useMutation({
    mutationFn: () => cancelShiprocketShipment(orderId),
    onMutate: () => { setError(''); setNotice(''); setWarnings([]) },
    onSuccess: () => {
      setConfirmCancel(false)
      setTracking(null)
      setCouriers(null)
      setNotice('Shipment cancelled in Shiprocket. You can book another courier or ship manually.')
      refreshOrder()
    },
    onError: err => { setConfirmCancel(false); fail(err) },
  })

  if (isLoading || !summary) return null

  const { shipment } = summary
  // Orders that were never booked and are past the point where they could be.
  if (summary.configured && !shipment && !summary.canBook && !summary.cancelError) {
    return <p className="text-sm text-[var(--muted)]">Shiprocket booking is open while the order is Confirmed or Packing.</p>
  }

  const chosen = couriers?.find(c => c.courierId === selectedCourier) || null

  const lines = summary.parcelLines || []
  const fromProducts = summary.productParcel
  const linesOnDefault = lines.filter(line => line.defaultWeight || line.defaultSize)
  const matchesProducts = Boolean(fromProducts)
    && (['weightKg', 'lengthCm', 'breadthCm', 'heightCm'] as const).every(key => Number(parcel[key]) === Number(fromProducts[key]))

  // Live billing weight for whatever is typed in the form.
  const typed = {
    weightKg: Number(parcel.weightKg) || 0,
    lengthCm: Number(parcel.lengthCm) || 0,
    breadthCm: Number(parcel.breadthCm) || 0,
    heightCm: Number(parcel.heightCm) || 0,
  }
  const volumetricKg = Math.round((typed.lengthCm * typed.breadthCm * typed.heightCm) / VOLUMETRIC_DIVISOR * 100) / 100
  const chargeableKg = Math.max(typed.weightKg, volumetricKg)

  function resetToProductValues() {
    if (!fromProducts) return
    setParcel({
      weightKg: String(fromProducts.weightKg),
      lengthCm: String(fromProducts.lengthCm),
      breadthCm: String(fromProducts.breadthCm),
      heightCm: String(fromProducts.heightCm),
    })
  }

  return (
    <div>
      {error && (
        <div className="mb-4 flex items-start gap-2 rounded border border-red-300 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700 dark:bg-red-950/30 dark:text-red-300">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="mb-4 flex items-start gap-2 rounded border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {[...warnings, ...(summary.cancelError ? [`This order was cancelled, but Shiprocket did not cancel the shipment: ${summary.cancelError} Cancel it below or in the Shiprocket dashboard.`] : [])].map(text => (
        <div key={text} className="mb-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{text}</span>
        </div>
      ))}

      {!summary.configured ? (
        <p className="text-sm text-[var(--muted)]">
          Shiprocket is not connected yet. Add <code>SHIPROCKET_EMAIL</code> and <code>SHIPROCKET_PASSWORD</code> to the API server's
          environment and restart it. Until then, switch to Manual above.
        </p>
      ) : shipment?.awb ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <span className={labelClass}>Courier</span>
              <p className="text-sm font-bold text-[var(--text)]">{shipment.courierName || '–'}</p>
            </div>
            <div>
              <span className={labelClass}>AWB</span>
              <p className="font-mono text-sm font-bold text-[var(--text)]">{shipment.awb}</p>
            </div>
            <div>
              <span className={labelClass}>Shiprocket status</span>
              <p className="text-sm font-bold text-[var(--text)]">{shipment.status || '–'}</p>
            </div>
            <div>
              <span className={labelClass}>Pickup</span>
              <p className="text-sm font-bold text-[var(--text)]">
                {shipment.pickupScheduledDate || (shipment.pickupError ? 'Not scheduled' : '–')}
              </p>
            </div>
          </div>

          <p className="mt-3 text-xs text-[var(--muted)]">
            Booked parcel: <strong className="text-[var(--text)]">{kg(summary.parcel.weightKg)}</strong>, {size(summary.parcel)} cm
            {lines.length > 0 && ` · ${lines.reduce((sum, line) => sum + line.quantity, 0)} piece(s)`}
          </p>

          {shipment.pickupError && (
            <p className="mt-3 text-xs text-amber-800">Pickup was not scheduled automatically: {shipment.pickupError}</p>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-[var(--line)] pt-3">
            {canManage && (
              <button type="button" className={primaryBtn} disabled={labelMut.isPending} onClick={() => labelMut.mutate()}>
                {labelMut.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Printer className="h-3.5 w-3.5" />}
                Download label
              </button>
            )}
            <button type="button" className={secondaryBtn} disabled={trackMut.isPending} onClick={() => trackMut.mutate()}>
              {trackMut.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCcw className="h-3.5 w-3.5" />}
              {tracking ? 'Refresh tracking' : 'Show tracking'}
            </button>
            {shipment.trackingUrl && (
              <a href={shipment.trackingUrl} target="_blank" rel="noopener noreferrer" className={secondaryBtn}>
                <ExternalLink className="h-3.5 w-3.5" />
                Customer tracking page
              </a>
            )}
            {canManage && summary.canCancel && !confirmCancel && (
              <button
                type="button"
                onClick={() => setConfirmCancel(true)}
                className="ml-auto inline-flex cursor-pointer items-center gap-1.5 rounded border border-red-300 px-4 py-2 text-xs font-bold text-red-600 transition hover:bg-red-50 disabled:opacity-50"
              >
                <XCircle className="h-3.5 w-3.5" />
                Cancel shipment
              </button>
            )}
          </div>

          {confirmCancel && (
            <div className="mt-3 flex flex-wrap items-center gap-3 rounded border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:bg-red-950/20 dark:text-red-300">
              <span className="font-semibold">
                Cancel AWB {shipment.awb} with {shipment.courierName || 'the courier'}? The order itself stays open.
              </span>
              <button
                type="button"
                disabled={cancelMut.isPending}
                onClick={() => cancelMut.mutate()}
                className="ml-auto inline-flex cursor-pointer items-center gap-2 rounded-full bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {cancelMut.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Yes, cancel shipment
              </button>
              <button type="button" className={secondaryBtn} disabled={cancelMut.isPending} onClick={() => setConfirmCancel(false)}>
                Keep it
              </button>
            </div>
          )}

          {tracking && (
            <div className="mt-4 rounded border border-[var(--line)] p-4">
              <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-[var(--muted)]">
                <span>Current status: <strong className="text-[var(--text)]">{tracking.status || 'No scans yet'}</strong></span>
                {tracking.etd && <span>Expected delivery: <strong className="text-[var(--text)]">{tracking.etd}</strong></span>}
              </div>
              {tracking.scans.length > 0 ? (
                <ol className="mt-3 space-y-2">
                  {tracking.scans.slice(0, 12).map((scan, i) => (
                    <li key={`${scan.date}-${i}`} className="flex gap-3 text-xs">
                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--gold)]" />
                      <div>
                        <p className="font-semibold text-[var(--text)]">{scan.activity}</p>
                        <p className="text-[var(--muted)]">{[scan.location, scan.date].filter(Boolean).join(' · ')}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="mt-3 text-xs text-[var(--muted)]">The courier has not scanned this parcel yet.</p>
              )}
            </div>
          )}
        </>
      ) : !canManage ? (
        <p className="text-sm text-[var(--muted)]">This order has not been booked with a courier yet.</p>
      ) : !summary.canBook ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-[var(--muted)]">
            A Shiprocket shipment exists for this order but has no AWB.
          </p>
          {summary.canCancel && (
            <button
              type="button"
              disabled={cancelMut.isPending}
              onClick={() => cancelMut.mutate()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-red-300 px-4 py-2 text-xs font-bold text-red-600 transition hover:bg-red-50 disabled:opacity-50"
            >
              {cancelMut.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <XCircle className="h-3.5 w-3.5" />}
              Cancel it in Shiprocket
            </button>
          )}
        </div>
      ) : (
        <>
          {shipment && (
            <p className="mb-4 text-xs text-amber-800">
              The shipment was created in Shiprocket but no courier accepted it yet. Choose a courier below to finish booking.
            </p>
          )}

          {manualTracking && !shipment && (
            <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
              This order already has a tracking number entered by hand ({manualTracking}). Booking with Shiprocket replaces it.
            </p>
          )}

          {lines.length > 0 && (
            <div className="mb-5">
              <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                <span className={labelClass}>Parcel by product</span>
                <span className="text-xs text-[var(--muted)]">Weight and packed size come from each product.</span>
              </div>
              <div className="overflow-x-auto rounded border border-[var(--line)]">
                <table className="w-full text-left text-sm">
                  <thead className="text-[12.5px] text-[var(--muted)]">
                    <tr className="border-b border-[var(--line)]">
                      <th className="px-4 py-2.5">Product</th>
                      <th className="px-4 py-2.5 text-right">Qty</th>
                      <th className="px-4 py-2.5 text-right">Weight each</th>
                      <th className="px-4 py-2.5 text-right">Packed size each (cm)</th>
                      <th className="px-4 py-2.5 text-right">Line weight</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line, i) => {
                      const missing = [line.defaultWeight && 'weight', line.defaultSize && 'size'].filter(Boolean).join(' and ')
                      return (
                        <tr key={`${line.productId}-${i}`} className="border-b border-[var(--line)] last:border-b-0">
                          <td className="px-4 py-2.5">
                            <span className="font-semibold text-[var(--text)]">{line.name}</span>
                            {missing && (
                              <span className="mt-0.5 block text-xs text-amber-800">
                                No {missing} saved on this product — store default used.{' '}
                                {line.productId && (
                                  <Link to={`/products/edit/${line.productId}`} className="font-bold underline">Set it on the product</Link>
                                )}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right text-[var(--text)]">{line.quantity}</td>
                          <td className="px-4 py-2.5 text-right text-[var(--text)]">{kg(line.weightKg)}</td>
                          <td className="px-4 py-2.5 text-right text-[var(--text)]">{size(line)}</td>
                          <td className="px-4 py-2.5 text-right font-bold text-[var(--text)]">{kg(line.lineWeightKg)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                  {fromProducts && (
                    <tfoot>
                      <tr className="border-t border-[var(--line)] bg-[var(--panel)]">
                        <td className="px-4 py-2.5 text-xs font-bold uppercase tracking-[0.1em] text-[var(--muted)]" colSpan={3}>One parcel for this order</td>
                        <td className="px-4 py-2.5 text-right font-bold text-[var(--text)]">{size(fromProducts)}</td>
                        <td className="px-4 py-2.5 text-right font-bold text-[var(--text)]">{kg(fromProducts.weightKg)}</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
              {linesOnDefault.length > 0 && (
                <p className="mt-2 text-xs text-[var(--muted)]">
                  Store default for a product with nothing saved: {kg(summary.defaultPiece.weightKg)}, {size(summary.defaultPiece)} cm per piece.
                </p>
              )}
            </div>
          )}

          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <span className={labelClass}>Parcel to book</span>
            {fromProducts && !matchesProducts ? (
              <button type="button" onClick={resetToProductValues} className="cursor-pointer text-xs font-bold text-[var(--burgundy)] underline">
                Reset to product values
              </button>
            ) : (
              <span className="text-xs text-[var(--muted)]">Filled from the products. Change it if you packed differently.</span>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {([
              ['weightKg', 'Weight (kg)', '0.05'],
              ['lengthCm', 'Length (cm)', '1'],
              ['breadthCm', 'Breadth (cm)', '1'],
              ['heightCm', 'Height (cm)', '1'],
            ] as const).map(([key, label, step]) => (
              <div key={key}>
                <label className={labelClass} htmlFor={`shiprocket-${key}`}>{label}</label>
                <input
                  id={`shiprocket-${key}`}
                  type="number"
                  min={step}
                  step={step}
                  inputMode="decimal"
                  value={parcel[key]}
                  onChange={e => setParcel(prev => ({ ...prev, [key]: e.target.value }))}
                  className="admin-input w-full rounded px-3 py-2 text-sm"
                />
              </div>
            ))}
          </div>

          {summary.customerShipping && (
            <p className="mt-3 text-xs text-[var(--muted)]">
              Customer paid <strong className="text-[var(--text)]">{rupees(summary.customerShipping.amount)}</strong> for shipping
              {summary.customerShipping.option ? ` (${summary.customerShipping.option})` : ''}.
            </p>
          )}

          {chargeableKg > 0 && (
            <p className={`mt-1 text-xs ${volumetricKg > typed.weightKg ? 'text-amber-800' : 'text-[var(--muted)]'}`}>
              Volumetric weight {kg(volumetricKg)} (L × B × H ÷ {VOLUMETRIC_DIVISOR}). The courier bills on{' '}
              <strong className="text-[var(--text)]">{kg(chargeableKg)}</strong>, the higher of the two.
              {volumetricKg > typed.weightKg && ' Here the size, not the weight, sets the price.'}
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              className={ratesAreCurrent ? secondaryBtn : primaryBtn}
              disabled={ratesMut.isPending || bookMut.isPending}
              onClick={() => { const values = parsedParcel(); if (values) ratesMut.mutate(values) }}
            >
              {ratesMut.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Truck className="h-3.5 w-3.5" />}
              {ratesAreCurrent ? 'Refresh courier rates' : 'Check courier rates'}
            </button>
            <span className="text-xs text-[var(--muted)]">
              {summary.cod ? 'Cash on delivery — the courier collects payment.' : 'Prepaid order.'}
            </span>
          </div>

          {ratesAreCurrent && couriers && couriers.length === 0 && (
            <p className="mt-4 rounded border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
              No Shiprocket courier delivers to this pincode for a parcel of this size. Switch to Manual above to ship it yourself.
            </p>
          )}

          {ratesAreCurrent && couriers && couriers.length > 0 && (
            <>
              <div className="mt-4 overflow-x-auto rounded border border-[var(--line)]">
                <table className="w-full text-left text-sm">
                  <thead className="text-[12.5px] text-[var(--muted)]">
                    <tr className="border-b border-[var(--line)]">
                      <th className="px-4 py-2.5">Courier</th>
                      <th className="px-4 py-2.5">You pay</th>
                      <th className="px-4 py-2.5">Estimated delivery</th>
                      <th className="px-4 py-2.5">Rating</th>
                    </tr>
                  </thead>
                  <tbody>
                    {couriers.map(courier => {
                      const isSelected = courier.courierId === selectedCourier
                      return (
                        <tr
                          key={courier.courierId}
                          onClick={() => setSelectedCourier(courier.courierId)}
                          className={`cursor-pointer border-b border-[var(--line)] last:border-b-0 ${isSelected ? 'bg-[var(--burgundy-soft)]' : 'hover:bg-[var(--panel)]'}`}
                        >
                          <td className="px-4 py-2.5">
                            <label className="flex cursor-pointer items-center gap-3">
                              <input
                                type="radio"
                                name="shiprocket-courier"
                                checked={isSelected}
                                onChange={() => setSelectedCourier(courier.courierId)}
                                className="accent-[var(--burgundy)]"
                              />
                              <span className="font-bold text-[var(--text)]">{courier.name}</span>
                              {courier.recommended && (
                                <span className="rounded bg-[var(--burgundy)] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white">
                                  Recommended
                                </span>
                              )}
                              <span className="text-xs text-[var(--muted)]">{courier.isSurface ? 'Surface' : 'Air'}</span>
                            </label>
                          </td>
                          <td className="px-4 py-2.5 font-bold text-[var(--text)]">
                            {rupees(courier.rate)}
                            {courier.codCharge > 0 && (
                              <span className="ml-1 text-xs font-normal text-[var(--muted)]">incl. {rupees(courier.codCharge)} COD</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-[var(--text)]">
                            {courier.etd || (courier.estimatedDays ? `${courier.estimatedDays} days` : '–')}
                          </td>
                          <td className="px-4 py-2.5 text-[var(--text)]">{courier.rating ? courier.rating.toFixed(1) : '–'}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-[var(--line)] pt-3">
                <button
                  type="button"
                  className={primaryBtn}
                  disabled={!chosen || bookMut.isPending}
                  onClick={() => {
                    const values = parsedParcel()
                    if (values && chosen) bookMut.mutate({ ...values, courierId: chosen.courierId })
                  }}
                >
                  {bookMut.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Truck className="h-3.5 w-3.5" />}
                  {bookMut.isPending ? 'Booking…' : chosen ? `Book ${chosen.name} · ${rupees(chosen.rate)}` : 'Choose a courier'}
                </button>
                <span className="text-xs text-[var(--muted)]">
                  Books the courier, schedules pickup and prepares the label. The charge is taken from your Shiprocket wallet.
                </span>
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}
