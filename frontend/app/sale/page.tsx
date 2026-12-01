import type { Metadata } from 'next'
import Header from '@/components/layout/Header'
import Footer from '@/components/layout/Footer'
import FloatingActions from '@/components/ui/FloatingActions'
import ShopPage from '@/components/shop/ShopPage'
import { ListingStructuredData, initialProductsOf, listingMetadata, loadListing } from '@/lib/listing'

// Rendered for each request, so the product list in the HTML is the current one.
export const dynamic = 'force-dynamic'

const PATH = '/sale'
const NAME = 'Sale'
const loadProducts = () => loadListing({}, { saleOnly: true })

export async function generateMetadata(): Promise<Metadata> {
  return listingMetadata({
    title: 'Sarees on Sale – Offers on Silk & Cotton Sarees | A1 TEX',
    description: 'Shop A1 TEX sale products with curated sarees, festive wear, daily wear, and accessories.',
    canonical: PATH,
    listing: await loadProducts(),
  })
}

export default async function SaleRoute() {
  const listing = await loadProducts()

  return (
    <>
      <ListingStructuredData name={NAME} path={PATH} listing={listing} />
      <Header />
      <ShopPage
        title="Sale"
        eyebrow="Limited Offers"
        description="Discover selected A1 TEX pieces with special pricing while keeping the same premium weave, comfort, and finish."
        saleOnly
        initialProducts={initialProductsOf(listing)}
      />
      <Footer />
      <FloatingActions />
    </>
  )
}
