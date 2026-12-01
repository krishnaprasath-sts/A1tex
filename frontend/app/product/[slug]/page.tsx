import { permanentRedirect } from 'next/navigation'

type LegacyProductProps = {
  params: { slug: string }
}

function cleanSlug(raw: string) {
  try {
    return decodeURIComponent(raw || '')
  } catch {
    return raw || ''
  }
}

// Kept so old links (emails, shared messages) still work: the product now lives at /products/<slug>.
export default function LegacyProductRoute({ params }: LegacyProductProps) {
  permanentRedirect(`/products/${encodeURIComponent(cleanSlug(params.slug))}`)
}
