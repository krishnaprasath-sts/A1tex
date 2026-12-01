/**
 * Works out the courier parcel for an order from the weight and packed size saved on each product.
 * Pure functions only (no database), so the same numbers are easy to test and to show in the panel.
 */

/** Used for a product that has no weight / size saved yet: one folded saree. */
export const DEFAULT_PIECE = { weightKg: 0.5, lengthCm: 30, breadthCm: 25, heightCm: 5 } as const

/** Couriers bill volumetric weight as L x B x H (cm) / 5000. */
export const VOLUMETRIC_DIVISOR = 5000

export const PARCEL_LIMITS = { minWeightKg: 0.05, maxWeightKg: 50, maxSideCm: 200 } as const

export interface Parcel {
  weightKg: number
  lengthCm: number
  breadthCm: number
  heightCm: number
}

export interface ProductParcelFields {
  weightKg?: number | string | null
  lengthCm?: number | string | null
  breadthCm?: number | string | null
  heightCm?: number | string | null
}

export interface ParcelLineInput {
  productId: number | null
  name: string
  quantity: number
  /** The product row, or null when the product no longer exists. */
  product?: ProductParcelFields | null
}

export interface ParcelLine {
  productId: number | null
  name: string
  quantity: number
  /** Per piece. */
  weightKg: number
  lengthCm: number
  breadthCm: number
  heightCm: number
  lineWeightKg: number
  /** True when the product has no weight saved and the default was used. */
  defaultWeight: boolean
  /** True when the product is missing one or more dimensions and the default was used. */
  defaultSize: boolean
}

function positive(value: unknown): number | null {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

const round2 = (n: number) => Math.round(n * 100) / 100
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

export function volumetricWeightKg(parcel: Pick<Parcel, 'lengthCm' | 'breadthCm' | 'heightCm'>): number {
  return round2((parcel.lengthCm * parcel.breadthCm * parcel.heightCm) / VOLUMETRIC_DIVISOR)
}

/** What the courier actually bills on: the higher of real weight and volumetric weight. */
export function chargeableWeightKg(parcel: Parcel): number {
  return Math.max(parcel.weightKg, volumetricWeightKg(parcel))
}

/**
 * One parcel for the whole order. Pieces are stacked flat on top of each other, so the parcel is as
 * long and wide as the largest piece and as tall as all of them together; weights simply add up.
 */
export function buildParcel(inputs: ParcelLineInput[]): { parcel: Parcel; lines: ParcelLine[] } {
  const lines: ParcelLine[] = inputs.map(input => {
    const quantity = Math.max(1, Math.floor(Number(input.quantity) || 1))
    const weight = positive(input.product?.weightKg)
    const length = positive(input.product?.lengthCm)
    const breadth = positive(input.product?.breadthCm)
    const height = positive(input.product?.heightCm)
    const weightKg = weight ?? DEFAULT_PIECE.weightKg

    return {
      productId: input.productId,
      name: input.name,
      quantity,
      weightKg,
      lengthCm: length ?? DEFAULT_PIECE.lengthCm,
      breadthCm: breadth ?? DEFAULT_PIECE.breadthCm,
      heightCm: height ?? DEFAULT_PIECE.heightCm,
      lineWeightKg: round2(weightKg * quantity),
      defaultWeight: weight === null,
      defaultSize: length === null || breadth === null || height === null,
    }
  })

  if (lines.length === 0) {
    return { parcel: { ...DEFAULT_PIECE }, lines }
  }

  const { minWeightKg, maxWeightKg, maxSideCm } = PARCEL_LIMITS
  const totalWeight = lines.reduce((sum, line) => sum + line.weightKg * line.quantity, 0)
  const totalHeight = lines.reduce((sum, line) => sum + line.heightCm * line.quantity, 0)

  return {
    parcel: {
      weightKg: clamp(round2(totalWeight), minWeightKg, maxWeightKg),
      lengthCm: clamp(round2(Math.max(...lines.map(l => l.lengthCm))), 1, maxSideCm),
      breadthCm: clamp(round2(Math.max(...lines.map(l => l.breadthCm))), 1, maxSideCm),
      heightCm: clamp(round2(totalHeight), 1, maxSideCm),
    },
    lines,
  }
}
