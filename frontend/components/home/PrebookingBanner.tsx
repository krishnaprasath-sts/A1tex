'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowRight, CalendarClock, Sparkles } from 'lucide-react'
import { fetchProducts } from '@/lib/api/storefront'
import { resolveImageUrl } from '@/lib/api/client'
import { mapToProductCardProduct } from '@/lib/api/mappers'
import type { StorefrontProduct } from '@/lib/api/types'
import ProductCard from '@/components/product/ProductCard'
import { useCart } from '@/components/cart/CartContext'


export default function PrebookingBanner() {
  const cart = useCart()
  const [products, setProducts] = useState<StorefrontProduct[]>([])
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    let alive = true
    fetchProducts({ prebooking: true })
      .then(list => { if (alive) setProducts(list.filter(p => p.isPrebooking)) })
      .catch(() => { if (alive) setProducts([]) })
      .finally(() => { if (alive) setLoaded(true) })
    return () => { alive = false }
  }, [])

  if (!loaded || products.length === 0) return null

  const preview = products.slice(0, 4)
  // Fastest dispatch lead time among the pre-booking products
  const nextDispatchDays = products
    .map(p => Number(p.prebookingDispatchDays || 0))
    .filter(d => Number.isFinite(d) && d > 0)
    .sort((a, b) => a - b)[0]

  function addToCart(product: StorefrontProduct) {
    const slug = product.slug || product.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    const variant = product.hasVariants && product.variants?.length
      ? product.variants.find(v => v.isDefault) || product.variants[0]
      : null
    cart.addItem({
      id: product.id,
      name: product.name,
      slug,
      price: variant ? variant.price : product.price,
      originalPrice: variant ? (variant.originalPrice ?? product.originalPrice) : product.originalPrice,
      image: resolveImageUrl(variant?.imageUrl || product.imageUrl || product.image) || '',
      color: variant?.colorName || product.color,
      size: variant?.size,
      variantId: variant?.id,
      variantLabel: variant?.label,
      stock: undefined,
      isPrebooking: true,
    })
    cart.setDrawerOpen(true)
  }

  return (
    <section className="relative overflow-hidden border-y border-amber-200/70 bg-[#FFF9EC] py-10 md:py-14">
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.06]"
        style={{ backgroundImage: "url('/generated-home/sg-motif-repeat.svg')", backgroundSize: '260px', backgroundRepeat: 'repeat' }}
      />
      <div className="relative mx-auto max-w-[1500px] px-4 sm:px-6 lg:px-8">
        <div className="mb-7 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="font-montserrat mb-2 inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.25em] text-[#B45309]">
              <Sparkles size={14} /> Exclusive Access
            </p>
            <h2 className="font-playfair text-3xl font-semibold italic text-[var(--burgundy-dark)] md:text-4xl">Pre-Booking</h2>
            <p className="mt-2 max-w-xl text-sm text-[var(--charcoal)]/75">
              Reserve upcoming weaves before they sell out. Pre-book upcoming and limited edition designs — we dispatch the moment they are ready.
            </p>
            {nextDispatchDays ? (
              <p className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-[#92400E]">
                <CalendarClock size={14} /> Dispatch within {nextDispatchDays} day{nextDispatchDays === 1 ? '' : 's'} of ordering
              </p>
            ) : null}
          </div>
          <Link
            href="/pre-booking"
            className="inline-flex items-center justify-center gap-2 border border-[var(--burgundy)] bg-[var(--burgundy)] px-5 py-3 text-[11px] font-bold uppercase tracking-[0.18em] text-[var(--ivory)] no-underline transition-colors hover:bg-transparent hover:text-[var(--burgundy)]"
          >
            Pre-Book Now <ArrowRight size={14} />
          </Link>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-4">
          {preview.map(p => (
            <ProductCard
              key={p.id}
              product={mapToProductCardProduct(p)}
              onAddToCart={() => addToCart(p)}
            />
          ))}
        </div>
      </div>
    </section>
  )
}
