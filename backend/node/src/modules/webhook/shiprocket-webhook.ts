import type { Request, Response } from 'express'
import { timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { env } from '../../config/env.js'
import { Order, OrderItem, Customer, Product, ProductVariant, OrderStatusHistory } from '../../models/index.js'
import { mapShiprocketStatus } from '../../services/shiprocket.service.js'
import { syncInvoiceStatus } from '../../services/invoice.service.js'
import { writeAuditLog } from '../../services/audit.service.js'
import {
  sendShippingEmail,
  sendDeliveryEmail,
  sendOutForDeliveryEmail,
  sendRtoEmail,
  sendReturnedEmail,
} from '../../services/email.service.js'
import { releaseCouponForOrder } from '../admin/controllers/order.controller.js'

const idLike = z.union([z.string(), z.number()]).nullish()

// Shiprocket's tracking webhook sends `awb` + `current_status`; older integrations and manual
// tests use `awb_code` + `status`. Accept both and ignore everything else in the payload.
const payloadSchema = z.object({
  awb: idLike,
  awb_code: idLike,
  order_id: idLike,
  sr_order_id: idLike,
  shipment_id: idLike,
  current_status: z.string().nullish(),
  shipment_status: z.string().nullish(),
  status: z.string().nullish(),
  courier_name: z.string().nullish(),
  etd: z.string().nullish(),
}).passthrough()

/**
 * Which of our statuses a courier update may move an order *from*. Updates only ever move an
 * order forward: couriers resend and reorder events, and a late "in transit" must not drag a
 * delivered order back to dispatched (and re-send the shipping email).
 */
const ALLOWED_FROM: Record<string, string[]> = {
  dispatched: ['confirmed', 'packing'],
  out_for_delivery: ['confirmed', 'packing', 'dispatched'],
  delivered: ['confirmed', 'packing', 'dispatched', 'out_for_delivery'],
  rto: ['confirmed', 'packing', 'dispatched', 'out_for_delivery'],
  returned: ['confirmed', 'packing', 'dispatched', 'out_for_delivery', 'rto'],
}

let warnedMissingToken = false

function isAuthorised(req: Request): boolean {
  const expected = env.SHIPROCKET_WEBHOOK_TOKEN
  if (!expected) {
    if (!warnedMissingToken) {
      warnedMissingToken = true
      console.warn('[Webhook] Shiprocket update ignored: SHIPROCKET_WEBHOOK_TOKEN is not set, so the sender cannot be verified.')
    }
    return false
  }
  const received = Buffer.from(String(req.headers['x-api-key'] || ''))
  const wanted = Buffer.from(expected)
  return received.length === wanted.length && timingSafeEqual(received, wanted)
}

async function findOrder(awb: string, reference: string) {
  if (awb) {
    const byAwb = await Order.findOne({ where: { trackingNumber: awb } })
    if (byAwb) return byAwb
  }
  if (reference) {
    const exact = await Order.findOne({ where: { orderNumber: reference } })
    if (exact) return exact
    // Re-booked shipments are sent to Shiprocket as "<orderNumber>-R<n>".
    const base = reference.replace(/-R\d+$/, '')
    if (base !== reference) return Order.findOne({ where: { orderNumber: base } })
  }
  return null
}

function customerEmailOf(plainOrder: Record<string, any>): string {
  return String(
    plainOrder.Customer?.email
    || plainOrder.customerEmail
    || plainOrder.shippingAddress?.email
    || plainOrder.metadata?.customerEmail
    || plainOrder.metadata?.email
    || '',
  ).trim()
}

export async function handleShiprocketWebhook(req: Request, res: Response) {
  if (!isAuthorised(req)) {
    return res.status(401).json({ ok: false, reason: 'Invalid or missing x-api-key' })
  }

  try {
    const rawBody = req.body?.data
      ? (typeof req.body.data === 'string' ? JSON.parse(req.body.data) : req.body.data)
      : req.body

    const parsed = payloadSchema.parse(rawBody || {})
    const awb = String(parsed.awb ?? parsed.awb_code ?? '').trim()
    const reference = String(parsed.order_id ?? '').trim()
    const srStatus = String(parsed.current_status || parsed.shipment_status || parsed.status || '').trim()

    if (!srStatus || (!awb && !reference)) {
      // Shiprocket's "test webhook" ping lands here.
      return res.status(200).json({ ok: true, skipped: 'No shipment in payload' })
    }

    const order = await findOrder(awb, reference)
    if (!order) {
      return res.status(200).json({ ok: false, reason: `No order for AWB ${awb || '-'} / ${reference || '-'}` })
    }

    const orderId = order.getDataValue('id') as number
    const orderNumber = order.getDataValue('orderNumber') as string
    const plain = order.get({ plain: true }) as any
    const meta: Record<string, any> = plain.metadata && typeof plain.metadata === 'object' ? { ...plain.metadata } : {}

    // Events for a shipment this order no longer uses (cancelled and re-booked) must not touch it.
    const currentAwb = String(meta.shiprocketAwbCode || '')
    if (awb && ((currentAwb && currentAwb !== awb) || meta.shiprocketLastCancelledAwb === awb)) {
      return res.status(200).json({ ok: true, skipped: `AWB ${awb} is not the active shipment for ${orderNumber}` })
    }

    const rawCurrent = String(plain.status || '').toLowerCase().replace(/-/g, '_')
    const currentStatus = rawCurrent === 'shipped' ? 'dispatched' : rawCurrent
    const mapped = mapShiprocketStatus(srStatus)
    const moves = Boolean(mapped && mapped !== currentStatus && ALLOWED_FROM[mapped]?.includes(currentStatus))

    // Always keep the latest courier details, even when the order itself does not move.
    meta.shiprocketStatus = srStatus
    meta.shiprocketLastEventAt = new Date().toISOString()
    if (parsed.shipment_id != null && !meta.shiprocketShipmentId) meta.shiprocketShipmentId = parsed.shipment_id
    if (parsed.sr_order_id != null && !meta.shiprocketOrderId) meta.shiprocketOrderId = parsed.sr_order_id
    if (parsed.courier_name) meta.shiprocketCourierName = parsed.courier_name
    if (parsed.etd) meta.shiprocketEtd = parsed.etd
    if (awb && !meta.shiprocketAwbCode) meta.shiprocketAwbCode = awb

    const updates: Record<string, unknown> = { metadata: meta }
    if (awb && !plain.trackingNumber) updates.trackingNumber = awb

    if (!moves || !mapped) {
      await order.update(updates)
      return res.status(200).json({ ok: true, orderId: orderNumber, status: currentStatus, shiprocketStatus: srStatus })
    }

    updates.status = mapped
    if (mapped === 'dispatched' && !plain.dispatchedAt) updates.dispatchedAt = new Date()
    if (mapped === 'delivered') updates.deliveredAt = new Date()

    // 'returned' means the parcel is physically back with us: put the stock back and release the
    // coupon, exactly as the admin "Returned" action does. ALLOWED_FROM guarantees this runs once.
    if (mapped === 'returned') {
      const orderItems = await OrderItem.findAll({ where: { orderId } })
      for (const item of orderItems) {
        const itemPlain = item.get({ plain: true }) as any
        if (itemPlain.variantId) {
          await ProductVariant.increment('stockQty', { by: itemPlain.quantity, where: { id: itemPlain.variantId } })
        } else if (itemPlain.productId) {
          await Product.increment('stockQty', { by: itemPlain.quantity, where: { id: itemPlain.productId } })
        }
      }
      await releaseCouponForOrder(orderId)
    }

    await order.update(updates)

    await OrderStatusHistory.create({
      orderId,
      fromStatus: currentStatus,
      toStatus: mapped,
      changedByType: 'webhook',
      notes: `Shiprocket: ${srStatus}${awb ? ` (AWB ${awb})` : ''}`,
    })
    syncInvoiceStatus(orderId).catch(() => {})
    writeAuditLog({
      action: 'WEBHOOK',
      entity: 'order',
      entityId: orderId,
      details: { from: currentStatus, to: mapped, shiprocketStatus: srStatus, awb: awb || null },
    }).catch(() => {})

    const freshOrder = await Order.findByPk(orderId, {
      include: [{ model: OrderItem, as: 'items' }, { model: Customer }],
    })
    const plainOrder = freshOrder?.get({ plain: true }) as Record<string, any> | undefined
    const custEmail = plainOrder ? customerEmailOf(plainOrder) : ''
    if (plainOrder && custEmail) {
      const senders: Record<string, (to: string, order: Record<string, unknown>) => Promise<unknown>> = {
        dispatched: sendShippingEmail,
        out_for_delivery: sendOutForDeliveryEmail,
        delivered: sendDeliveryEmail,
        rto: sendRtoEmail,
        returned: sendReturnedEmail,
      }
      senders[mapped]?.(custEmail, plainOrder).catch((err: any) => {
        console.error(`[Webhook] ${mapped} email failed for ${orderNumber}:`, err?.message)
      })
    }

    res.status(200).json({ ok: true, orderId: orderNumber, newStatus: mapped })
  } catch (err: any) {
    // Always 200 for a payload we could authenticate: Shiprocket disables webhooks that keep failing.
    if (err instanceof z.ZodError) {
      return res.status(200).json({ ok: false, reason: 'Validation failed', issues: err.issues })
    }
    console.error('[Webhook] Shiprocket error:', err)
    res.status(200).json({ ok: false, reason: err?.message || 'Unexpected error' })
  }
}
