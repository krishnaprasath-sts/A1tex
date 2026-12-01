import type { Metadata } from 'next'
import Header from '@/components/layout/Header'
import Footer from '@/components/layout/Footer'
import FloatingActions from '@/components/ui/FloatingActions'
import ShopPage from '@/components/shop/ShopPage'
import { fetchCategoryBySlug, type ProductListQuery } from '@/lib/api/storefront'
import {
  ListingStructuredData,
  collectionDescription,
  initialProductsOf,
  listingIntro,
  listingMetadata,
  loadListing,
  searchName,
} from '@/lib/listing'

type CollectionRouteProps = {
  params: {
    slug: string
  }
  searchParams?: {
    filter?: string | string[]
    search?: string | string[]
  }
}

/* ── Slug → Title helper ──────────────────────── */
function titleFromSlug(slug: string) {
  return slug
    .split('-')
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

/** Everything the page and its metadata need for one collection address. */
async function loadCollection({ params, searchParams }: CollectionRouteProps) {
  const slug = params.slug
  const filter = firstParam(searchParams?.filter) ?? ''
  const search = firstParam(searchParams?.search) ?? ''
  const initialQuery = filter || search

  let category: Awaited<ReturnType<typeof fetchCategoryBySlug>> = null
  let lookedUp = true
  try {
    category = await fetchCategoryBySlug(slug)
  } catch {
    lookedUp = false // API problem: nothing is concluded about whether the collection exists
  }

  // ShopPage filters by the category id when there is one, and by the name read from the address otherwise.
  const nameFromAddress = titleFromSlug(slug)
  const query: ProductListQuery = {
    ...(category?.id ? { categoryId: category.id } : { category: nameFromAddress }),
    search: initialQuery.trim() || undefined,
  }
  const saleOnly = slug === 'sale'
  const listing = await loadListing(query, { saleOnly })

  return {
    slug,
    filter,
    initialQuery,
    category,
    nameFromAddress,
    name: category?.name || nameFromAddress,
    // An address that matches no category is kept out of search results.
    unknown: lookedUp && !category && !saleOnly,
    saleOnly,
    listing,
  }
}

export async function generateMetadata(props: CollectionRouteProps): Promise<Metadata> {
  const collection = await loadCollection(props)
  const keyword = searchName(collection.name)
  // "Buy … Online" is how these are searched; a long name goes without the shop name to stay readable.
  const title = keyword.length > 34 ? `Buy ${keyword} Online` : `Buy ${keyword} Online | A1 TEX`

  return listingMetadata({
    title,
    description: collectionDescription(collection.name, collection.listing),
    canonical: `/collections/${encodeURIComponent(collection.slug)}`,
    listing: collection.listing,
    noindex: collection.unknown || Boolean(collection.initialQuery.trim()),
  })
}

export default async function CollectionRoute(props: CollectionRouteProps) {
  const collection = await loadCollection(props)
  const { slug, filter, listing, name, nameFromAddress } = collection
  const displayTitle = filter ? `${name} — ${filter}` : name

  return (
    <>
      <ListingStructuredData name={name} path={`/collections/${encodeURIComponent(slug)}`} listing={listing} />
      <Header />
      <ShopPage
        title={displayTitle}
        eyebrow="A1 TEX Collection"
        description={listingIntro(name, listing)}
        initialCategory={collection.category?.name || nameFromAddress}
        initialCategoryId={collection.category?.id || undefined}
        initialQuery={collection.initialQuery}
        saleOnly={collection.saleOnly}
        initialProducts={initialProductsOf(listing)}
      />
      <Footer />
      <FloatingActions />
    </>
  )
}
