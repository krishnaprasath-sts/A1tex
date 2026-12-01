import type { Metadata } from 'next'
import Header from '@/components/layout/Header'
import Footer from '@/components/layout/Footer'
import FloatingActions from '@/components/ui/FloatingActions'
import ShopPage from '@/components/shop/ShopPage'
import { ListingStructuredData, initialProductsOf, listingMetadata, loadListing } from '@/lib/listing'

// Rendered for each request, so the product list in the HTML is the current one.
export const dynamic = 'force-dynamic'

const PATH = '/women'
const NAME = "Women's Collection"
const loadProducts = () => loadListing({ gender: 'women' })

export async function generateMetadata(): Promise<Metadata> {
  return listingMetadata({
    title: "Women's Sarees Online – Silk, Cotton & Pattu Sarees | A1 TEX",
    description: 'Sarees and festive wear for women. Silk, cotton, pattu, and more from A1 TEX.',
    canonical: PATH,
    listing: await loadProducts(),
  })
}

export default async function WomenRoute() {
  const listing = await loadProducts()

  return (
    <>
      <ListingStructuredData name={NAME} path={PATH} listing={listing} />
      <Header />
      <ShopPage
        title={"Women's Collection"}
        eyebrow="For Her"
        description="Sarees and festive wear for women. Silk, cotton, pattu, and more from A1 TEX."
        initialGender="women"
        initialProducts={initialProductsOf(listing)}
      />
      <Footer />
      <FloatingActions />
    </>
  )
}
