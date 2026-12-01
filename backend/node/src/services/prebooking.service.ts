import { Op } from 'sequelize'
import { Product, ProductVariant } from '../models/index.js'

export interface PrebookingInfo {
  isPrebooking: boolean
  /** Longest dispatch lead time (in days) among the pre-booked items, if any. */
  dispatchDays: number | null
  /** Expected dispatch date (YYYY-MM-DD) = today (IST) + dispatchDays, if any. */
  dispatchDate: string | null
  products: Array<{ id: number; name: string; dispatchDays: number | null }>
}

const EMPTY: PrebookingInfo = { isPrebooking: false, dispatchDays: null, dispatchDate: null, products: [] }

/** Today in IST plus N days, as YYYY-MM-DD. */
export function dispatchDateFromDays(days: number | null, from: Date = new Date()): string | null {
  if (days == null || !Number.isFinite(days) || days <= 0) return null
  const ist = new Date(from.getTime() + 5.5 * 60 * 60 * 1000)
  ist.setUTCDate(ist.getUTCDate() + Math.floor(days))
  return ist.toISOString().slice(0, 10)
}

function cleanIds(ids: Array<number | string | null | undefined>): number[] {
  return Array.from(new Set(ids.map(n => Number(n)).filter(n => Number.isFinite(n) && n > 0)))
}

/** Returns the subset of the given product ids that are flagged for pre-booking. */
export async function loadPrebookingProductIds(productIds: Array<number | string | null | undefined>, transaction?: any): Promise<Set<number>> {
  const ids = cleanIds(productIds)
  if (ids.length === 0) return new Set()
  const rows = await Product.findAll({
    where: { id: { [Op.in]: ids }, isPrebooking: true },
    attributes: ['id'],
    raw: true,
    transaction,
    paranoid: false,
  }) as unknown as Array<{ id: number }>
  return new Set(rows.map(r => Number(r.id)))
}

/** True when the product (by id) is open for pre-booking. */
export async function isPrebookingProduct(productId: number | string | null | undefined, transaction?: any): Promise<boolean> {
  const id = Number(productId)
  if (!Number.isFinite(id) || id <= 0) return false
  const set = await loadPrebookingProductIds([id], transaction)
  return set.has(id)
}

/**
 * Looks at every line of an order (direct product ids and variant ids) and reports whether any of
 * them is a pre-booking item, along with the expected dispatch date to show the customer.
 */
export async function collectPrebookingInfo(
  items: Array<{ productId?: number | string | null; variantId?: number | string | null }>,
  transaction?: any,
): Promise<PrebookingInfo> {
  const directIds = cleanIds(items.map(i => i.productId))
  const variantIds = cleanIds(items.map(i => i.variantId))

  let viaVariants: number[] = []
  if (variantIds.length > 0) {
    const vs = await ProductVariant.findAll({
      where: { id: { [Op.in]: variantIds } },
      attributes: ['productId'],
      raw: true,
      transaction,
    }) as unknown as Array<{ productId: number }>
    viaVariants = vs.map(v => Number(v.productId))
  }

  const ids = cleanIds([...directIds, ...viaVariants])
  if (ids.length === 0) return EMPTY

  const rows = await Product.findAll({
    where: { id: { [Op.in]: ids }, isPrebooking: true },
    attributes: ['id', 'name', 'prebookingDispatchDays'],
    raw: true,
    transaction,
    paranoid: false,
  }) as unknown as Array<{ id: number; name: string; prebookingDispatchDays: number | null }>

  if (rows.length === 0) return EMPTY

  const products = rows.map(r => ({
    id: Number(r.id),
    name: String(r.name || ''),
    dispatchDays: r.prebookingDispatchDays != null && Number(r.prebookingDispatchDays) > 0 ? Number(r.prebookingDispatchDays) : null,
  }))
  const days = products.map(p => p.dispatchDays).filter((d): d is number => d != null)
  const dispatchDays = days.length > 0 ? Math.max(...days) : null
  return {
    isPrebooking: true,
    dispatchDays,
    dispatchDate: dispatchDateFromDays(dispatchDays),
    products,
  }
}
