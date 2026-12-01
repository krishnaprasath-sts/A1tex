import type { Metadata } from 'next'
import TabVisibilityHandler from '@/components/ui/TabVisibilityHandler'
import { CartProvider } from '@/components/cart/CartContext'
import { AuthProvider } from '@/components/auth/AuthContext'
import { WishlistProvider } from '@/components/wishlist/WishlistContext'
import CartDrawer from '@/components/cart/CartDrawer'
import AnnouncementBar from '@/components/layout/AnnouncementBar'
import GuestDiscountPopup from '@/components/layout/GuestDiscountPopup'
import { SITE_NAME, SITE_URL, absoluteUrl, jsonLd } from '@/lib/seo'
import './globals.css'

const SITE_TITLE = 'A1 TEX | Buy Sarees Online – Elampillai Silk & Cotton Sarees'
const SITE_DESCRIPTION = 'Authentic handloom sarees, silk weaves and organic fabrics. Kanchipuram silk, Mysore silk, handloom cotton and more. Free shipping in India.'

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: SITE_TITLE,
  applicationName: SITE_NAME,
  openGraph: {
    type: 'website',
    siteName: SITE_NAME,
    locale: 'en_IN',
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [{ url: '/hero_cinematic.png', alt: 'A1 TEX sarees' }],
  },
  twitter: { card: 'summary_large_image', title: SITE_TITLE, description: SITE_DESCRIPTION, images: ['/hero_cinematic.png'] },
  description: SITE_DESCRIPTION,
  keywords: 'silk sarees, kanchipuram silk, handloom sarees, organic sarees, mysore silk, bridal sarees',
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/favicon-logo.png', type: 'image/png' },
      { url: '/favicon.png', type: 'image/png' },
    ],
    shortcut: '/favicon.ico',
    apple: [
      { url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
    ],
  },
}

// Who the shop is, for search engines: shown in knowledge panels and used for the site search box.
const organizationData = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: SITE_NAME,
  alternateName: 'A1 Tex & elampillai_silks',
  url: SITE_URL,
  logo: absoluteUrl('/a1-tex-logo.png'),
  telephone: '+919514461405',
  address: {
    '@type': 'PostalAddress',
    addressLocality: 'Elampillai, Salem',
    addressRegion: 'Tamil Nadu',
    postalCode: '637502',
    addressCountry: 'IN',
  },
  sameAs: ['https://www.instagram.com/elampillai_silks'],
}

const websiteData = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: SITE_NAME,
  url: SITE_URL,
  potentialAction: {
    '@type': 'SearchAction',
    target: `${SITE_URL}/shop?search={search_term_string}`,
    'query-input': 'required name=search_term_string',
  },
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en-IN">
      <body>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(organizationData) }} />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(websiteData) }} />
        <AuthProvider>
          <WishlistProvider>
          <CartProvider>
            <TabVisibilityHandler />
            <AnnouncementBar />
            {children}
            <CartDrawer />
            <GuestDiscountPopup />
          </CartProvider>
          </WishlistProvider>
        </AuthProvider>
      </body>
    </html>
  )
}
