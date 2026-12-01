// Shared size / age presets used by the Product form and the Variants modal.
// Chips are multi-select on create: one variant is created per selected size.

export type ProductAudience = 'women' | 'kids' | 'men' | 'unisex'

export const SAREE_LENGTH_PRESETS = [
  'Free Size',
  '5.5M + 0.8M Blouse',
  '6.2M (With Blouse)',
  '5.5M (Without Blouse)',
]

export const SIZE_PRESETS: Record<ProductAudience, string[]> = {
  women: [...SAREE_LENGTH_PRESETS, 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'],
  men: ['S', 'M', 'L', 'XL', 'XXL', 'XXXL', '4XL'],
  // Kids are sold by age (1 to 12 years)
  kids: ['1-2Y', '2-3Y', '3-4Y', '4-5Y', '5-6Y', '6-7Y', '7-8Y', '8-9Y', '9-10Y', '10-11Y', '11-12Y'],
  unisex: ['Free Size', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'],
}

export const SIZE_LABELS: Record<ProductAudience, { title: string; hint: string }> = {
  women: { title: 'Saree Length / Size', hint: 'Select one or more. One variant is created per selected size.' },
  men: { title: 'Sizes', hint: 'Select every size you stock (S, M, L, XL …). One variant is created per size.' },
  kids: { title: 'Age Group', hint: 'Select every age group you stock (1 to 12 years). One variant is created per age.' },
  unisex: { title: 'Sizes', hint: 'Select every size you stock. One variant is created per size.' },
}

/** Default selection when the audience changes on a new product. */
export function defaultSizesFor(audience: ProductAudience): string[] {
  return audience === 'women' || audience === 'unisex' ? ['Free Size'] : []
}

export function coerceAudience(value: unknown): ProductAudience {
  const audience = String(value || '').toLowerCase()
  if (audience === 'kids' || audience === 'boys' || audience === 'girls') return 'kids'
  if (audience === 'men') return 'men'
  if (audience === 'unisex') return 'unisex'
  return 'women'
}

/** Add a size to a list unless it is already there (case-insensitive). */
export function addSize(list: string[], size: string): string[] {
  const trimmed = size.trim()
  if (!trimmed) return list
  if (list.some(s => s.toLowerCase() === trimmed.toLowerCase())) return list
  return [...list, trimmed]
}

export function toggleSize(list: string[], size: string): string[] {
  const exists = list.some(s => s.toLowerCase() === size.toLowerCase())
  return exists ? list.filter(s => s.toLowerCase() !== size.toLowerCase()) : [...list, size]
}

/** Build the `sizeStock` payload: only sizes whose per-size stock differs from the shared stock. */
export function buildSizeStock(sizes: string[], perSize: Record<string, string>, fallback: number): Record<string, number> | null {
  const out: Record<string, number> = {}
  for (const size of sizes) {
    const raw = perSize[size]
    if (raw == null || raw.trim() === '') continue
    const n = parseInt(raw, 10)
    if (isNaN(n) || n < 0 || n === fallback) continue
    out[size] = n
  }
  return Object.keys(out).length > 0 ? out : null
}
