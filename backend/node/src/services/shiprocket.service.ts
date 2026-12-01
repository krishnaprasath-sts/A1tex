import { env } from '../config/env.js'

const BASE = env.SHIPROCKET_API_BASE_URL.replace(/\/+$/, '')

// Shiprocket tokens last 10 days; refresh well before that, and also on any 401.
const TOKEN_TTL_MS = 8 * 24 * 60 * 60 * 1000
const REQUEST_TIMEOUT_MS = 20_000

let cachedToken: { token: string; expiresAt: number } | null = null

export class ShiprocketError extends Error {
  status: number
  body: unknown

  constructor(message: string, status = 502, body: unknown = null) {
    super(message)
    this.name = 'ShiprocketError'
    this.status = status
    this.body = body
  }
}

export function isShiprocketConfigured(): boolean {
  return Boolean(env.SHIPROCKET_EMAIL && env.SHIPROCKET_PASSWORD)
}

/** Turn Shiprocket's various error shapes into one readable sentence. */
function describeError(body: any, fallback: string): string {
  if (!body || typeof body !== 'object') return fallback
  const parts: string[] = []
  if (typeof body.message === 'string' && body.message.trim()) parts.push(body.message.trim())
  if (body.errors && typeof body.errors === 'object') {
    for (const value of Object.values(body.errors)) {
      const list = Array.isArray(value) ? value : [value]
      for (const item of list) {
        if (typeof item === 'string' && item.trim()) parts.push(item.trim())
      }
    }
  }
  return parts.length > 0 ? Array.from(new Set(parts)).join(' ') : fallback
}

async function rawRequest(method: 'GET' | 'POST', path: string, body: unknown, token?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`

  let res: globalThis.Response
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (err: any) {
    const reason = err?.name === 'TimeoutError' ? 'timed out' : (err?.message || 'network error')
    throw new ShiprocketError(`Could not reach Shiprocket (${reason}).`, 504)
  }

  const text = await res.text()
  let json: any = null
  try { json = text ? JSON.parse(text) : null } catch { json = null }
  return { res, json, text }
}

export async function getToken(forceRefresh = false): Promise<string> {
  if (!forceRefresh && cachedToken && cachedToken.expiresAt > Date.now()) {
    return cachedToken.token
  }
  if (!isShiprocketConfigured()) {
    throw new ShiprocketError('Shiprocket is not configured. Set SHIPROCKET_EMAIL and SHIPROCKET_PASSWORD on the API server.', 503)
  }

  const { res, json } = await rawRequest('POST', '/auth/login', {
    email: env.SHIPROCKET_EMAIL,
    password: env.SHIPROCKET_PASSWORD,
  })
  if (!res.ok || !json?.token) {
    cachedToken = null
    throw new ShiprocketError(
      `Shiprocket login failed: ${describeError(json, `HTTP ${res.status}`)} Check the API user email and password.`,
      502,
      json,
    )
  }

  cachedToken = { token: json.token, expiresAt: Date.now() + TOKEN_TTL_MS }
  return json.token
}

export function clearToken() {
  cachedToken = null
}

/** Authenticated call. Retries once with a fresh token if Shiprocket says the token is stale. */
async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let token = await getToken()
  let { res, json, text } = await rawRequest(method, path, body, token)

  if (res.status === 401) {
    token = await getToken(true)
    ;({ res, json, text } = await rawRequest(method, path, body, token))
  }

  if (!res.ok) {
    throw new ShiprocketError(
      describeError(json, `Shiprocket returned HTTP ${res.status}${text ? `: ${text.slice(0, 200)}` : ''}`),
      res.status,
      json,
    )
  }
  return json as T
}

// ─── Pickup locations ─────────────────────────────────

export interface ShiprocketPickupLocation {
  nickname: string
  pincode: string
  city: string
  state: string
  primary: boolean
  /** Shiprocket only collects parcels from an address whose phone number has been verified. */
  verified: boolean
}

export async function listPickupLocations(): Promise<ShiprocketPickupLocation[]> {
  const data = await request<any>('GET', '/settings/company/pickup')
  const rows: any[] = data?.data?.shipping_address || []
  return rows.map(row => ({
    nickname: String(row.pickup_location || ''),
    pincode: String(row.pin_code || ''),
    city: String(row.city || ''),
    state: String(row.state || ''),
    primary: Number(row.is_primary_location) === 1,
    verified: Number(row.phone_verified) === 1,
  }))
}

/** The pickup location orders are created against, or null if the configured nickname is unknown. */
export async function getConfiguredPickupLocation(): Promise<ShiprocketPickupLocation | null> {
  const wanted = env.SHIPROCKET_PICKUP_LOCATION.trim().toLowerCase()
  const locations = await listPickupLocations()
  return locations.find(l => l.nickname.trim().toLowerCase() === wanted) || null
}

/** Shiprocket wallet balance in rupees (bookings are paid from it), or null if it cannot be read. */
export async function getWalletBalance(): Promise<number | null> {
  try {
    const data = await request<any>('GET', '/account/details/wallet-balance')
    const balance = Number(data?.data?.balance_amount)
    return Number.isFinite(balance) ? balance : null
  } catch {
    return null
  }
}

// ─── Courier serviceability ───────────────────────────

export interface ShiprocketCourierOption {
  courierId: number
  name: string
  /** What Shiprocket will bill you for this shipment (freight + COD fee). */
  rate: number
  freightCharge: number
  codCharge: number
  etd: string
  estimatedDays: string
  rating: number
  isSurface: boolean
  recommended: boolean
}

export async function checkServiceability(params: {
  pickupPincode: string
  deliveryPincode: string
  weightKg: number
  cod?: boolean
  declaredValue?: number
  lengthCm?: number
  breadthCm?: number
  heightCm?: number
}): Promise<ShiprocketCourierOption[]> {
  const qs = new URLSearchParams({
    pickup_postcode: params.pickupPincode,
    delivery_postcode: params.deliveryPincode,
    weight: String(params.weightKg),
    cod: params.cod ? '1' : '0',
  })
  if (params.declaredValue) qs.set('declared_value', String(params.declaredValue))
  if (params.lengthCm) qs.set('length', String(params.lengthCm))
  if (params.breadthCm) qs.set('breadth', String(params.breadthCm))
  if (params.heightCm) qs.set('height', String(params.heightCm))

  let data: any
  try {
    data = await request<any>('GET', `/courier/serviceability/?${qs.toString()}`)
  } catch (err) {
    // Shiprocket answers 404 when no courier serves the pincode — that's "no options", not a failure.
    if (err instanceof ShiprocketError && err.status === 404) return []
    throw err
  }

  const companies: any[] = data?.data?.available_courier_companies || []
  const recommendedId = Number(
    data?.data?.shiprocket_recommended_courier_id || data?.data?.recommended_courier_company_id || 0,
  )

  return companies
    .map(c => {
      const freightCharge = Number(c.freight_charge ?? 0)
      const codCharge = Number(c.cod_charges ?? 0)
      return {
        courierId: Number(c.courier_company_id),
        name: String(c.courier_name || ''),
        rate: Number(c.rate ?? freightCharge + codCharge),
        freightCharge,
        codCharge,
        etd: String(c.etd || ''),
        estimatedDays: String(c.estimated_delivery_days || ''),
        rating: Number(c.rating ?? 0),
        isSurface: Boolean(c.is_surface),
        recommended: Number(c.courier_company_id) === recommendedId,
      }
    })
    .filter(c => Number.isFinite(c.courierId) && c.courierId > 0)
    .sort((a, b) => a.rate - b.rate)
}

// ─── Orders / shipments ───────────────────────────────

export interface CreateShipmentInput {
  /** Reference shown in Shiprocket. Must be unique per Shiprocket order. */
  reference: string
  orderDate: Date
  customerName: string
  email: string
  phone: string
  address: string
  city: string
  state: string
  pincode: string
  items: Array<{ name: string; sku: string; quantity: number; price: number }>
  cod: boolean
  /** Amount the customer pays in total (collected by the courier when COD). */
  orderTotal: number
  weightKg: number
  lengthCm: number
  breadthCm: number
  heightCm: number
}

export interface CreateShipmentResult {
  shiprocketOrderId: number
  shipmentId: number
  status: string
}

function formatOrderDate(date: Date): string {
  // Shiprocket expects "YYYY-MM-DD HH:mm" in Indian time.
  const ist = new Date(date.getTime() + 5.5 * 60 * 60 * 1000)
  return ist.toISOString().slice(0, 16).replace('T', ' ')
}

export async function createShipment(input: CreateShipmentInput): Promise<CreateShipmentResult> {
  const nameParts = input.customerName.trim().split(/\s+/).filter(Boolean)
  const firstName = nameParts[0] || 'Customer'
  const lastName = nameParts.slice(1).join(' ')

  const body: Record<string, unknown> = {
    order_id: input.reference,
    order_date: formatOrderDate(input.orderDate),
    pickup_location: env.SHIPROCKET_PICKUP_LOCATION,
    comment: `A1 Tex order ${input.reference}`,
    billing_customer_name: firstName,
    billing_last_name: lastName,
    billing_address: input.address,
    billing_city: input.city,
    billing_pincode: input.pincode,
    billing_state: input.state,
    billing_country: 'India',
    billing_email: input.email,
    billing_phone: input.phone,
    shipping_is_billing: true,
    order_items: input.items.map((item, i) => ({
      name: item.name.slice(0, 180),
      sku: item.sku || `ITEM-${i + 1}`,
      units: item.quantity,
      selling_price: item.price,
    })),
    payment_method: input.cod ? 'COD' : 'Prepaid',
    sub_total: input.orderTotal,
    length: input.lengthCm,
    breadth: input.breadthCm,
    height: input.heightCm,
    weight: input.weightKg,
  }
  if (env.SHIPROCKET_CHANNEL_ID) body.channel_id = env.SHIPROCKET_CHANNEL_ID

  const data = await request<any>('POST', '/orders/create/adhoc', body)

  // A wrong pickup nickname (and a few other problems) come back as HTTP 200 with no shipment.
  if (!data?.shipment_id || !data?.order_id) {
    throw new ShiprocketError(
      describeError(data, 'Shiprocket did not create the shipment.'),
      422,
      data,
    )
  }

  return {
    shiprocketOrderId: Number(data.order_id),
    shipmentId: Number(data.shipment_id),
    status: String(data.status || ''),
  }
}

export interface AssignAwbResult {
  awbCode: string
  courierId: number
  courierName: string
}

export async function assignAwb(shipmentId: number | string, courierId?: number | string): Promise<AssignAwbResult> {
  const body: Record<string, unknown> = { shipment_id: shipmentId }
  if (courierId) body.courier_id = courierId

  const data = await request<any>('POST', '/courier/assign/awb', body)
  const inner = data?.response?.data || {}
  const awbCode = String(inner.awb_code || '')

  if (Number(data?.awb_assign_status) !== 1 || !awbCode) {
    const reason = inner.awb_assign_error || describeError(data, 'The courier did not issue an AWB.')
    throw new ShiprocketError(String(reason), 422, data)
  }

  return {
    awbCode,
    courierId: Number(inner.courier_company_id || courierId || 0),
    courierName: String(inner.courier_name || ''),
  }
}

export interface PickupResult {
  scheduledDate: string
  token: string
  message: string
}

export async function generatePickup(shipmentId: number | string): Promise<PickupResult> {
  const data = await request<any>('POST', '/courier/generate/pickup', { shipment_id: [shipmentId] })
  const inner = data?.response || {}

  if (Number(data?.pickup_status) !== 1) {
    throw new ShiprocketError(describeError(data, 'Shiprocket could not schedule the pickup.'), 422, data)
  }

  return {
    scheduledDate: String(inner.pickup_scheduled_date || ''),
    token: String(inner.pickup_token_number || ''),
    message: typeof inner.data === 'string' ? inner.data : '',
  }
}

export async function generateLabel(shipmentId: number | string): Promise<string> {
  const data = await request<any>('POST', '/courier/generate/label', { shipment_id: [shipmentId] })
  const url = String(data?.label_url || '')
  if (Number(data?.label_created) !== 1 || !url) {
    throw new ShiprocketError(describeError(data, 'Shiprocket could not generate the label.'), 422, data)
  }
  return url
}

/** Cancels the order in Shiprocket. Takes Shiprocket's own numeric order id, not our order number. */
export async function cancelShiprocketOrder(shiprocketOrderId: number | string): Promise<void> {
  await request<any>('POST', '/orders/cancel', { ids: [Number(shiprocketOrderId)] })
}

/** Shiprocket's own status label for an order (e.g. "NEW", "CANCELED"), or '' if it cannot be read. */
export async function getShiprocketOrderStatus(shiprocketOrderId: number | string): Promise<string> {
  const data = await request<any>('GET', `/orders/show/${encodeURIComponent(String(shiprocketOrderId))}`)
  return String(data?.data?.status || '').trim().toUpperCase()
}

export interface TrackingScan {
  date: string
  activity: string
  location: string
}

export interface TrackingResult {
  status: string
  etd: string
  trackUrl: string
  scans: TrackingScan[]
}

export async function trackByAwb(awb: string): Promise<TrackingResult> {
  const data = await request<any>('GET', `/courier/track/awb/${encodeURIComponent(awb)}`)
  const tracking = data?.tracking_data || {}
  const shipment = Array.isArray(tracking.shipment_track) ? tracking.shipment_track[0] || {} : {}
  const activities: any[] = Array.isArray(tracking.shipment_track_activities) ? tracking.shipment_track_activities : []

  return {
    status: String(shipment.current_status || ''),
    etd: String(tracking.etd || shipment.edd || ''),
    trackUrl: String(tracking.track_url || ''),
    scans: activities.map(a => ({
      date: String(a.date || ''),
      activity: String(a.activity || a['sr-status-label'] || ''),
      location: String(a.location || ''),
    })),
  }
}

export function publicTrackingUrl(awb: string): string {
  return `https://shiprocket.co/tracking/${encodeURIComponent(awb)}`
}

// ─── Status mapping (webhook → our order pipeline) ────

export const SHIPROCKET_STATUS_MAP: Record<string, string> = {
  PICKUP: 'dispatched',
  'PICKED UP': 'dispatched',
  SHIPPED: 'dispatched',
  'IN TRANSIT': 'dispatched',
  'REACHED AT DESTINATION HUB': 'dispatched',
  'REACHED DESTINATION HUB': 'dispatched',
  'OUT FOR DELIVERY': 'out_for_delivery',
  DELIVERED: 'delivered',
  RTO: 'rto',
  'RTO INITIATED': 'rto',
  'RTO IN TRANSIT': 'rto',
  'RTO OFD': 'rto',
  'RTO NDR': 'rto',
  'RTO DELIVERED': 'returned',
  'RTO ACKNOWLEDGED': 'returned',
  RETURNED: 'returned',
}

/**
 * Map a Shiprocket status label to our order status, or null when it should not move the order.
 *
 * A cancelled *shipment* is deliberately not mapped: the admin may be cancelling it only to
 * re-book with another courier, and that must not cancel the customer's order.
 */
export function mapShiprocketStatus(srStatus: string): string | null {
  const key = String(srStatus || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()
  return SHIPROCKET_STATUS_MAP[key] || null
}
