import type { Metadata } from 'next'
import Header from '@/components/layout/Header'
import Footer from '@/components/layout/Footer'
import { notFound, redirect } from 'next/navigation'
import FloatingActions from '@/components/ui/FloatingActions'
import SingleProductPage from '@/components/product/SingleProductPage'
import { fetchProductBySlug, fetchCategoryBySlug } from '@/lib/api/storefront'
import { resolveImageUrl } from '@/lib/api/client'
import type { StorefrontProduct } from '@/lib/api/types'
import { SITE_NAME, absoluteUrl, jsonLd, metaDescription } from '@/lib/seo'

type ProductPageProps = {
  params: { slug: string }
}

function titleFromSlug(slug: string) {
  return slug
    .split('-')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

/** The one address search engines should index for a product, whichever URL it was opened with. */
function productPath(product: StorefrontProduct, fallbackSlug: string) {
  return `/products/${encodeURIComponent(product.slug || fallbackSlug)}`
}

/** Full URLs of the product's photos, main image first, without repeats. */
function productImages(product: StorefrontProduct): string[] {
  const urls = [product.imageUrl, product.image, ...(product.images || []).map(image => image.imageUrl)]
    .map(url => resolveImageUrl(url))
    .filter((url): url is string => Boolean(url))
    .map(absoluteUrl)
  return Array.from(new Set(urls))
}

export async function generateMetadata({ params }: ProductPageProps): Promise<Metadata> {
  const slug = decodeURIComponent(params.slug || '')
  // The page below asks for the same product; the fetch helper caches it, so this is not a second API call.
  const product = await fetchProductBySlug(slug).catch(() => null)

  if (!product) {
    const title = titleFromSlug(slug)
    return {
      title: `${title} | ${SITE_NAME}`,
      description: `Shop the ${title} from A1 TEX. Authentic handloom sarees, silk weaves and organic fabrics.`,
    }
  }

  // Search results cut titles at about 60 characters; a long product name goes without the shop name.
  const title = product.name.length > 55 ? product.name : `${product.name} | ${SITE_NAME}`
  const description = metaDescription(product.description)
    || `Buy ${product.name} online at A1 TEX${product.category ? ` – ${product.category}` : ''}. Shipping across India.`
  const path = productPath(product, slug)
  const images = productImages(product)

  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      type: 'website',
      title,
      description,
      url: path,
      siteName: SITE_NAME,
      images: images.slice(0, 4).map(url => ({ url, alt: product.name })),
    },
    twitter: { card: 'summary_large_image', title, description, images: images.slice(0, 1) },
  }
}

export const revalidate = 60

/** schema.org Product data, so search results can show the price and stock status. */
function productStructuredData(product: StorefrontProduct, slug: string) {
  const url = absoluteUrl(productPath(product, slug))
  const availability = product.isPrebooking
    ? 'https://schema.org/PreOrder'
    : (product.stockQty ?? 1) > 0
      ? 'https://schema.org/InStock'
      : 'https://schema.org/OutOfStock'

  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    description: metaDescription(product.description, 500) || undefined,
    image: productImages(product),
    sku: product.code || undefined,
    category: product.category || undefined,
    color: product.color && !/gradient|#/i.test(product.color) ? product.color : undefined,
    brand: { '@type': 'Brand', name: SITE_NAME },
    offers: {
      '@type': 'Offer',
      url,
      priceCurrency: 'INR',
      price: Number(product.price) || 0,
      availability,
      itemCondition: 'https://schema.org/NewCondition',
      seller: { '@type': 'Organization', name: SITE_NAME },
    },
  }
}

function breadcrumbStructuredData(product: StorefrontProduct, slug: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: absoluteUrl('/') },
      { '@type': 'ListItem', position: 2, name: 'Shop', item: absoluteUrl('/shop') },
      { '@type': 'ListItem', position: 3, name: product.name, item: absoluteUrl(productPath(product, slug)) },
    ],
  }
}

export default async function ProductRoute({ params }: ProductPageProps) {
  const slug = decodeURIComponent(params.slug || '')
  const product = await fetchProductBySlug(slug)
  if (!product) {
    const category = await fetchCategoryBySlug(slug)
    if (category) {
      redirect(`/shop?category=${encodeURIComponent(category.name)}`)
    }
    return notFound()
  }

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(productStructuredData(product, slug)) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(breadcrumbStructuredData(product, slug)) }} />
      <Header />
      <SingleProductPage product={product} />
      <Footer />
      <FloatingActions />
    </>
  )
}
