import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ExcelJS from 'exceljs'
import { getCompanyInfo } from './settings.service.js'

const moduleDir = path.dirname(fileURLToPath(import.meta.url))

// The logo ships in assets/ (packaged with every deploy). The compiled server is one bundle at
// dist/server.js, so assets/ is one level up there and two levels up when running from source.
const LOGO_CANDIDATES = [
  path.join(moduleDir, '..', 'assets', 'a1-tex-logo.png'),
  path.join(moduleDir, '..', '..', 'assets', 'a1-tex-logo.png'),
  path.join(process.cwd(), 'assets', 'a1-tex-logo.png'),
  path.join(process.cwd(), 'backend', 'node', 'assets', 'a1-tex-logo.png'),
  path.join(process.cwd(), 'uploads', 'a1-tex-logo.png'),
]

/** Logo artwork is 667 x 160 px; drawn at this size it sits inside row 1 beside the subtotals. */
const LOGO_WIDTH_PX = 175
const LOGO_HEIGHT_PX = 42
const LOGO_ROW_HEIGHT_PT = 42

function readLogo(): Buffer | null {
  for (const candidate of LOGO_CANDIDATES) {
    try {
      if (fs.existsSync(candidate)) return fs.readFileSync(candidate)
    } catch {
      // unreadable candidate: try the next one
    }
  }
  return null
}

const STATE_CODE_MAP: Record<string, string> = {
  'TN': 'Tamil Nadu',
  'TAMIL NADU': 'Tamil Nadu',
  'TAMILNADU': 'Tamil Nadu',
  'KL': 'Kerala',
  'KERALA': 'Kerala',
  'KA': 'Karnataka',
  'KARNATAKA': 'Karnataka',
  'AP': 'Andhra Pradesh',
  'ANDHRA PRADESH': 'Andhra Pradesh',
  'TS': 'Telangana',
  'TG': 'Telangana',
  'TELANGANA': 'Telangana',
  'MH': 'Maharashtra',
  'MAHARASHTRA': 'Maharashtra',
  'DL': 'Delhi',
  'DELHI': 'Delhi',
  'GJ': 'Gujarat',
  'GUJARAT': 'Gujarat',
  'RJ': 'Rajasthan',
  'RAJASTHAN': 'Rajasthan',
  'UP': 'Uttar Pradesh',
  'UTTAR PRADESH': 'Uttar Pradesh',
  'WB': 'West Bengal',
  'WEST BENGAL': 'West Bengal',
  'PY': 'Puducherry',
  'PUDUCHERRY': 'Puducherry',
  'PONDICHERRY': 'Puducherry',
}

function normalizeStateName(rawState: unknown, defaultState = 'Tamil Nadu'): string {
  if (!rawState || typeof rawState !== 'string') return defaultState
  const trimmed = rawState.trim()
  if (!trimmed) return defaultState
  const upper = trimmed.toUpperCase()
  return STATE_CODE_MAP[upper] || trimmed
}

function formatDate(dateVal: unknown): string {
  if (!dateVal) return ''
  try {
    const d = new Date(dateVal as string | number | Date)
    if (isNaN(d.getTime())) return String(dateVal)
    const day = String(d.getDate()).padStart(2, '0')
    const month = String(d.getMonth() + 1).padStart(2, '0')
    const year = d.getFullYear()
    return `${day}-${month}-${year}`
  } catch {
    return String(dateVal)
  }
}

function getCompanyHomeState(company: any): string {
  const raw = String(company?.state || company?.city || 'Tamil Nadu')
  if (/tamil\s*nadu/i.test(raw)) return 'tamil nadu'
  return normalizeStateName(raw, 'Tamil Nadu').toLowerCase()
}

/** HSN for sarees / woven fabrics of synthetic filament yarn */
const DEFAULT_HSN = '5407'

function invoiceStatusLabel(inv: Record<string, unknown>, order: Record<string, unknown>): string {
  const raw = String(inv.status || '').toLowerCase()
  if (raw === 'cancelled' || order.status === 'cancelled') return 'Cancelled'
  if (raw === 'paid' || order.paymentStatus === 'paid') return 'Paid'
  return 'Unpaid'
}

function invoiceSortKey(inv: Record<string, unknown>): { date: number; seq: number; id: number } {
  const order = ((inv.Order || inv) as Record<string, unknown>) || {}
  const rawDate = inv.invoiceDate || order.createdAt
  const date = rawDate ? new Date(rawDate as string).getTime() : 0
  const invNo = String(inv.invoiceNumber || order.orderNumber || '')
  // A renumbered duplicate ends in a letter (INV-2026-01525A) and sorts right after its original.
  const seqMatch = invNo.match(/(\d+)[A-Za-z]?\s*$/)
  return {
    date: isNaN(date) ? 0 : date,
    seq: seqMatch ? parseInt(seqMatch[1], 10) : 0,
    id: Number(inv.id || order.id || 0),
  }
}

/** Oldest first, then by invoice sequence number, then by id. Keeps the register in issue order. */
function sortInvoicesChronologically(invoices: Record<string, unknown>[]): Record<string, unknown>[] {
  return invoices
    .map((inv, idx) => ({ inv, idx, key: invoiceSortKey(inv) }))
    .sort((a, b) => (a.key.date - b.key.date) || (a.key.seq - b.key.seq) || (a.key.id - b.key.id) || (a.idx - b.idx))
    .map(x => x.inv)
}

export async function generateSalesDetailsExcel(rawInvoices: Record<string, unknown>[]): Promise<Buffer> {
  const invoices = sortInvoicesChronologically(rawInvoices)
  const company = await getCompanyInfo().catch(() => ({ name: 'A1 TEX', city: 'Salem, Tamil Nadu — 637502' }))
  const companyHomeState = getCompanyHomeState(company)

  const workbook = new ExcelJS.Workbook()
  workbook.creator = company.name || 'A1 TEX'
  workbook.created = new Date()

  const ws = workbook.addWorksheet('Sales Details', {
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true },
  })

  // Exact column specifications matching Sales Details.xlsx
  ws.columns = [
    { key: 'sno', width: 6 },
    { key: 'partyGst', width: 18 },
    { key: 'stateName', width: 18 },
    { key: 'name', width: 24 },
    { key: 'invNo', width: 18 },
    { key: 'invDate', width: 14 },
    { key: 'hsn', width: 12 },
    { key: 'qty', width: 10 },
    { key: 'taxable', width: 16 },
    { key: 'igst', width: 14 },
    { key: 'cgst', width: 14 },
    { key: 'sgst', width: 14 },
    { key: 'invAmt', width: 18 },
    { key: 'status', width: 12 },
  ]

  // Prepare data rows
  type PreparedRow = {
    sno: number
    partyGst: string
    stateName: string
    name: string
    invNo: string
    invDate: string
    hsn: string
    qty: number
    taxable: number
    igst: number
    cgst: number
    sgst: number
    invAmt: number
    status: string
  }

  const rows: PreparedRow[] = []
  let sumQty = 0
  let sumTaxable = 0
  let sumIgst = 0
  let sumCgst = 0
  let sumSgst = 0
  let sumInvAmt = 0

  for (let i = 0; i < invoices.length; i++) {
    const inv = invoices[i]
    const order = ((inv.Order || inv) as Record<string, unknown>) || {}
    const customer = (order.Customer || {}) as Record<string, unknown>
    const shippingAddress = (order.shippingAddress || {}) as Record<string, unknown>

    // 1. Party GST No
    const partyGst = String(customer.gstin || order.gstin || (order.metadata as any)?.gstin || shippingAddress.gstin || '').trim()

    // 2. State Name
    const rawState = shippingAddress.state || shippingAddress.city || 'Tamil Nadu'
    const stateName = normalizeStateName(rawState, 'Tamil Nadu')

    // 3. Name
    const firstName = String(shippingAddress.firstName || '').trim()
    const lastName = String(shippingAddress.lastName || '').trim()
    const fullName = [firstName, lastName].filter(Boolean).join(' ')
    const name = String(order.customerName || customer.name || fullName || 'Customer').trim()

    // 4. Inv No
    const invNo = String(inv.invoiceNumber || order.orderNumber || `INV-${String(i + 1).padStart(5, '0')}`).trim()

    // 5. Inv Date
    const invDate = formatDate(inv.invoiceDate || order.createdAt || new Date())

    // 6. Items, HSN, and Qty
    const items = (Array.isArray(order.items) ? order.items : []) as Array<Record<string, unknown>>
    let totalQty = 0
    const hsnSet = new Set<string>()

    for (const item of items) {
      totalQty += Number(item.quantity || 1)
      const hsnCode = String((item as any).hsnCode || (item as any).hsn || DEFAULT_HSN).trim()
      if (hsnCode) hsnSet.add(hsnCode)
    }
    if (totalQty === 0) totalQty = 1
    const hsn = hsnSet.size > 0 ? Array.from(hsnSet).join(', ') : DEFAULT_HSN

    // 7. Amounts & Taxes
    const invAmt = Number(order.grandTotal || inv.totalAmount || 0)
    let taxable = Number(order.taxableAmount || 0)
    let gstTotal = Number(order.gstTotal || 0)

    // Compute taxable and gst if not already explicitly stored
    if (taxable <= 0 && invAmt > 0) {
      taxable = parseFloat((invAmt * 100 / 105).toFixed(2))
      gstTotal = parseFloat((invAmt - taxable).toFixed(2))
    }

    // Determine Intra-state vs Inter-state
    const isIntraState = stateName.toLowerCase() === companyHomeState
    let igst = 0
    let cgst = 0
    let sgst = 0

    if (isIntraState) {
      cgst = parseFloat((gstTotal / 2).toFixed(2))
      sgst = parseFloat((gstTotal / 2).toFixed(2))
      igst = 0
    } else {
      igst = gstTotal
      cgst = 0
      sgst = 0
    }

    sumQty += totalQty
    sumTaxable += taxable
    sumIgst += igst
    sumCgst += cgst
    sumSgst += sgst
    sumInvAmt += invAmt

    const status = invoiceStatusLabel(inv, order)

    rows.push({
      sno: i + 1,
      partyGst,
      stateName,
      name,
      invNo,
      invDate,
      hsn,
      qty: totalQty,
      taxable,
      igst,
      cgst,
      sgst,
      invAmt,
      status,
    })
  }

  // Row 2 is headers; Data starts at Row 3.
  // Template always maintains at least 10 rows (rows 3 to 12) matching Sales Details.xlsx.
  const dataRowCount = Math.max(rows.length, 10)
  const lastRow = 2 + dataRowCount

  // ── Row 1: Logo (columns A–C, which the template leaves empty) + Subtotals (SUBTOTAL formula) ──
  const r1 = ws.getRow(1)
  const logo = readLogo()
  if (logo) {
    // exceljs' typings predate Node's generic Buffer type, hence the cast.
    const imageId = workbook.addImage({ buffer: logo as unknown as ExcelJS.Buffer, extension: 'png' })
    r1.height = LOGO_ROW_HEIGHT_PT
    ws.addImage(imageId, {
      tl: { col: 0.2, row: 0.12 },
      ext: { width: LOGO_WIDTH_PX, height: LOGO_HEIGHT_PX },
      editAs: 'oneCell',
    })
  }
  const subtotalConfigs: Array<{ col: number; colLetter: string; sum: number }> = [
    { col: 8, colLetter: 'H', sum: sumQty },
    { col: 9, colLetter: 'I', sum: sumTaxable },
    { col: 10, colLetter: 'J', sum: sumIgst },
    { col: 11, colLetter: 'K', sum: sumCgst },
    { col: 12, colLetter: 'L', sum: sumSgst },
    { col: 13, colLetter: 'M', sum: sumInvAmt },
  ]

  for (const sc of subtotalConfigs) {
    const cell = r1.getCell(sc.col)
    cell.value = {
      formula: `SUBTOTAL(9,${sc.colLetter}3:${sc.colLetter}${lastRow})`,
      result: sc.sum,
    }
    cell.numFmt = '0.00'
    cell.font = { name: 'Calibri', size: 11, bold: true }
    cell.alignment = { horizontal: 'right', vertical: 'middle' }
  }

  // ── Row 2: Headers ──
  const r2 = ws.getRow(2)
  r2.values = [
    '',
    'Party GST No',
    'State Name',
    'Name',
    'Inv No',
    'Inv Date',
    'HSN ',
    'Qty',
    'Taxable Amount',
    'IGST',
    'CGST',
    'SGST',
    'Invoice Amount',
    'Status',
  ]

  for (let c = 2; c <= 14; c++) {
    const cell = r2.getCell(c)
    cell.font = { name: 'Calibri', size: 11, bold: true }
    cell.alignment = { horizontal: 'center', vertical: 'middle' }
  }

  // ── Rows 3..lastRow: Data Rows & Template Fill ──
  for (let i = 0; i < dataRowCount; i++) {
    const rowNum = 3 + i
    const row = ws.getRow(rowNum)
    const item = rows[i]

    if (item) {
      row.values = [
        item.sno,
        item.partyGst,
        item.stateName,
        item.name,
        item.invNo,
        item.invDate,
        item.hsn,
        item.qty,
        item.taxable,
        item.igst,
        item.cgst,
        item.sgst,
        item.invAmt,
        item.status,
      ]

      const statusCell = row.getCell(14)
      statusCell.alignment = { horizontal: 'center', vertical: 'middle' }
      statusCell.font = {
        name: 'Calibri',
        size: 11,
        bold: true,
        color: { argb: item.status === 'Paid' ? 'FF1E7D32' : item.status === 'Cancelled' ? 'FFC62828' : 'FFB26A00' },
      }

      // Alignments & Number Formats
      row.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' } // S.No
      row.getCell(2).alignment = { horizontal: 'center', vertical: 'middle' } // Party GST No
      row.getCell(3).alignment = { horizontal: 'left', vertical: 'middle' }   // State Name
      row.getCell(4).alignment = { horizontal: 'left', vertical: 'middle' }   // Name
      row.getCell(5).alignment = { horizontal: 'center', vertical: 'middle' } // Inv No
      row.getCell(6).alignment = { horizontal: 'center', vertical: 'middle' } // Inv Date
      row.getCell(7).alignment = { horizontal: 'center', vertical: 'middle' } // HSN
      row.getCell(8).alignment = { horizontal: 'right', vertical: 'middle' }  // Qty
      row.getCell(8).numFmt = '0'

      // Currency cells (9 to 13)
      for (let c = 9; c <= 13; c++) {
        const cell = row.getCell(c)
        cell.alignment = { horizontal: 'right', vertical: 'middle' }
        cell.numFmt = '0.00'
      }
    } else {
      // Empty template row with S.No as in original Sales Details.xlsx
      row.getCell(1).value = i + 1
      row.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' }
    }
  }

  const buf = await workbook.xlsx.writeBuffer()
  return Buffer.from(buf)
}

// Backwards-compatible alias for existing imports
export const generateInvoiceExcel = generateSalesDetailsExcel
