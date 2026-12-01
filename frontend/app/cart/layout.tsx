import type { Metadata } from 'next'

// Personal page: kept out of search results.
export const metadata: Metadata = {
  title: 'Cart | A1 TEX',
  robots: { index: false, follow: false },
}

export default function CartLayout({ children }: { children: React.ReactNode }) {
  return children
}
