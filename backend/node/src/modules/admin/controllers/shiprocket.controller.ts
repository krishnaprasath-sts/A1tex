import { Request, Response } from 'express'
import { z } from 'zod'
import { env } from '../../../config/env.js'
import { Order, OrderItem, Customer, Product } from '../../../models/index.js'
import {
  DEFAULT_PIECE,
  buildParcel,
  chargeableWeightKg,
  volumetricWeightKg,
  type Parcel,
  type ParcelLine,
} from '../../../services/parcel.service.js'
import {
  ShiprocketError,
  assignAwb,
  cancelShiprocketOrder,
  checkServiceability,
  createShipment,
  generateLabel,
  generatePickup,
  getShiprocketOrderStatus,
  getWalletBalance,
  isShiprocketConfigured,
  publicTrackingUrl,
  trackByAwb,
} from '../../../services/shiprocket.service.js'
import { getPickupOrigin } from '../../../services/shiprocket-rates.service.js'
import { getShippingConfig } from '../../../services/settings.service.js'
import { writeAuditLog } from '../../../services/audit.service.js'
import { AppError } from '../../../utils/http.js'
import { adminId, idParam } from './utils.js'

/** Stages where a parcel can still be booked: paid/confirmed, not yet handed to a courier. */
const BOOKABLE_STATUSES = new Set(['confirmed', 'packing'])
/** Once the parcel is this far along, cancelling the shipment makes no sense. */
const CANCEL_BLOCKED_STATUSES = new Set(['out_for_delivery', 'delivered', 'returned'])

const parcelSchema = z.object({
  weightKg: z.coerce.number().min(0.05, 'Weight must be at least 0.05 kg.').max(50, 'Weight cannot exceed 50 kg.'),
  lengthCm: z.coerce.number().min(1, 'Length must be at least 1 cm.').max(200),
  breadthCm: z.coerce.number().min(1, 'Breadth must be at least 1 cm.').max(200),
  heightCm: z.coerce.number().min(1, 'Height must be at least 1 cm.').max(200),
})

const shipSchema = parcelSchema.extend({
  courierId: z.coerce.number().int().positive('Choose a courier.'),
})

// Orders being booked right now, so a double click cannot create two shipments.
const bookingInProgress = new Set<number>()

function toAppError(err: unknown): never {
  if (err instanceof ShiprocketError) {
    if (err.status === 503) throw new AppError(400, err.message)
    throw new AppError(err.status >= 500 ? 502 : 422, `Shiprocket: ${err.message}`)
  }
  throw err
}

const PICKUP_NOT_FOUND = () =>
  `Pickup location "${env.SHIPROCKET_PICKUP_LOCATION}" was not found in your Shiprocket account, or it has no valid pincode. `
  + 'Set SHIPROCKET_PICKUP_LOCATION to the nickname shown under Shiprocket > Settings > Pickup Addresses.'

const PICKUP_UNVERIFIED = (nickname: string) =>
  `Pickup address "${nickname}" is not verified in Shiprocket, so couriers will not collect from it. `
  + 'Verify its phone number under Shiprocket > Settings > Pickup Addresses, or set SHIPROCKET_PICKUP_LOCATION to a verified address.'

/** True when Shiprocket itself shows the order as cancelled (for example, cancelled from its dashboard). */
async function isCancelledInShiprocket(shiprocketOrderId: number | string): Promise<boolean> {
  return getShiprocketOrderStatus(shiprocketOrderId)
    .then(status => status.startsWith('CANCEL'))
    .catch(() => false)
}

/** Cancels the order in Shiprocket. One that is already cancelled there counts as done. */
async function cancelInShiprocket(shiprocketOrderId: number | string): Promise<void> {
  try {
    await cancelShiprocketOrder(shiprocketOrderId)
  } catch (err) {
    if (!(await isCancelledInShiprocket(shiprocketOrderId))) throw err
  }
}

async function resolvePickupPincode(): Promise<{ pincode: string; nickname: string }> {
  const origin = await getPickupOrigin()
  if (!origin) throw new AppError(400, PICKUP_NOT_FOUND())
  return origin
}

/**
 * Connection check for the Shipping settings page: is Shiprocket usable right now, where do
 * parcels ship from, and how much is in the wallet.
 */
export const getShiprocketStatus = async (_req: Request, res: Response) => {
  const { mode } = await getShippingConfig()
  if (!isShiprocketConfigured()) {
    res.json({ mode, configured: false, connected: false, pickupLocation: null, pickupPincode: null, pickupVerified: null, walletBalance: null, warning: null, error: null })
    return
  }

  try {
    const origin = await getPickupOrigin()
    res.json({
      mode,
      configured: true,
      connected: Boolean(origin),
      pickupLocation: origin?.nickname || null,
      pickupPincode: origin?.pincode || null,
      pickupVerified: origin ? origin.verified : null,
      walletBalance: await getWalletBalance(),
      warning: origin && !origin.verified ? PICKUP_UNVERIFIED(origin.nickname) : null,
      error: origin ? null : PICKUP_NOT_FOUND(),
    })
  } catch (err: any) {
    res.json({
      mode,
      configured: true,
      connected: false,
      pickupLocation: null,
      pickupPincode: null,
      pickupVerified: null,
      walletBalance: null,
      warning: null,
      error: err?.message || 'Could not reach Shiprocket.',
    })
  }
}

async function loadOrder(id: string) {
  const order = await Order.findByPk(id, {
    include: [{ model: OrderItem, as: 'items' }, { model: Customer }],
  })
  if (!order) throw new AppError(404, 'Order not found.')
  return order
}

function metaOf(plain: any): Record<string, any> {
  return plain.metadata && typeof plain.metadata === 'object' ? { ...plain.metadata } : {}
}

function normaliseStatus(plain: any): string {
  const status = String(plain.status || '').toLowerCase().replace(/-/g, '_')
  return status === 'shipped' ? 'dispatched' : status
}

function isCod(plain: any): boolean {
  const method = String(plain.paymentMethod || plain.metadata?.paymentMethod || '').toLowerCase()
  return method === 'cod' && String(plain.paymentStatus || '').toLowerCase() !== 'paid'
}

type ProductWiseParcel = { parcel: Parcel; lines: ParcelLine[] }

/** The parcel worked out product by product, from the weight and packed size saved on each product. */
async function productWiseParcel(plain: any): Promise<ProductWiseParcel> {
  const items: any[] = plain.items || []
  const productIds = [...new Set(items.map(item => Number(item.productId)).filter(id => id > 0))]

  const byId = new Map<number, any>()
  if (productIds.length > 0) {
    // paranoid: false — a product deleted after the order was placed still has its parcel details.
    const rows: any[] = await Product.findAll({
      where: { id: productIds },
      attributes: ['id', 'weightKg', 'lengthCm', 'breadthCm', 'heightCm'],
      paranoid: false,
    })
    for (const row of rows) byId.set(Number(row.get('id')), row.get({ plain: true }))
  }

  return buildParcel(items.map(item => {
    const productId = Number(item.productId) > 0 ? Number(item.productId) : null
    return {
      productId,
      name: [item.name, item.variantLabel].filter(Boolean).join(' - '),
      quantity: Number(item.quantity) || 1,
      product: productId ? byId.get(productId) || null : null,
    }
  }))
}

function withBilling(parcel: Parcel) {
  return { ...parcel, volumetricKg: volumetricWeightKg(parcel), chargeableKg: chargeableWeightKg(parcel) }
}

/** Everything Shiprocket needs about the recipient, validated up front so errors are readable. */
function recipientOf(plain: any) {
  const address = (plain.shippingAddress && typeof plain.shippingAddress === 'object') ? plain.shippingAddress : {}
  const problems: string[] = []

  const pincode = String(address.pincode || '').replace(/\D/g, '')
  if (!/^\d{6}$/.test(pincode)) problems.push('a 6-digit pincode')

  const phone = String(address.phone || plain.customerMobile || plain.Customer?.mobile || '').replace(/\D/g, '').slice(-10)
  if (!/^[6-9]\d{9}$/.test(phone)) problems.push('a 10-digit mobile number')

  const street = String(address.address || '').trim()
  if (street.length < 3) problems.push('a street address')

  const city = String(address.city || '').trim()
  if (!city) problems.push('a city')

  const state = String(address.state || '').trim()
  if (!state) problems.push('a state')

  const name = [address.firstName, address.lastName].filter(Boolean).join(' ').trim()
    || String(plain.customerName || plain.Customer?.name || '').trim()
  if (!name) problems.push('a customer name')

  if (problems.length > 0) {
    throw new AppError(422, `The shipping address is missing ${problems.join(', ')}. Fix the order's address before booking.`)
  }

  // Shiprocket requires an email; fall back to the store's own so the booking is not blocked.
  const email = String(plain.customerEmail || address.email || plain.Customer?.email || env.EMAIL_USER || env.ADMIN_EMAIL).trim()

  return { name, phone, street, city, state, pincode, email }
}

async function shipmentView(plain: any) {
  const meta = metaOf(plain)
  const status = normaliseStatus(plain)
  const hasShipment = Boolean(meta.shiprocketShipmentId)
  const hasAwb = Boolean(meta.shiprocketAwbCode)
  const productWise = await productWiseParcel(plain)
  const { mode } = await getShippingConfig()

  return {
    configured: isShiprocketConfigured(),
    // The store-wide choice made on the Shipping page; the order page opens on this tab.
    storeMode: mode,
    // What the customer chose and paid at checkout, to compare with the courier's price.
    customerShipping: {
      amount: Number(plain.shippingTotal) || 0,
      option: String(meta.customerSelectedCourier ?? meta.courierName ?? '') || null,
    },
    orderStatus: status,
    canBook: BOOKABLE_STATUSES.has(status) && !hasAwb,
    canCancel: hasShipment && !CANCEL_BLOCKED_STATUSES.has(status),
    cod: isCod(plain),
    // What the form starts with: the parcel already sent to Shiprocket, else the product-wise one.
    parcel: meta.shiprocketParcel || productWise.parcel,
    // Always the product-wise figures, so the panel can show the breakdown and offer a reset.
    productParcel: withBilling(productWise.parcel),
    parcelLines: productWise.lines,
    defaultPiece: DEFAULT_PIECE,
    shipment: hasShipment ? {
      shipmentId: meta.shiprocketShipmentId,
      shiprocketOrderId: meta.shiprocketOrderId || null,
      awb: meta.shiprocketAwbCode || null,
      courierName: meta.shiprocketCourierName || null,
      status: meta.shiprocketStatus || null,
      labelUrl: meta.shiprocketLabelUrl || null,
      pickupScheduledDate: meta.shiprocketPickupDate || null,
      pickupError: meta.shiprocketPickupError || null,
      trackingUrl: meta.shiprocketAwbCode ? publicTrackingUrl(String(meta.shiprocketAwbCode)) : null,
      bookedAt: meta.shiprocketBookedAt || null,
    } : null,
    // Set when the order was cancelled here but the shipment could not be cancelled in Shiprocket.
    cancelError: meta.shiprocketCancelError || null,
  }
}

export const getShiprocketSummary = async (req: Request, res: Response) => {
  const { id } = idParam.parse(req.params)
  const order = await loadOrder(id)
  res.json(await shipmentView(order.get({ plain: true })))
}

export const getShiprocketRates = async (req: Request, res: Response) => {
  const { id } = idParam.parse(req.params)
  const parcel = parcelSchema.parse(req.body)
  const order = await loadOrder(id)
  const plain = order.get({ plain: true }) as any
  const recipient = recipientOf(plain)

  try {
    const pickup = await resolvePickupPincode()
    const couriers = await checkServiceability({
      pickupPincode: pickup.pincode,
      deliveryPincode: recipient.pincode,
      weightKg: parcel.weightKg,
      lengthCm: parcel.lengthCm,
      breadthCm: parcel.breadthCm,
      heightCm: parcel.heightCm,
      cod: isCod(plain),
      declaredValue: Number(plain.grandTotal) || undefined,
    })
    res.json({
      couriers,
      pickupPincode: pickup.pincode,
      pickupLocation: pickup.nickname,
      deliveryPincode: recipient.pincode,
      cod: isCod(plain),
      volumetricKg: volumetricWeightKg(parcel),
      chargeableKg: chargeableWeightKg(parcel),
    })
  } catch (err) {
    toAppError(err)
  }
}

export const bookShiprocketShipment = async (req: Request, res: Response) => {
  const { id } = idParam.parse(req.params)
  const body = shipSchema.parse(req.body)
  const orderId = Number(id)

  if (bookingInProgress.has(orderId)) {
    throw new AppError(409, 'This order is already being booked with Shiprocket. Please wait a moment.')
  }
  bookingInProgress.add(orderId)

  try {
    const order = await loadOrder(id)
    const plain = order.get({ plain: true }) as any
    const status = normaliseStatus(plain)
    const meta = metaOf(plain)

    if (!BOOKABLE_STATUSES.has(status)) {
      throw new AppError(422, `Only Confirmed or Packing orders can be booked with Shiprocket (this order is ${status.replace(/_/g, ' ')}).`)
    }
    if (meta.shiprocketAwbCode) {
      throw new AppError(409, `This order already has a Shiprocket shipment (AWB ${meta.shiprocketAwbCode}). Cancel it first to re-book.`)
    }

    const recipient = recipientOf(plain)
    const parcel = {
      weightKg: body.weightKg,
      lengthCm: body.lengthCm,
      breadthCm: body.breadthCm,
      heightCm: body.heightCm,
    }
    const warnings: string[] = []

    // Step 1 — create the order in Shiprocket. Saved straight away so a retry after a later
    // failure reuses this shipment instead of creating a duplicate.
    if (!meta.shiprocketShipmentId) {
      const attempt = Number(meta.shiprocketAttempt || 0)
      const reference = attempt > 0 ? `${plain.orderNumber}-R${attempt}` : String(plain.orderNumber)
      try {
        const created = await createShipment({
          reference,
          orderDate: new Date(plain.createdAt || Date.now()),
          customerName: recipient.name,
          email: recipient.email,
          phone: recipient.phone,
          address: recipient.street,
          city: recipient.city,
          state: recipient.state,
          pincode: recipient.pincode,
          items: (plain.items || []).map((item: any) => ({
            name: [item.name, item.variantLabel].filter(Boolean).join(' - '),
            sku: String(item.sku || ''),
            quantity: Math.max(1, Number(item.quantity) || 1),
            price: Number(item.unitPrice) || 0,
          })),
          cod: isCod(plain),
          orderTotal: Number(plain.grandTotal) || 0,
          ...parcel,
        })
        meta.shiprocketOrderId = created.shiprocketOrderId
        meta.shiprocketShipmentId = created.shipmentId
        meta.shiprocketReference = reference
        meta.shiprocketParcel = parcel
        delete meta.shiprocketCancelError
        await order.update({ metadata: { ...meta } })
      } catch (err) {
        toAppError(err)
      }
    }

    // Step 2 — get the AWB from the courier the admin chose.
    let awb: { awbCode: string; courierId: number; courierName: string }
    try {
      awb = await assignAwb(meta.shiprocketShipmentId, body.courierId)
    } catch (err) {
      if (err instanceof ShiprocketError) {
        // The shipment kept from an earlier attempt was cancelled in the Shiprocket dashboard since.
        if (meta.shiprocketOrderId && await isCancelledInShiprocket(meta.shiprocketOrderId)) {
          throw new AppError(409, 'This shipment was cancelled in Shiprocket. Click "Cancel shipment" here to clear it, then book again.')
        }
        throw new AppError(
          err.status >= 500 ? 502 : 422,
          `Shiprocket created the shipment but the courier did not issue an AWB: ${err.message} Pick another courier and try again.`,
        )
      }
      throw err
    }

    const trackingUrl = publicTrackingUrl(awb.awbCode)
    // Keep what the customer picked at checkout so cancelling the shipment can put it back.
    if (meta.customerSelectedCourier === undefined) {
      meta.customerSelectedCourier = meta.courierName || plain.deliveryAgentName || null
    }
    meta.shiprocketAwbCode = awb.awbCode
    meta.shiprocketCourierId = awb.courierId
    meta.shiprocketCourierName = awb.courierName
    meta.shiprocketStatus = 'AWB ASSIGNED'
    meta.shiprocketBookedAt = new Date().toISOString()
    meta.courierName = awb.courierName || meta.courierName
    meta.trackingUrl = trackingUrl
    meta.manualShipping = false

    await order.update({
      trackingNumber: awb.awbCode,
      trackingUrl,
      shippingProvider: 'shiprocket',
      deliveryAgentName: awb.courierName || plain.deliveryAgentName,
      metadata: { ...meta },
    })

    // Steps 3 & 4 — pickup and label. The shipment is already valid without them, so a failure
    // here is reported as a warning rather than failing the booking.
    try {
      const pickup = await generatePickup(meta.shiprocketShipmentId)
      meta.shiprocketPickupDate = pickup.scheduledDate || null
      meta.shiprocketPickupToken = pickup.token || null
      meta.shiprocketStatus = 'PICKUP SCHEDULED'
      delete meta.shiprocketPickupError
    } catch (err: any) {
      meta.shiprocketPickupError = err?.message || 'Pickup could not be scheduled.'
      warnings.push(`Pickup was not scheduled: ${meta.shiprocketPickupError} Schedule it from the Shiprocket dashboard.`)
    }

    try {
      meta.shiprocketLabelUrl = await generateLabel(meta.shiprocketShipmentId)
    } catch (err: any) {
      warnings.push(`The label is not ready yet: ${err?.message || 'unknown error'} Use "Download label" to try again.`)
    }

    await order.update({ metadata: { ...meta } })

    await writeAuditLog({
      adminId: adminId(req),
      action: 'SHIPROCKET_BOOK',
      entity: 'order',
      entityId: id,
      details: {
        shipmentId: meta.shiprocketShipmentId,
        awb: awb.awbCode,
        courier: awb.courierName,
        parcel,
        warnings,
      },
    })

    const fresh = await loadOrder(id)
    res.json({ ...(await shipmentView(fresh.get({ plain: true }))), warnings })
  } finally {
    bookingInProgress.delete(orderId)
  }
}

export const getShiprocketLabel = async (req: Request, res: Response) => {
  const { id } = idParam.parse(req.params)
  const order = await loadOrder(id)
  const meta = metaOf(order.get({ plain: true }))

  if (!meta.shiprocketShipmentId || !meta.shiprocketAwbCode) {
    throw new AppError(422, 'This order has no Shiprocket shipment with an AWB yet.')
  }

  try {
    const labelUrl = await generateLabel(meta.shiprocketShipmentId)
    await order.update({ metadata: { ...meta, shiprocketLabelUrl: labelUrl } })
    res.json({ labelUrl })
  } catch (err) {
    toAppError(err)
  }
}

export const getShiprocketTracking = async (req: Request, res: Response) => {
  const { id } = idParam.parse(req.params)
  const order = await loadOrder(id)
  const meta = metaOf(order.get({ plain: true }))

  if (!meta.shiprocketAwbCode) {
    throw new AppError(422, 'This order has no Shiprocket AWB to track.')
  }

  try {
    const tracking = await trackByAwb(String(meta.shiprocketAwbCode))
    res.json({ awb: meta.shiprocketAwbCode, ...tracking })
  } catch (err) {
    toAppError(err)
  }
}

/** Strip the live-shipment fields after a cancellation, keeping a note of what was cancelled. */
function clearShipment(meta: Record<string, any>): Record<string, any> {
  const next = { ...meta }
  // The tracking link is Shiprocket's only once an AWB was issued; before that it is whatever was typed by hand.
  if (next.shiprocketAwbCode) {
    next.shiprocketLastCancelledAwb = next.shiprocketAwbCode
    delete next.trackingUrl
  }
  next.shiprocketAttempt = Number(next.shiprocketAttempt || 0) + 1

  for (const key of [
    'shiprocketOrderId', 'shiprocketShipmentId', 'shiprocketReference', 'shiprocketAwbCode',
    'shiprocketCourierId', 'shiprocketCourierName', 'shiprocketStatus', 'shiprocketBookedAt',
    'shiprocketPickupDate', 'shiprocketPickupToken', 'shiprocketPickupError', 'shiprocketLabelUrl',
    'shiprocketCancelError',
  ]) {
    delete next[key]
  }

  if (next.customerSelectedCourier !== undefined) {
    if (next.customerSelectedCourier) next.courierName = next.customerSelectedCourier
    else delete next.courierName
    delete next.customerSelectedCourier
  }
  return next
}

export const cancelShiprocketShipment = async (req: Request, res: Response) => {
  const { id } = idParam.parse(req.params)
  const order = await loadOrder(id)
  const plain = order.get({ plain: true }) as any
  const meta = metaOf(plain)
  const status = normaliseStatus(plain)

  if (!meta.shiprocketShipmentId || !meta.shiprocketOrderId) {
    throw new AppError(422, 'This order has no Shiprocket shipment to cancel.')
  }
  if (CANCEL_BLOCKED_STATUSES.has(status)) {
    throw new AppError(422, `The shipment cannot be cancelled once the order is ${status.replace(/_/g, ' ')}.`)
  }

  try {
    await cancelInShiprocket(meta.shiprocketOrderId)
  } catch (err) {
    toAppError(err)
  }

  // Tracking details are wiped only when they came from Shiprocket (an AWB was issued). A shipment that
  // never got an AWB leaves any courier and tracking number entered by hand untouched.
  const shiprocketTracking = meta.shiprocketAwbCode
    ? { trackingNumber: null, trackingUrl: null, shippingProvider: null, deliveryAgentName: meta.customerSelectedCourier ?? null }
    : {}
  await order.update({ ...shiprocketTracking, metadata: clearShipment(meta) })

  await writeAuditLog({
    adminId: adminId(req),
    action: 'SHIPROCKET_CANCEL',
    entity: 'order',
    entityId: id,
    details: { shipmentId: meta.shiprocketShipmentId, awb: meta.shiprocketAwbCode || null },
  })

  const fresh = await loadOrder(id)
  res.json(await shipmentView(fresh.get({ plain: true })))
}

/**
 * Called after an admin cancels an order: cancel its Shiprocket shipment too, so a courier is not
 * sent to collect a parcel that will never ship. Runs in the background — the order cancellation
 * has already succeeded — and leaves a note on the order if Shiprocket refuses.
 */
export async function cancelShipmentForCancelledOrder(orderId: number): Promise<void> {
  const order = await Order.findByPk(orderId)
  if (!order) return
  const meta = metaOf(order.get({ plain: true }))
  if (!meta.shiprocketOrderId || !isShiprocketConfigured()) return

  try {
    await cancelInShiprocket(meta.shiprocketOrderId)
    const latest = await Order.findByPk(orderId)
    if (!latest) return
    const latestMeta = metaOf(latest.get({ plain: true }))
    await latest.update({
      ...(latestMeta.shiprocketAwbCode ? { trackingNumber: null, trackingUrl: null, shippingProvider: null } : {}),
      metadata: clearShipment(latestMeta),
    })
  } catch (err: any) {
    console.error(`[Shiprocket] Could not cancel shipment for cancelled order ${orderId}:`, err?.message)
    const latest = await Order.findByPk(orderId)
    if (!latest) return
    await latest.update({
      metadata: {
        ...metaOf(latest.get({ plain: true })),
        shiprocketCancelError: err?.message || 'Shiprocket did not confirm the cancellation.',
      },
    })
  }
}
