import type { Metadata } from 'next'
import Header from '@/components/layout/Header'
import Footer from '@/components/layout/Footer'
import FloatingActions from '@/components/ui/FloatingActions'
import ShopPage from '@/components/shop/ShopPage'
import { ListingStructuredData, initialProductsOf, listingMetadata, loadListing } from '@/lib/listing'

// Rendered for each request, so the product list in the HTML is the current one.
export const dynamic = 'force-dynamic'

const PATH = '/kids'
const NAME = "Kids' Collection"
const loadProducts = () => loadListing({ gender: 'kids' })

export async function generateMetadata(): Promise<Metadata> {
  return listingMetadata({
    title: "Kids' Collection | A1 TEX",
    description: 'Pattu pavadai, dhoti sets, and festive wear for kids. Soft, comfortable, and made to celebrate.',
    canonical: PATH,
    listing: await loadProducts(),
  })
}

export default async function KidsRoute() {
  const listing = await loadProducts()

  return (
    <>
      <ListingStructuredData name={NAME} path={PATH} listing={listing} />
      <Header />
      <ShopPage
        title={"Kids' Collection"}
        eyebrow="Little Weaves"
        description="Pattu pavadai, dhoti sets, and festive wear for kids. Soft, comfortable, and made to celebrate."
        initialGender="kids"
        initialProducts={initialProductsOf(listing)}
      />
      <Footer />
      <FloatingActions />
    </>
  )
}
