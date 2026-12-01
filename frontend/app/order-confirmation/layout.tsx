import type { Metadata } from 'next'

// Personal page: kept out of search results.
export const metadata: Metadata = {
  title: 'Order Confirmation | A1 TEX',
  robots: { index: false, follow: false },
}

export default function OrderConfirmationLayout({ children }: { children: React.ReactNode }) {
  return children
}
