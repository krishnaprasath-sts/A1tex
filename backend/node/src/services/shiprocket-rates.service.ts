/**
 * Live Shiprocket rates for the storefront checkout (used when the store's shipping mode is
 * "shiprocket"). Every failure returns null so the caller can fall back to the state-wise rate
 * table — a courier API problem must never stop a customer from checking out.
 */
import {
  checkServiceability,
  getConfiguredPickupLocation,
  isShiprocketConfigured,
  type ShiprocketCourierOption,
} from './shiprocket.service.js'
import { env } from '../config/env.js'
import { buildParcel, chargeableWeightKg, type ProductParcelFields } from './parcel.service.js'

export const STANDARD_CODE = 'shiprocket_standard'
export const EXPRESS_CODE = 'shiprocket_express'

export interface LiveShippingOption {
  code: string
  name: string
  /** What the customer pays: the courier's rate rounded up to a whole rupee. */
  rate: number
  estimatedDays: string
  courierId: number
  courierName: string
  /** What Shiprocket bills the store for this courier. */
  courierRate: number
}

export interface LiveRateItem extends ProductParcelFields {
  quantity: number
}

// ─── Pickup origin ────────────────────────────────────

let pickupCache: { pincode: string; nickname: string; verified: boolean; expiresAt: number } | null = null

/** Where parcels are collected from, or null when the configured pickup location is unknown. */
export async function getPickupOrigin(): Promise<{ pincode: string; nickname: string; verified: boolean } | null> {
  if (pickupCache && pickupCache.expiresAt > Date.now()) return pickupCache

  const location = await getConfiguredPickupLocation()
  if (!location) return null
  const pincode = location.pincode || env.WAREHOUSE_PINCODE
  if (!/^\d{6}$/.test(pincode)) return null

  pickupCache = { pincode, nickname: location.nickname, verified: location.verified, expiresAt: Date.now() + 10 * 60 * 1000 }
  return pickupCache
}

// ─── Choosing what to offer the customer ──────────────

function deliveryDays(courier: ShiprocketCourierOption): number | null {
  const n = parseInt(courier.estimatedDays, 10)
  return Number.isFinite(n) && n > 0 ? n : null
}

function toOption(code: string, name: string, courier: ShiprocketCourierOption): LiveShippingOption {
  const days = deliveryDays(courier)
  return {
    code,
    name,
    rate: Math.ceil(courier.rate),
    estimatedDays: days ? `${days} day${days === 1 ? '' : 's'} after dispatch` : '2-7 days after dispatch',
    courierId: courier.courierId,
    courierName: courier.name,
    courierRate: courier.rate,
  }
}

/**
 * From everything Shiprocket can send, offer at most two choices: Standard (the cheapest courier)
 * and, only if some courier is genuinely faster and costs more, Express (the fastest one).
 */
export function pickCheckoutOptions(couriers: ShiprocketCourierOption[]): LiveShippingOption[] {
  const usable = couriers.filter(c => Number.isFinite(c.rate) && c.rate > 0)
  if (usable.length === 0) return []

  const byPriceThenSpeed = (a: ShiprocketCourierOption, b: ShiprocketCourierOption) =>
    a.rate - b.rate || (deliveryDays(a) ?? 99) - (deliveryDays(b) ?? 99)
  const cheapest = [...usable].sort(byPriceThenSpeed)[0]
  const options = [toOption(STANDARD_CODE, 'Standard Delivery', cheapest)]

  const cheapestDays = deliveryDays(cheapest)
  if (cheapestDays !== null) {
    const faster = usable
      .filter(c => (deliveryDays(c) ?? 99) < cheapestDays && c.rate > cheapest.rate)
      .sort((a, b) => (deliveryDays(a) ?? 99) - (deliveryDays(b) ?? 99) || a.rate - b.rate)
    if (faster.length > 0) options.push(toOption(EXPRESS_CODE, 'Express Delivery', faster[0]))
  }
  return options
}

// ─── Live lookup with a short cache ───────────────────

// Rates are kept for a few minutes so the amount the customer saw is the amount the order is
// validated against a moment later, and so typing an address does not hit Shiprocket repeatedly.
const CACHE_MS = 10 * 60 * 1000
const CACHE_MAX = 500
const LOOKUP_TIMEOUT_MS = 7000
const rateCache = new Map<string, { options: LiveShippingOption[]; expiresAt: number }>()

export function clearLiveRateCache() {
  rateCache.clear()
  pickupCache = null
}

/**
 * Checkout options for one cart going to one pincode, or null when live rates cannot be used
 * (Shiprocket not connected, bad pincode, API problem, or no courier serves the pincode).
 */
export async function liveShippingOptions(
  deliveryPincode: string | undefined,
  items: LiveRateItem[],
  declaredValue = 0,
): Promise<LiveShippingOption[] | null> {
  const pincode = String(deliveryPincode || '').replace(/\D/g, '')
  if (!isShiprocketConfigured() || !/^\d{6}$/.test(pincode)) return null

  const { parcel } = buildParcel(items.map(item => ({
    productId: null,
    name: '',
    quantity: item.quantity,
    product: item,
  })))

  try {
    const origin = await getPickupOrigin()
    if (!origin) return null

    const key = `${origin.pincode}|${pincode}|${parcel.weightKg}|${parcel.lengthCm}x${parcel.breadthCm}x${parcel.heightCm}`
    const cached = rateCache.get(key)
    if (cached && cached.expiresAt > Date.now()) return cached.options.length > 0 ? cached.options : null

    const couriers = await Promise.race([
      checkServiceability({
        pickupPincode: origin.pincode,
        deliveryPincode: pincode,
        weightKg: parcel.weightKg,
        lengthCm: parcel.lengthCm,
        breadthCm: parcel.breadthCm,
        heightCm: parcel.heightCm,
        cod: false,
        declaredValue: declaredValue > 0 ? Math.round(declaredValue) : undefined,
      }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Shiprocket rate lookup timed out')), LOOKUP_TIMEOUT_MS)),
    ])

    const options = pickCheckoutOptions(couriers)
    if (rateCache.size >= CACHE_MAX) rateCache.clear()
    // "No courier serves this pincode" is remembered only briefly, in case it was a passing error.
    rateCache.set(key, { options, expiresAt: Date.now() + (options.length > 0 ? CACHE_MS : 2 * 60 * 1000) })
    return options.length > 0 ? options : null
  } catch (err: any) {
    console.warn(`[ShiprocketRates] live rates unavailable for ${pincode} (${chargeableWeightKg(parcel)} kg), using rate table:`, err?.message)
    return null
  }
}
