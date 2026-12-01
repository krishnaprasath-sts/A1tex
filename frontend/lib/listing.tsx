import { cache } from 'react'
import type { Metadata } from 'next'
import { apiFetch, resolveImageUrl } from '@/lib/api/client'
import { productsPath, type ProductListQuery } from '@/lib/api/storefront'
import type { StorefrontProduct } from '@/lib/api/types'
import { SITE_NAME, absoluteUrl, jsonLd } from '@/lib/seo'

/**
 * Server-side loading for the listing pages (shop, collections, women, sale…).
 *
 * The products are fetched while the page is rendered on the server, so they are in the HTML that
 * search engines and shoppers receive, instead of appearing only after the browser has fetched them.
 * Only server components import this file.
 */

export type Listing = {
  /** What the API returned for the page's starting filters; ShopPage starts from this list. */
  products: StorefrontProduct[]
  /** The products the page shows first (the sale and pre-booking pages show a subset). */
  visible: StorefrontProduct[]
  /** False when the API could not be reached in time: the page then loads products in the browser, as before. */
  loaded: boolean
}

// The API returns at most this many products per list.
const LIST_LIMIT = 80
// A slow API must not hold the whole page back; past this the browser fetches the list instead.
const SERVER_FETCH_TIMEOUT_MS = 4000

// cache(): generateMetadata and the page both ask for the same list; the API is called once per request.
const fetchList = cache(async (path: string): Promise<{ products: StorefrontProduct[]; loaded: boolean }> => {
  try {
    const data = await apiFetch<{ products: StorefrontProduct[] }>(path, { timeoutMs: SERVER_FETCH_TIMEOUT_MS })
    return { products: data.products || [], loaded: true }
  } catch {
    return { products: [], loaded: false }
  }
})

export async function loadListing(
  query: ProductListQuery = {},
  show: { saleOnly?: boolean; prebookingOnly?: boolean } = {},
): Promise<Listing> {
  const { products, loaded } = await fetchList(productsPath({ ...query, prebooking: show.prebookingOnly || query.prebooking }))
  const visible = products.filter(product =>
    (!show.saleOnly || Boolean(product.originalPrice)) && (!show.prebookingOnly || Boolean(product.isPrebooking)))
  return { products, visible, loaded }
}

/** The list ShopPage should start from, or undefined to let it fetch in the browser. */
export function initialProductsOf(listing: Listing): StorefrontProduct[] | undefined {
  return listing.loaded ? listing.products : undefined
}

const rupees = (amount: number) => `₹${Math.round(amount).toLocaleString('en-IN')}`

function countAndPrice(listing: Listing): { count: string; from: string } | null {
  const total = listing.visible.length
  if (!listing.loaded || total === 0) return null
  const prices = listing.visible.map(product => Number(product.price)).filter(price => price > 0)
  return {
    count: `${total}${listing.products.length >= LIST_LIMIT ? '+' : ''} ${total === 1 ? 'design' : 'designs'}`,
    from: prices.length > 0 ? rupees(Math.min(...prices)) : '',
  }
}

// Category names that already say what the product is ("Aari Work Kurthis", "Sungudi Sarees").
const PRODUCT_WORD = /saree|sari\b|kurt|dhoti|pavadai|blouse|shirt|dupatta|lehenga|fabric|material/i

/** A category name as people search for it: "Kanchi Soft Silk" becomes "Kanchi Soft Silk Sarees". */
export function searchName(categoryName: string): string {
  return PRODUCT_WORD.test(categoryName) ? categoryName : `${categoryName} Sarees`
}

/** The line under a collection's heading: how many designs, the starting price, where they come from. */
export function listingIntro(categoryName: string, listing: Listing): string {
  const facts = countAndPrice(listing)
  if (!facts) return ''
  return `${facts.count} in ${searchName(categoryName)}${facts.from ? `, from ${facts.from}` : ''}. Woven in Elampillai, Salem, and delivered across India.`
}

/** Meta description for a collection, with the live count and starting price when they are known. */
export function collectionDescription(categoryName: string, listing: Listing): string {
  const facts = countAndPrice(listing)
  const range = facts ? ` – ${facts.count}${facts.from ? ` from ${facts.from}` : ''}` : ''
  return `Buy ${searchName(categoryName)} online at ${SITE_NAME}${range}. Woven in Elampillai, Salem, and delivered across India.`
}

const DEFAULT_SHARE_IMAGE = '/hero_cinematic.png'

/**
 * Metadata shared by every listing page: canonical address, share preview with a product photo,
 * and "noindex" for a list that is empty or is a search result (those should not be in Google).
 */
export function listingMetadata(page: {
  title: string
  description: string
  /** The one address search engines should index for this list. */
  canonical: string
  listing: Listing
  noindex?: boolean
}): Metadata {
  const { title, description, canonical, listing } = page
  const productImage = listing.visible.map(product => resolveImageUrl(product.imageUrl || product.image)).find(Boolean)
  const image = absoluteUrl(productImage || DEFAULT_SHARE_IMAGE)
  const empty = listing.loaded && listing.visible.length === 0

  return {
    title,
    description,
    alternates: { canonical },
    ...(empty || page.noindex ? { robots: { index: false, follow: true } } : {}),
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      locale: 'en_IN',
      title,
      description,
      url: canonical,
      images: [{ url: image, alt: title }],
    },
    twitter: { card: 'summary_large_image', title, description, images: [image] },
  }
}

/** schema.org data for a listing: the products on it, and where the page sits in the site. */
export function ListingStructuredData({ name, path, listing }: { name: string; path: string; listing: Listing }) {
  const items = listing.visible.filter(product => product.slug).slice(0, 30)
  const trail = [
    { name: 'Home', path: '/' },
    { name: 'Shop', path: '/shop' },
    ...(path === '/shop' ? [] : [{ name, path }]),
  ]

  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: trail.map((step, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: step.name,
      item: absoluteUrl(step.path),
    })),
  }
  const itemList = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name,
    numberOfItems: items.length,
    itemListElement: items.map((product, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: product.name,
      url: absoluteUrl(`/products/${encodeURIComponent(String(product.slug))}`),
    })),
  }

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(breadcrumb) }} />
      {items.length > 0 && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(itemList) }} />}
    </>
  )
}
