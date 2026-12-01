import type { MetadataRoute } from 'next'
import { apiFetch } from '@/lib/api/client'
import { fetchProducts } from '@/lib/api/storefront'
import { SITE_URL } from '@/lib/seo'

// Built on request so new products appear without a redeploy.
export const dynamic = 'force-dynamic'

type SitemapEntries = {
  products: Array<{ slug: string; updatedAt?: string | null }>
  categories: Array<{ slug: string; updatedAt?: string | null }>
  /** Fixed listing pages (/men, /sale…) with no products right now. They are "noindex", so they are left out. */
  emptyListings?: string[]
}

const STATIC_PAGES: Array<{ path: string; priority: number; changeFrequency: 'daily' | 'weekly' | 'monthly' | 'yearly' }> = [
  { path: '/', priority: 1, changeFrequency: 'daily' },
  { path: '/shop', priority: 0.9, changeFrequency: 'daily' },
  { path: '/women', priority: 0.8, changeFrequency: 'daily' },
  { path: '/men', priority: 0.8, changeFrequency: 'daily' },
  { path: '/kids', priority: 0.8, changeFrequency: 'daily' },
  { path: '/sale', priority: 0.8, changeFrequency: 'daily' },
  { path: '/pre-booking', priority: 0.7, changeFrequency: 'daily' },
  { path: '/about', priority: 0.5, changeFrequency: 'monthly' },
  { path: '/contact', priority: 0.5, changeFrequency: 'monthly' },
  { path: '/shipping-and-refund', priority: 0.3, changeFrequency: 'yearly' },
  { path: '/privacy-policy', priority: 0.3, changeFrequency: 'yearly' },
  { path: '/terms-conditions', priority: 0.3, changeFrequency: 'yearly' },
]

function toDate(value: string | null | undefined): Date | undefined {
  if (!value) return undefined
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date
}

async function loadEntries(): Promise<SitemapEntries> {
  try {
    return await apiFetch<SitemapEntries>('/storefront/sitemap', { timeoutMs: 15000 })
  } catch {
    // API without the sitemap endpoint (or briefly down): list what the product listing returns.
    const products = await fetchProducts().catch(() => [])
    return {
      products: products.filter(p => p.slug).map(p => ({ slug: String(p.slug) })),
      categories: [],
    }
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const entries = await loadEntries()

  return [
    ...STATIC_PAGES.filter(page => !(entries.emptyListings || []).includes(page.path)).map(page => ({
      url: `${SITE_URL}${page.path === '/' ? '' : page.path}`,
      changeFrequency: page.changeFrequency,
      priority: page.priority,
    })),
    ...(entries.categories || []).filter(c => c.slug).map(category => ({
      url: `${SITE_URL}/collections/${encodeURIComponent(category.slug)}`,
      lastModified: toDate(category.updatedAt),
      changeFrequency: 'weekly' as const,
      priority: 0.7,
    })),
    ...(entries.products || []).filter(p => p.slug).map(product => ({
      url: `${SITE_URL}/products/${encodeURIComponent(product.slug)}`,
      lastModified: toDate(product.updatedAt),
      changeFrequency: 'weekly' as const,
      priority: 0.8,
    })),
  ]
}
