import { Order, OrderItem, Customer } from '../models/index.js'
import { getCompanyInfo } from './settings.service.js'
import { createInvoiceForOrder } from './invoice.service.js'
import { sendOrderConfirmationEmail, sendAdminOrderNotification } from './email.service.js'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const RETRY_DELAY_MS = 4000

function pickEmail(...candidates: unknown[]): string {
  for (const c of candidates) {
    if (typeof c !== 'string') continue
    const v = c.trim().toLowerCase()
    if (EMAIL_RE.test(v)) return v
  }
  return ''
}

/** Finds the customer's email from every place the checkout may have stored it. */
export function resolveCustomerEmail(order: Record<string, any>, hint?: string | null): string {
  const addr = (order.shippingAddress || {}) as Record<string, unknown>
  const meta = (order.metadata || {}) as Record<string, unknown>
  return pickEmail(
    hint,
    order.customerEmail,
    (order.Customer as Record<string, unknown> | undefined)?.email,
    addr.email,
    meta.customerEmail,
  )
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

async function recordNotification(orderId: number, key: string, value: Record<string, unknown>) {
  try {
    const fresh = await Order.findByPk(orderId, { attributes: ['id', 'metadata'] })
    if (!fresh) return
    const meta = ((fresh.getDataValue('metadata') as Record<string, unknown>) || {})
    const notifications = ((meta.notifications as Record<string, unknown>) || {})
    await fresh.update({ metadata: { ...meta, notifications: { ...notifications, [key]: value } } })
  } catch (err) {
    console.error(`[Order ${orderId}] Could not record notification state (${key}):`, (err as Error).message)
  }
}

export interface DispatchOptions {
  /** Email known at request time (e.g. from the logged-in session) — wins over what's stored. */
  customerEmailHint?: string | null
  /** Where this was triggered from, for the log line. */
  source: string
  /** Send the customer mail even if one was already recorded for this order. */
  force?: boolean
}

/**
 * Everything that should happen once an order is placed/paid: customer confirmation mail,
 * owner notification mail, and invoice creation. Each step runs independently, so an
 * invoice error can no longer swallow the customer's mail. The customer mail is retried once.
 */
export async function dispatchOrderPlacedNotifications(orderId: number, opts: DispatchOptions): Promise<void> {
  const row = await Order.findByPk(orderId, {
    include: [{ model: OrderItem, as: 'items' }, { model: Customer }],
  })
  if (!row) {
    console.error(`[Notify] Order ${orderId} not found (${opts.source})`)
    return
  }
  const order = row.get({ plain: true }) as Record<string, any>
  const orderNumber = String(order.orderNumber || orderId)
  const company = await getCompanyInfo().catch(() => undefined)

  const customerEmail = resolveCustomerEmail(order, opts.customerEmailHint)
  const already = (order.metadata?.notifications?.customerConfirmation as Record<string, unknown> | undefined)?.sentAt

  const customerTask = (async () => {
    if (!customerEmail) {
      console.error(`[Order ${orderNumber}] No customer email found — confirmation mail NOT sent (${opts.source})`)
      await recordNotification(orderId, 'customerConfirmation', { failedAt: new Date().toISOString(), error: 'no customer email on order' })
      return
    }
    if (already && !opts.force) {
      console.log(`[Order ${orderNumber}] Customer confirmation already sent at ${already}; skipping (${opts.source})`)
      return
    }
    let lastErr: unknown = null
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        await sendOrderConfirmationEmail(customerEmail, order, company)
        await recordNotification(orderId, 'customerConfirmation', { sentAt: new Date().toISOString(), to: customerEmail, attempt, source: opts.source })
        return
      } catch (err) {
        lastErr = err
        console.error(`[Order ${orderNumber}] Customer confirmation attempt ${attempt} to ${customerEmail} failed:`, (err as Error).message)
        if (attempt === 1) await sleep(RETRY_DELAY_MS)
      }
    }
    await recordNotification(orderId, 'customerConfirmation', {
      failedAt: new Date().toISOString(),
      to: customerEmail,
      error: String((lastErr as Error)?.message || lastErr),
      source: opts.source,
    })
  })()

  const adminTask = sendAdminOrderNotification(undefined, order, company)
    .then(() => recordNotification(orderId, 'adminNotification', { sentAt: new Date().toISOString(), source: opts.source }))
    .catch(err => {
      console.error(`[Order ${orderNumber}] Admin notification failed:`, (err as Error).message)
      return recordNotification(orderId, 'adminNotification', { failedAt: new Date().toISOString(), error: (err as Error).message })
    })

  const invoiceTask = createInvoiceForOrder(orderId, { sendEmail: false })
    .catch(err => console.error(`[Order ${orderNumber}] Invoice creation failed:`, (err as Error).message))

  await Promise.allSettled([customerTask, adminTask, invoiceTask])
}
