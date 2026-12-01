import Header from '@/components/layout/Header'
import Footer from '@/components/layout/Footer'
import HeroSection from '@/components/home/HeroSection'
{/* import CouponPopup from '@/components/ui/CouponPopup' */}
import FloatingActions from '@/components/ui/FloatingActions'
import ErrorBoundary from '@/components/ui/ErrorBoundary'
import {
  FeaturesStrip,
  SubcatBar,
  ShopBySection,
  ProductGrid,
  HeritageSection,
  FounderNoteSection,
} from '@/components/home/HomeComponents'
import CenterMarquee from '@/components/home/CenterMarquee'
import PrebookingBanner from '@/components/home/PrebookingBanner'

export const metadata = {
  alternates: { canonical: '/' },
}

export default function HomePage() {
  return (
    <>
      <Header />

      <main className="pb-20 md:pb-0">
        {/* The hero is a picture slider, so the page heading is given to search engines and screen readers here. */}
        <h1 className="sr-only">A1 TEX – Buy Sarees Online: Elampillai Silk, Soft Silk and Cotton Sarees</h1>
        <ErrorBoundary><HeroSection /></ErrorBoundary>
        <ErrorBoundary><FeaturesStrip /></ErrorBoundary>
        <ErrorBoundary><SubcatBar /></ErrorBoundary>
        <ErrorBoundary><PrebookingBanner /></ErrorBoundary>
        <ErrorBoundary><ShopBySection /></ErrorBoundary>
        <ErrorBoundary><CenterMarquee /></ErrorBoundary>
        <ErrorBoundary><ProductGrid /></ErrorBoundary>
        <ErrorBoundary><HeritageSection /></ErrorBoundary>
        <ErrorBoundary><FounderNoteSection /></ErrorBoundary>
      </main>

      <Footer />
      <FloatingActions />
      {/* <CouponPopup /> */}
    </>
  )
}
