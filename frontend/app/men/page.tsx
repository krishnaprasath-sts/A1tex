import type { Metadata } from 'next'
import Header from '@/components/layout/Header'
import Footer from '@/components/layout/Footer'
import FloatingActions from '@/components/ui/FloatingActions'
import ShopPage from '@/components/shop/ShopPage'
import { ListingStructuredData, initialProductsOf, listingMetadata, loadListing } from '@/lib/listing'

// Rendered for each request, so the product list in the HTML is the current one.
export const dynamic = 'force-dynamic'

const PATH = '/men'
const NAME = "Men's Collection"
const loadProducts = () => loadListing({ gender: 'men' })

export async function generateMetadata(): Promise<Metadata> {
  return listingMetadata({
    title: "Men's Collection | A1 TEX",
    description: 'Dhotis, shirts, and festive wear for men. Handpicked weaves from A1 TEX, Elampillai.',
    canonical: PATH,
    listing: await loadProducts(),
  })
}

export default async function MenRoute() {
  const listing = await loadProducts()

  return (
    <>
      <ListingStructuredData name={NAME} path={PATH} listing={listing} />
      <Header />
      <ShopPage
        title={"Men's Collection"}
        eyebrow="For Him"
        description="Dhotis, shirts, and festive wear for men. Handpicked weaves from A1 TEX, Elampillai."
        initialGender="men"
        initialProducts={initialProductsOf(listing)}
      />
      <Footer />
      <FloatingActions />
    </>
  )
}
