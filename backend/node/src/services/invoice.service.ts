import { Op, QueryTypes } from 'sequelize'
import { sequelize } from '../database/sequelize.js'
import { Invoice, Order, OrderItem, Customer, Coupon } from '../models/index.js'
import { getCompanyInfo, invalidateCompanyCache } from './settings.service.js'
import { sendInvoiceEmail } from './email.service.js'
import { writeAuditLog } from './audit.service.js'

export interface InvoicePeriodFilter {
  /** Calendar month in YYYY-MM form, e.g. 2026-10 */
  month?: string
  /** Inclusive start date in YYYY-MM-DD form */
  from?: string
  /** Inclusive end date in YYYY-MM-DD form */
  to?: string
}

/** Resolves month/from/to into an inclusive [start, end] date-only range (YYYY-MM-DD). */
export function resolveInvoicePeriod(filter: InvoicePeriodFilter): { start: string; end: string } | null {
  if (filter.month && /^\d{4}-\d{2}$/.test(filter.month)) {
    const [y, m] = filter.month.split('-').map(Number)
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
    return { start: `${filter.month}-01`, end: `${filter.month}-${String(lastDay).padStart(2, '0')}` }
  }
  if (filter.from || filter.to) {
    return {
      start: filter.from || '1970-01-01',
      end: filter.to || '9999-12-31',
    }
  }
  return null
}

function applyInvoicePeriod(where: any, period: { start: string; end: string } | null) {
  if (!period) return
  where.invoiceDate = { [Op.between]: [period.start, period.end] }
}

/** The number after the highest one already used, e.g. "INV-2026-" + [..., "INV-2026-01525"] gives "INV-2026-01526". */
export function nextInvoiceNumber(pattern: string, usedNumbers: string[]): string {
  let maxSeq = 0
  for (const used of usedNumbers) {
    const parts = String(used || '').split('-')
    const num = parseInt(parts[parts.length - 1] || '0', 10)
    if (!isNaN(num) && num > maxSeq) maxSeq = num
  }
  return `${pattern}${String(maxSeq + 1).padStart(5, '0')}`
}

export async function generateInvoiceNumber(): Promise<string> {
  const company = await getCompanyInfo()
  const prefix = company.invoicePrefix || 'INV'
  const year = new Date().getFullYear()
  const pattern = `${prefix}-${year}-`
  const matching = await Invoice.findAll({
    where: { invoiceNumber: { [Op.like]: `${pattern}%` } },
    attributes: ['invoiceNumber'],
  })
  return nextInvoiceNumber(pattern, matching.map(inv => inv.getDataValue('invoiceNumber') as string))
}

// ── One invoice number at a time ──
// A number is "the highest one so far, plus one". Two orders paid in the same second both read the
// same highest number and were both given the next one (INV-2026-01525 went out twice). So reading
// the number and saving the invoice now happen under a lock: one invoice at a time in this process
// (the queue), and one at a time across processes sharing the database (the MySQL named lock).

const NUMBER_LOCK_WAIT_SECONDS = 15
let numberQueue: Promise<unknown> = Promise.resolve()

/** Runs the given jobs strictly one after another, in the order they were asked for. */
export function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const run = numberQueue.then(work, work)
  numberQueue = run.catch(() => {})
  return run
}

function withInvoiceNumberLock<T>(work: () => Promise<T>): Promise<T> {
  // Lock names are shared by everything on the MySQL server, hence the database name in it.
  const name = `${sequelize.getDatabaseName()}.invoice_number`
  // The transaction is only there to keep one connection for taking and releasing the lock (a named
  // lock belongs to its connection). The work itself saves on its own connections, so the new
  // invoice is committed, and visible to the next in line, before the lock is let go.
  return oneAtATime(() => sequelize.transaction(async transaction => {
    const rows = await sequelize.query('SELECT GET_LOCK(:name, :seconds) AS got', {
      replacements: { name, seconds: NUMBER_LOCK_WAIT_SECONDS },
      type: QueryTypes.SELECT,
      transaction,
    }) as Array<{ got: number | string | null }>
    if (Number(rows[0]?.got) !== 1) throw new Error('Another invoice is being numbered right now. Please try again.')
    try {
      return await work()
    } finally {
      await sequelize.query('SELECT RELEASE_LOCK(:name)', { replacements: { name }, transaction }).catch(() => {})
    }
  }))
}

export async function createInvoiceForOrder(orderId: number, options?: { sendEmail?: boolean }) {
  const existing = await Invoice.findOne({ where: { orderId } })
  if (existing) return existing

  const order = await Order.findByPk(orderId, {
    include: [
      { model: OrderItem, as: 'items' },
      { model: Customer },
    ],
  })
  if (!order) throw new Error('Order not found')

  let alreadyThere = false
  const invoice = await withInvoiceNumberLock(async () => {
    // Asked again under the lock: payment confirmation can arrive twice for the same order.
    const made = await Invoice.findOne({ where: { orderId } })
    if (made) {
      alreadyThere = true
      return made
    }
    return Invoice.create({
      orderId,
      invoiceNumber: await generateInvoiceNumber(),
      invoiceDate: new Date(),
      status: order.getDataValue('paymentStatus') === 'paid' ? 'paid' : 'unpaid',
    })
  })
  if (alreadyThere) return invoice

  const plain = order.get({ plain: true }) as Record<string, unknown>

  if (plain.couponCode) {
    const coupon = await Coupon.findOne({ where: { code: plain.couponCode } })
    if (coupon) plain.coupon = coupon.get({ plain: true })
  }

  if (options?.sendEmail !== false) {
    const customerEmail = (plain.Customer as Record<string, unknown> | undefined)?.email as string
      || plain.customerEmail as string
    if (customerEmail) {
      sendInvoiceEmail(customerEmail, invoice.get({ plain: true }) as Record<string, unknown>, plain).catch(() => {
        // email failure should not block invoice creation
      })
    }
  }

  return invoice
}

export async function regenerateInvoiceForOrder(orderId: number) {
  const invoice = await Invoice.findOne({ where: { orderId } })
  if (!invoice) throw new Error('Invoice not found. Generate one first.')

  const order = await Order.findByPk(orderId, {
    include: [
      { model: OrderItem, as: 'items' },
      { model: Customer },
    ],
  })
  if (!order) throw new Error('Order not found')

  await withInvoiceNumberLock(async () => invoice.update({
    invoiceNumber: await generateInvoiceNumber(),
    invoiceDate: new Date(),
    status: order.getDataValue('paymentStatus') === 'paid' ? 'paid' : 'unpaid',
  }))

  return invoice.reload()
}

export async function syncInvoiceStatus(orderId: number) {
  const invoice = await Invoice.findOne({ where: { orderId } })
  if (!invoice) return

  const order = await Order.findByPk(orderId, { attributes: ['paymentStatus', 'status'] })
  if (!order) return

  const newStatus = order.getDataValue('status') === 'cancelled'
    ? 'cancelled'
    : order.getDataValue('paymentStatus') === 'paid'
      ? 'paid'
      : 'unpaid'

  if (invoice.getDataValue('status') !== newStatus) {
    await invoice.update({ status: newStatus })
  }
}

export async function getInvoiceForOrder(orderId: number) {
  return Invoice.findOne({ where: { orderId } })
}

export async function listInvoices(params: {
  page: number
  perPage: number
  search?: string
  status?: string
} & InvoicePeriodFilter) {
  const { page, perPage, search, status } = params
  const where: any = {}
  if (status) where.status = status
  applyInvoicePeriod(where, resolveInvoicePeriod(params))

  if (search) {
    where[Op.or as any] = [
      { invoiceNumber: { [Op.like]: `%${search}%` } },
    ]
  }

  const [rows, total] = await Promise.all([
    Invoice.findAll({
      where,
      include: [
        { model: Order, attributes: ['orderNumber', 'customerEmail', 'grandTotal', 'status', 'paymentStatus', 'couponCode', 'discount'] },
      ],
      order: [['id', 'DESC']],
      offset: (page - 1) * perPage,
      limit: perPage,
    }),
    Invoice.count({ where }),
  ])

  return {
    items: rows.map(r => r.get({ plain: true })),
    total,
    page,
    perPage,
    totalPages: Math.ceil(total / perPage),
  }
}

export async function getInvoicesForSalesDetailsExport(params: {
  search?: string
  status?: string
} & InvoicePeriodFilter) {
  const { search, status } = params
  const period = resolveInvoicePeriod(params)
  const where: any = {}
  if (status) where.status = status
  applyInvoicePeriod(where, period)

  if (search) {
    where[Op.or as any] = [
      { invoiceNumber: { [Op.like]: `%${search}%` } },
    ]
  }

  const invoiceRows = await Invoice.findAll({
    where,
    include: [
      {
        model: Order,
        include: [
          { model: OrderItem, as: 'items' },
          { model: Customer },
        ],
      },
    ],
    // Sales register must read chronologically: oldest invoice first, numbers ascending.
    order: [['invoiceDate', 'ASC'], ['id', 'ASC']],
  })

  if (invoiceRows.length > 0) {
    return invoiceRows.map(r => r.get({ plain: true }))
  }

  // A period filter with no invoices means an empty report, not a fallback to orders.
  if (period) return []

  // Fallback: If no invoices have been generated yet, fetch orders directly
  const orderWhere: any = {}
  if (status === 'paid') orderWhere.paymentStatus = 'paid'
  else if (status === 'cancelled') orderWhere.status = 'cancelled'

  const orders = await Order.findAll({
    where: orderWhere,
    include: [
      { model: OrderItem, as: 'items' },
      { model: Customer },
    ],
    order: [['createdAt', 'ASC'], ['id', 'ASC']],
    limit: 5000,
  })

  return orders.map(order => {
    const plainOrder = order.get({ plain: true }) as any
    return {
      id: plainOrder.id,
      invoiceNumber: plainOrder.orderNumber,
      invoiceDate: plainOrder.createdAt ? new Date(plainOrder.createdAt).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
      status: plainOrder.paymentStatus === 'paid' ? 'paid' : (plainOrder.status === 'cancelled' ? 'cancelled' : 'unpaid'),
      Order: plainOrder,
    }
  })
}

export async function bulkGenerateInvoices(orderIds: number[]) {
  const results: Array<{ orderId: number; invoiceNumber: string | null; error?: string }> = []
  for (const orderId of orderIds) {
    try {
      const invoice = await createInvoiceForOrder(orderId, { sendEmail: false })
      results.push({ orderId, invoiceNumber: invoice.getDataValue('invoiceNumber') as string })
    } catch (err: any) {
      results.push({ orderId, invoiceNumber: null, error: err.message })
    }
  }
  return results
}

export async function getOrderWithInvoice(orderId: number) {
  const order = await Order.findByPk(orderId, {
    include: [
      { model: OrderItem, as: 'items' },
      { model: Customer },
      { model: Invoice },
    ],
  })
  if (!order) return null
  return order.get({ plain: true }) as Record<string, unknown>
}

// ── Repair of numbers that were given out twice ──
// Before numbering was locked, two invoices could end up with the same number. The first invoice
// keeps the number; each later one gets a letter after it (INV-2026-01525 -> INV-2026-01525A), so
// it stays beside the original in the sales register and no other invoice changes. Dates are kept.

const SUFFIX_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')

/** The changes needed so that no two invoices share a number. Oldest invoice (lowest id) keeps it. */
export function renamesForRepeatedNumbers(
  invoices: Array<{ id: number; invoiceNumber: string }>,
): Array<{ id: number; from: string; to: string }> {
  // Compared the way the database compares them: ignoring case and surrounding spaces.
  const key = (value: string) => String(value || '').trim().toUpperCase()
  const used = new Set(invoices.map(inv => key(inv.invoiceNumber)))
  const seen = new Set<string>()
  const renames: Array<{ id: number; from: string; to: string }> = []
  for (const inv of [...invoices].sort((a, b) => a.id - b.id)) {
    const number = key(inv.invoiceNumber)
    if (!number) continue
    if (!seen.has(number)) {
      seen.add(number)
      continue
    }
    const base = String(inv.invoiceNumber).trim()
    const letter = SUFFIX_LETTERS.find(l => !used.has(key(base + l)))
    if (!letter) continue // 26 copies of one number: left for a person to sort out
    used.add(key(base + letter))
    renames.push({ id: inv.id, from: inv.invoiceNumber, to: base + letter })
  }
  return renames
}

/**
 * Run once at start-up. Renames invoices that share a number with an older invoice, records each
 * change in the audit log, then makes the database refuse a repeated number from now on.
 * Returns how many invoices were renamed. Never throws: the API must start either way.
 */
export async function repairRepeatedInvoiceNumbers(): Promise<number> {
  try {
    return await withInvoiceNumberLock(async () => {
      const rows = await Invoice.findAll({ attributes: ['id', 'invoiceNumber', 'orderId'] })
      const invoices = rows.map(row => ({
        id: Number(row.getDataValue('id')),
        invoiceNumber: String(row.getDataValue('invoiceNumber') || ''),
        orderId: Number(row.getDataValue('orderId')),
      }))
      const renames = renamesForRepeatedNumbers(invoices)
      let renamed = 0
      for (const change of renames) {
        const [count] = await Invoice.update(
          { invoiceNumber: change.to },
          { where: { id: change.id, invoiceNumber: change.from } },
        )
        if (!count) continue
        renamed++
        console.log(`[Invoices] ${change.from} was used twice: invoice ${change.id} is now ${change.to}`)
        await writeAuditLog({
          action: 'INVOICE_RENUMBERED',
          entity: 'invoice',
          entityId: change.id,
          details: {
            from: change.from,
            to: change.to,
            orderId: invoices.find(inv => inv.id === change.id)?.orderId,
            reason: 'The same invoice number had been given to two invoices',
          },
        }).catch(() => {})
      }

      // With no repeats left, let the database itself refuse one.
      if (renamed === renames.length) {
        const qi = sequelize.getQueryInterface()
        const indexes = await qi.showIndex('invoices') as Array<{ unique?: boolean; fields?: Array<{ attribute?: string }> }>
        const guarded = indexes.some(index => index.unique && index.fields?.length === 1 && index.fields[0].attribute === 'invoice_number')
        if (!guarded) {
          await qi.addIndex('invoices', ['invoice_number'], { unique: true, name: 'uniq_invoices_invoice_number' })
          console.log('[Invoices] The database now refuses a repeated invoice number.')
        }
      }
      return renamed
    })
  } catch (err) {
    console.error('[Invoices] Could not check for repeated invoice numbers:', (err as Error).message)
    return 0
  }
}
