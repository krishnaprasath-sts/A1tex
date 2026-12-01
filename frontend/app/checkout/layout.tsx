import type { Metadata } from 'next'

// Personal page: kept out of search results.
export const metadata: Metadata = {
  title: 'Checkout | A1 TEX',
  robots: { index: false, follow: false },
}

export default function CheckoutLayout({ children }: { children: React.ReactNode }) {
  return children
}
