import type { Metadata } from 'next'
import Header from '@/components/layout/Header'
import Footer from '@/components/layout/Footer'
import FloatingActions from '@/components/ui/FloatingActions'
import ShopPage from '@/components/shop/ShopPage'
import { ListingStructuredData, initialProductsOf, listingMetadata, loadListing } from '@/lib/listing'

// Rendered for each request, so the product list in the HTML is the current one.
export const dynamic = 'force-dynamic'

const PATH = '/pre-booking'
const NAME = 'Pre-Booking'
const loadProducts = () => loadListing({}, { prebookingOnly: true })

export async function generateMetadata(): Promise<Metadata> {
  return listingMetadata({
    title: 'Pre-Booking | A1 TEX',
    description: 'Pre-book upcoming and limited edition A1 TEX sarees. Reserve your favourite designs before they sell out.',
    canonical: PATH,
    listing: await loadProducts(),
  })
}

export default async function PreBookingRoute() {
  const listing = await loadProducts()

  return (
    <>
      <ListingStructuredData name={NAME} path={PATH} listing={listing} />
      <Header />
      <ShopPage
        title="Pre-Booking"
        eyebrow="Exclusive Access · Reserve Upcoming Weaves"
        description="Pre-book upcoming and limited edition designs. Reserve your favourite sarees before they sell out — we dispatch the moment the weave is ready and keep you posted by email."
        prebookingOnly
        initialProducts={initialProductsOf(listing)}
      />
      <Footer />
      <FloatingActions />
    </>
  )
}
