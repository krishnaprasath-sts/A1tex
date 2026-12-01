import type { Metadata } from 'next'
import Header from '@/components/layout/Header'
import Footer from '@/components/layout/Footer'
import FloatingActions from '@/components/ui/FloatingActions'
import ShopPage from '@/components/shop/ShopPage'
import { fetchCategoryBySlug, type ProductListQuery } from '@/lib/api/storefront'
import { ListingStructuredData, initialProductsOf, listingMetadata, loadListing } from '@/lib/listing'

const DEFAULT_TITLE = 'Buy Sarees Online – Silk, Soft Silk & Cotton Sarees | A1 TEX'
const DESCRIPTION = 'Shop curated A1 TEX sarees, festive wear, daily wear, and handcrafted accessories.'

type ShopRouteProps = {
  searchParams?: {
    search?: string | string[]
    section?: string | string[]
    gender?: string | string[]
    category?: string | string[]
    categoryId?: string | string[]
  }
}

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

const titleCase = (slug: string) => slug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')

const SECTION_TITLES: Record<string, string> = {
  'silk-sarees': 'Silk Sarees Collection',
  'cotton-sarees': 'Cotton Sarees Collection',
  'silk-cotton-linen': 'Silk Cotton & Linen Collection',
  'celebrity-festive': 'Celebrity & Festive Sarees',
  'browse-all': 'All Sarees Collection',
  women: "Women's Collection",
  kids: "Kids' Collection",
  main: 'Featured Collection',
  fabric: 'Fabric Collection',
}

/** The filters the address asks for. */
function filtersFrom(searchParams: ShopRouteProps['searchParams']) {
  const categoryId = Number(firstParam(searchParams?.categoryId))
  return {
    query: firstParam(searchParams?.search) ?? '',
    section: firstParam(searchParams?.section) ?? '',
    gender: firstParam(searchParams?.gender) ?? '',
    category: firstParam(searchParams?.category) ?? '',
    categoryId: Number.isFinite(categoryId) && categoryId > 0 ? categoryId : undefined,
  }
}
type ShopFilters = ReturnType<typeof filtersFrom>

/** Heading for a filtered view, or undefined for the plain shop page. */
function viewTitle(filters: ShopFilters): string | undefined {
  if (filters.category) return titleCase(filters.category)
  if (filters.section) return SECTION_TITLES[filters.section] || `Shop ${titleCase(filters.section)}`
  if (filters.gender) return `Shop ${filters.gender.charAt(0).toUpperCase() + filters.gender.slice(1)}`
  return undefined
}

/**
 * The product query ShopPage makes for these filters when it first loads (section wins over gender,
 * gender over category), so the list rendered on the server is the list the page would have fetched.
 */
function productQuery(filters: ShopFilters): ProductListQuery {
  const byCategory = !filters.section && !filters.gender
  return {
    section: filters.section || undefined,
    gender: filters.gender || undefined,
    categoryId: byCategory ? filters.categoryId : undefined,
    category: byCategory && !filters.categoryId && filters.category ? filters.category : undefined,
    search: filters.query.trim() || undefined,
  }
}

/**
 * The address search engines should index for a filtered view. A section that is also a collection
 * points to that collection, and a gender to its own page, so each list is indexed once.
 */
async function canonicalFor(filters: ShopFilters): Promise<string> {
  const onlySection = filters.section && !filters.gender && !filters.category && !filters.categoryId
  if (onlySection) {
    const collection = await fetchCategoryBySlug(filters.section).catch(() => null)
    if (collection) return `/collections/${encodeURIComponent(filters.section)}`
  }
  const onlyGender = filters.gender && !filters.section && !filters.category && !filters.categoryId
  if (onlyGender && ['women', 'men', 'kids'].includes(filters.gender)) return `/${filters.gender}`
  return '/shop'
}

export async function generateMetadata({ searchParams }: ShopRouteProps): Promise<Metadata> {
  const filters = filtersFrom(searchParams)
  const title = viewTitle(filters)
  return listingMetadata({
    title: title ? `${title} | A1 TEX` : DEFAULT_TITLE,
    description: DESCRIPTION,
    canonical: await canonicalFor(filters),
    listing: await loadListing(productQuery(filters)),
    // Search results are for shoppers, not for Google's index.
    noindex: Boolean(filters.query.trim()),
  })
}

export default async function ShopRoute({ searchParams }: ShopRouteProps) {
  const filters = filtersFrom(searchParams)
  const listing = await loadListing(productQuery(filters))

  return (
    <>
      <ListingStructuredData name={viewTitle(filters) || 'Shop'} path="/shop" listing={listing} />
      <Header />
      <ShopPage
        title={viewTitle(filters)}
        initialQuery={filters.query}
        initialCategory={filters.category || undefined}
        initialCategoryId={filters.categoryId}
        initialSection={filters.section || undefined}
        initialGender={filters.gender || undefined}
        initialProducts={initialProductsOf(listing)}
      />
      <Footer />
      <FloatingActions />
    </>
  )
}
