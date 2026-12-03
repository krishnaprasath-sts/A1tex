import { Setting, ShippingRate } from '../models/index.js'
import { liveShippingOptions } from './shiprocket-rates.service.js'

export interface CompanyInfo {
  name: string
  address: string
  city: string
  gstin: string
  pan: string
  phone: string
  whatsapp?: string
  instagram?: string
  email: string
  invoicePrefix: string
  logoUrl: string
}

/**
 * How the store ships: "manual" charges the state-wise rate table and tracking is entered by hand;
 * "shiprocket" charges Shiprocket's live rate at checkout and orders are booked through Shiprocket.
 */
export type ShippingMode = 'manual' | 'shiprocket'

export interface ShippingConfig {
  freeShippingEnabled: boolean
  freeShippingThreshold: number
  mode: ShippingMode
}

export interface GuestDiscountPopupConfig {
  enabled: boolean
  discountPercentage: number
  message: string
}

const defaultCompany: CompanyInfo = {
  name: 'A1 tex',
  address: 'A1 Tex & elampillai_silks, Elampillai',
  city: 'Salem, Tamil Nadu — 637502',
  gstin: '33ABCDE1234F1Z5',
  pan: 'ABCDE1234F',
  phone: '+91 95144 61405',
  whatsapp: '9514461405',
  instagram: 'https://www.instagram.com/elampillai_silks?stkn=OGJ3eGRzYmw0OWN1',
  email: 'a1texelmpillai@gmail.com',
  invoicePrefix: 'INV',
  logoUrl: '/uploads/a1-tex-logo.png',
}

const defaultShipping: ShippingConfig = {
  freeShippingEnabled: false,
  freeShippingThreshold: 0,
  mode: 'manual',
}

const defaultGuestDiscountPopup: GuestDiscountPopupConfig = {
  enabled: false,
  discountPercentage: 10,
  message: 'Register now and get {percentage}% OFF on your purchase!',
}

let cachedCompany: CompanyInfo | null = null
let cachedShipping: ShippingConfig | null = null
let cachedGuestDiscountPopup: GuestDiscountPopupConfig | null = null

export async function getCompanyInfo(): Promise<CompanyInfo> {
  if (cachedCompany) return cachedCompany
  const setting = await Setting.findOne({ where: { key: 'company_info' } })
  if (!setting) return defaultCompany
  const value = setting.get('value') as Record<string, unknown>
  cachedCompany = { ...defaultCompany, ...value } as CompanyInfo
  return cachedCompany
}

export function invalidateCompanyCache() {
  cachedCompany = null
}

export async function getShippingConfig(): Promise<ShippingConfig> {
  if (cachedShipping) return cachedShipping
  try {
    const setting = await Setting.findOne({ where: { key: 'shipping_config' } })
    if (!setting) return defaultShipping
    const value = setting.get('value') as Record<string, unknown>
    cachedShipping = {
      freeShippingEnabled: Boolean(value.freeShippingEnabled),
      freeShippingThreshold: Number(value.freeShippingThreshold) || 0,
      mode: value.mode === 'shiprocket' ? 'shiprocket' : 'manual',
    }
    return cachedShipping
  } catch {
    return defaultShipping
  }
}

export function invalidateShippingCache() {
  cachedShipping = null
}

export async function getGuestDiscountPopupConfig(): Promise<GuestDiscountPopupConfig> {
  if (cachedGuestDiscountPopup) return cachedGuestDiscountPopup
  try {
    const setting = await Setting.findOne({ where: { key: 'guest_discount_popup' } })
    if (!setting) return defaultGuestDiscountPopup
    const value = setting.get('value') as Record<string, unknown>
    cachedGuestDiscountPopup = {
      enabled: Boolean(value.enabled),
      discountPercentage: Number(value.discountPercentage) || 0,
      message: typeof value.message === 'string' && value.message.trim() ? value.message : defaultGuestDiscountPopup.message,
    }
    return cachedGuestDiscountPopup
  } catch {
    return defaultGuestDiscountPopup
  }
}

export interface CourierRateConfig {
  id: string
  name: string
  code: string
  active: boolean
  trackingUrlTemplate?: string
  rateTamilNadu: number | null
  rateSouthIndia: number | null // Karnataka, Andhra Pradesh, Kerala, Telangana
  rateRestOfIndia: number | null // Other states
  rateAllIndiaFlat: number | null // Flat rate across all India (e.g. 70 for India Post)
  estimatedDaysTamilNadu?: string
  estimatedDaysSouthIndia?: string
  estimatedDaysRestOfIndia?: string
  estimatedDaysAllIndia?: string
}

export const defaultCouriers: CourierRateConfig[] = [
  {
    id: 'st_courier',
    name: 'ST Courier',
    code: 'st_courier',
    active: true,
    rateTamilNadu: 40,
    rateSouthIndia: null,
    rateRestOfIndia: null,
    rateAllIndiaFlat: null,
    estimatedDaysTamilNadu: '1-2 business days',
    trackingUrlTemplate: 'https://stcourier.com/track',
  },
  {
    id: 'dtdc',
    name: 'DTDC Courier',
    code: 'dtdc',
    active: true,
    rateTamilNadu: 40,
    rateSouthIndia: 60,
    rateRestOfIndia: 150,
    rateAllIndiaFlat: null,
    estimatedDaysTamilNadu: '1-2 business days',
    estimatedDaysSouthIndia: '2-4 business days',
    estimatedDaysRestOfIndia: '4-6 business days',
    trackingUrlTemplate: 'https://track.dtdc.com',
  },
  {
    id: 'professional',
    name: 'The Professional Couriers',
    code: 'professional',
    active: true,
    rateTamilNadu: 40,
    rateSouthIndia: 60,
    rateRestOfIndia: 150,
    rateAllIndiaFlat: null,
    estimatedDaysTamilNadu: '1-2 business days',
    estimatedDaysSouthIndia: '2-4 business days',
    estimatedDaysRestOfIndia: '4-6 business days',
    trackingUrlTemplate: 'https://www.tpcindia.com',
  },
  {
    id: 'indiapost',
    name: 'India Post (Speed Post)',
    code: 'indiapost',
    active: true,
    rateTamilNadu: null,
    rateSouthIndia: null,
    rateRestOfIndia: null,
    rateAllIndiaFlat: 70,
    estimatedDaysAllIndia: '3-7 business days',
    trackingUrlTemplate: 'https://www.indiapost.gov.in',
  },
]

let cachedCouriers: CourierRateConfig[] | null = null

export async function getCourierConfig(): Promise<CourierRateConfig[]> {
  if (cachedCouriers) return cachedCouriers
  try {
    const setting = await Setting.findOne({ where: { key: 'courier_config' } })
    if (!setting) return defaultCouriers
    const value = setting.get('value')
    if (Array.isArray(value) && value.length > 0) {
      cachedCouriers = value as CourierRateConfig[]
      return cachedCouriers
    }
    return defaultCouriers
  } catch {
    return defaultCouriers
  }
}

export function invalidateCourierCache() {
  cachedCouriers = null
}

export type ShippingRegion = 'tamilnadu' | 'southindia' | 'restofindia'

export function detectRegion(stateName: string): ShippingRegion {
  if (!stateName) return 'restofindia'
  const s = stateName.toLowerCase().replace(/[^a-z]/g, '')
  if (s.includes('tamilnadu') || s === 'tn' || s.includes('tamil')) {
    return 'tamilnadu'
  }
  if (
    s.includes('karnataka') || s === 'ka' ||
    s.includes('andhra') || s.includes('andhrapradesh') || s === 'ap' ||
    s.includes('kerala') || s === 'kl' ||
    s.includes('telangana') || s === 'ts' || s === 'tg'
  ) {
    return 'southindia'
  }
  return 'restofindia'
}

export interface ResolvedShippingOption {
  id: string
  name: string
  code: string
  rate: number
  /** Courier's configured rate for a single parcel below 1 kg. */
  baseRate: number
  /** Number of 500 g units the parcel was billed as (1 = base rate only). */
  units: number
  estimatedDays: string
  trackingUrlTemplate?: string
  isFreeShipping?: boolean
  /** Where the price came from: the state-wise rate table, or a live Shiprocket quote. */
  source?: 'table' | 'shiprocket'
}

export interface ShippingWeightItem {
  weightKg?: number | null
  quantity: number
  /** Packed size of one piece; only used for live Shiprocket quotes. */
  lengthCm?: number | null
  breadthCm?: number | null
  heightCm?: number | null
}

/** Weight slab size above the 1 kg base allowance. */
export const SHIPPING_SLAB_KG = 0.5

/**
 * Count how many "500 g units" a parcel contains for shipping purposes.
 *
 * Each saree counts as one unit (a single saree is always below 1 kg, so it
 * is covered by the courier's base rate). A product with a configured weight
 * above 1 kg counts as 1 unit plus one extra unit per started 500 g above
 * 1 kg. Quantity multiplies the per-product units.
 *
 * No items → 1 unit (base rate only).
 */
export function shippingUnitsFor(items?: ShippingWeightItem[] | null): number {
  if (!items || items.length === 0) return 1
  let units = 0
  for (const item of items) {
    const qty = Math.max(1, Math.floor(Number(item.quantity) || 1))
    const weight = Number(item.weightKg) || 0
    const perPiece = weight > 1
      ? 1 + Math.ceil((weight - 1) / SHIPPING_SLAB_KG - 1e-9)
      : 1
    units += qty * perPiece
  }
  return Math.max(1, units)
}

/**
 * Courier base rate covers the first unit (parcel below 1 kg). Every extra
 * 500 g unit above that adds HALF the base rate:
 *
 *   1 saree  (≤ 1 kg)   → base             e.g. 40 / 60 / 150
 *   2 sarees (≤ 1.5 kg) → base + ½ base    e.g. 60 / 90 / 225
 *   3 sarees (≤ 2 kg)   → base + ½ + ½     e.g. 80 / 120 / 300
 *
 * The base rate itself comes from the courier/state rate table, so the same
 * rule works for every courier and destination.
 */
export function computeShippingCharge(baseRate: number, units: number): number {
  const base = Number(baseRate) || 0
  if (base <= 0) return 0
  const extraUnits = Math.max(0, Math.floor(units) - 1)
  const total = base + extraUnits * (base / 2)
  return Math.round(total * 100) / 100
}

export async function resolveShippingOptions(
  stateName: string,
  _pincode?: string,
  subtotal: number = 0,
  items?: ShippingWeightItem[] | null,
  /** tableOnly: skip live Shiprocket quotes and price from the state-wise table. */
  opts: { tableOnly?: boolean } = {},
): Promise<ResolvedShippingOption[]> {
  const shippingConfig = await getShippingConfig()
  const isFree = Boolean(
    shippingConfig.freeShippingEnabled &&
    shippingConfig.freeShippingThreshold > 0 &&
    subtotal >= shippingConfig.freeShippingThreshold,
  )
  const units = shippingUnitsFor(items)
  const priced = (base: number) => (isFree ? 0 : computeShippingCharge(base, units))

  // 0. Shiprocket mode: quote the real courier price for this pincode and parcel. Anything that
  //    stops a live quote (no pincode yet, API down, pincode not served) falls through to the table.
  if (shippingConfig.mode === 'shiprocket' && !opts.tableOnly) {
    const live = await liveShippingOptions(_pincode, items && items.length > 0 ? items : [{ quantity: 1 }], subtotal)
    if (live) {
      return live.map(option => ({
        id: option.code,
        name: option.name,
        code: option.code,
        rate: isFree ? 0 : option.rate,
        baseRate: option.rate,
        units,
        estimatedDays: option.estimatedDays,
        isFreeShipping: isFree,
        source: 'shiprocket' as const,
      }))
    }
  }

  // 1. Check if we have records in shipping_rates table for this state
  if (stateName && stateName.trim()) {
    try {
      const dynamicRates = await ShippingRate.findAll({
        where: { state: stateName.trim(), active: true },
        order: [['amount', 'ASC']],
      })

      if (dynamicRates.length > 0) {
        const courierLabels: Record<string, string> = {
          st_courier: 'ST Courier',
          dtdc: 'DTDC Courier',
          professional: 'The Professional Courier',
          indiapost: 'India Post',
        }

        return dynamicRates.map((r: any) => ({
          id: String(r.id),
          name: courierLabels[r.courierService] || r.courierService,
          code: r.courierService,
          rate: priced(Number(r.amount)),
          baseRate: Number(r.amount),
          units,
          estimatedDays: r.estimatedDays || '2-5 business days',
          isFreeShipping: isFree,
        }))
      }
    } catch (err) {
      console.warn('[resolveShippingOptions] ShippingRate lookup failed, using courier fallback:', err)
    }
  }

  const couriers = await getCourierConfig()
  const region = detectRegion(stateName)

  const options: ResolvedShippingOption[] = []

  for (const c of couriers) {
    if (!c.active) continue

    let baseRate: number | null = null
    let estimatedDays = '2-5 business days'

    if (c.rateAllIndiaFlat !== null && c.rateAllIndiaFlat !== undefined) {
      baseRate = Number(c.rateAllIndiaFlat)
      estimatedDays = c.estimatedDaysAllIndia || '3-7 business days'
    } else if (region === 'tamilnadu') {
      if (c.rateTamilNadu !== null && c.rateTamilNadu !== undefined) {
        baseRate = Number(c.rateTamilNadu)
        estimatedDays = c.estimatedDaysTamilNadu || '1-2 business days'
      }
    } else if (region === 'southindia') {
      if (c.rateSouthIndia !== null && c.rateSouthIndia !== undefined) {
        baseRate = Number(c.rateSouthIndia)
        estimatedDays = c.estimatedDaysSouthIndia || '2-4 business days'
      }
    } else {
      if (c.rateRestOfIndia !== null && c.rateRestOfIndia !== undefined) {
        baseRate = Number(c.rateRestOfIndia)
        estimatedDays = c.estimatedDaysRestOfIndia || '4-7 business days'
      }
    }

    // If courier does not service this region/state, skip it
    if (baseRate === null) continue

    options.push({
      id: c.id,
      name: c.name,
      code: c.code,
      rate: priced(baseRate),
      baseRate,
      units,
      estimatedDays,
      trackingUrlTemplate: c.trackingUrlTemplate,
      isFreeShipping: isFree,
    })
  }

  if (options.length === 0) {
    for (const c of defaultCouriers) {
      const fallbackBase = Number(c.rateAllIndiaFlat ?? c.rateRestOfIndia ?? c.rateTamilNadu ?? 50)
      options.push({
        id: c.id,
        name: c.name,
        code: c.code,
        rate: priced(fallbackBase),
        baseRate: fallbackBase,
        units,
        estimatedDays: c.estimatedDaysAllIndia ?? c.estimatedDaysRestOfIndia ?? '2-5 business days',
        trackingUrlTemplate: c.trackingUrlTemplate,
        isFreeShipping: isFree,
      })
    }
  }

  return options
}

export function invalidateGuestDiscountPopupCache() {
  cachedGuestDiscountPopup = null
}

// ─── Maintenance mode ───────────────────────────────────────────────────────
// One switch in the admin panel. While it is on the storefront shows only an "under maintenance"
// page and new orders are refused. The admin panel and payment confirmations keep working.

const MAINTENANCE_KEY = 'maintenance_mode'
// Read again every few seconds instead of only when this process changes it, so the switch also
// reaches the other API processes when the host runs more than one.
const MAINTENANCE_CACHE_MS = 5000
let cachedMaintenance: { enabled: boolean; readAt: number } | null = null

/** What is stored under the maintenance setting, read as on/off. Anything unclear counts as off. */
export function maintenanceEnabledFrom(value: unknown): boolean {
  return Boolean(value && typeof value === 'object' && (value as Record<string, unknown>).enabled === true)
}

export async function isMaintenanceMode(): Promise<boolean> {
  if (cachedMaintenance && Date.now() - cachedMaintenance.readAt < MAINTENANCE_CACHE_MS) return cachedMaintenance.enabled
  try {
    const setting = await Setting.findOne({ where: { key: MAINTENANCE_KEY } })
    cachedMaintenance = { enabled: maintenanceEnabledFrom(setting?.get('value')), readAt: Date.now() }
    return cachedMaintenance.enabled
  } catch {
    // The database could not be read: keep the last known answer, and never close the shop on a guess.
    return cachedMaintenance?.enabled ?? false
  }
}

export async function setMaintenanceMode(enabled: boolean, adminId?: number): Promise<boolean> {
  const value = { enabled, changedAt: new Date().toISOString(), changedBy: adminId ?? null }
  const [setting, created] = await Setting.findOrCreate({ where: { key: MAINTENANCE_KEY }, defaults: { key: MAINTENANCE_KEY, value } })
  if (!created) await setting.update({ value })
  cachedMaintenance = { enabled, readAt: Date.now() }
  return enabled
}

