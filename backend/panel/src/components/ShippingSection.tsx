import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Loader2, Pencil, Truck } from 'lucide-react'
import { getShiprocketSummary } from '../services/api'
import ShiprocketPanel from './ShiprocketPanel'

type Mode = 'shiprocket' | 'manual'

type Props = {
  orderId: string
  orderStatus: string
  canManage: boolean
  /** Tracking number typed in by hand (not issued by Shiprocket), or '' when there is none. */
  manualTracking: string
  /** The manual courier / tracking form. */
  children: ReactNode
}

/**
 * One shipping card for an order with a choice of how to ship it: book a courier through
 * Shiprocket, or enter the courier and tracking number by hand. It opens on the store's shipping
 * method (set on the Shipping page); the other tab stays available for the odd order that needs it,
 * until a Shiprocket shipment exists for the order: from then on Manual is locked until it is cancelled.
 * While Shiprocket is switched off on the API server the card is just the manual form, with no tabs.
 */
export default function ShippingSection({ orderId, orderStatus, canManage, manualTracking, children }: Props) {
  const [picked, setPicked] = useState<Mode | null>(null)

  // Same query key as ShiprocketPanel, so the two share one request.
  const { data: summary, isLoading, isError } = useQuery({
    queryKey: ['shiprocket', orderId, orderStatus],
    queryFn: () => getShiprocketSummary(orderId),
  })

  const booked = Boolean(summary?.shipment?.awb)
  const hasOpenShipment = Boolean(summary?.shipment || summary?.cancelError)
  const connected = Boolean(summary?.configured)
  // Connected, but this order is past the stage where a courier can be booked and never had one.
  const shiprocketClosed = connected && !summary?.canBook && !hasOpenShipment

  const disabledReason: Record<Mode, string> = {
    shiprocket: isError
      ? 'Shiprocket status could not be loaded. Reload the page to try again.'
      : shiprocketClosed
        ? 'Shiprocket booking is open while the order is Confirmed or Packing.'
        : '',
    manual: booked
      ? 'This order is booked through Shiprocket. Cancel that shipment to ship it manually.'
      : summary?.shipment
        ? 'This order has a Shiprocket shipment. Finish the booking or cancel it to ship it manually.'
        : '',
  }

  const fallback: Mode = (() => {
    if (booked || hasOpenShipment) return 'shiprocket'
    if (!connected || shiprocketClosed || isError) return 'manual'
    if (manualTracking) return 'manual'
    return summary?.storeMode === 'shiprocket' ? 'shiprocket' : 'manual'
  })()
  const mode: Mode = picked && !disabledReason[picked] ? picked : fallback

  function choose(next: Mode) {
    if (!disabledReason[next]) setPicked(next)
  }

  const options: Array<{ key: Mode; label: string; Icon: typeof Truck }> = [
    { key: 'shiprocket', label: 'Shiprocket', Icon: Truck },
    { key: 'manual', label: 'Manual', Icon: Pencil },
  ]
  // With Shiprocket switched off on the API server there is only one way to ship, so the choice
  // (and every mention of Shiprocket) is left out. An order that already has a Shiprocket shipment
  // still shows it.
  const showChoice = connected || hasOpenShipment
  const hint = showChoice || isError ? disabledReason.shiprocket || disabledReason.manual : ''

  return (
    <section className="admin-card rounded-lg p-5">
      <div className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-[15px] font-bold text-[var(--text)]">Shipping</h2>
          <p className="mt-1 text-xs text-[var(--muted)]">
            {mode === 'shiprocket'
              ? booked ? 'Courier booked through Shiprocket.' : 'Compare couriers, book pickup and print the label.'
              : 'Enter the courier and tracking number yourself.'}
          </p>
        </div>

        {showChoice && <div role="tablist" aria-label="How to ship this order" className="inline-flex shrink-0 self-start rounded-lg border border-[var(--line)] bg-[var(--panel-strong)] p-1 sm:self-auto">
          {options.map(({ key, label, Icon }) => {
            const active = mode === key
            const disabled = Boolean(disabledReason[key]) || isLoading
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={disabled}
                title={disabledReason[key] || undefined}
                onClick={() => choose(key)}
                className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[var(--burgundy)] text-white shadow-sm'
                    : 'text-[var(--muted)] hover:text-[var(--text)]'
                } ${disabled && !active ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'}`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            )
          })}
        </div>}
      </div>

      {hint &&<p className="mb-4 text-xs text-[var(--muted)]">{hint}</p>}
      {!hint && summary && connected && mode !== summary.storeMode && (
        <p className="mb-4 text-xs text-[var(--muted)]">
          The store's shipping method is {summary.storeMode === 'shiprocket' ? 'Shiprocket' : 'Manual'}; this order is being shipped the other way.
        </p>
      )}

      {isLoading ? (
        <div className="flex items-center gap-2 py-6 text-sm text-[var(--muted)]">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading shipping details…
        </div>
      ) : mode === 'shiprocket' ? (
        <ShiprocketPanel orderId={orderId} orderStatus={orderStatus} canManage={canManage} manualTracking={manualTracking} />
      ) : (
        children
      )}
    </section>
  )
}
