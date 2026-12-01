import type { MetadataRoute } from 'next'
import { SITE_URL } from '@/lib/seo'

// Private pages (account, cart, checkout…) are kept out of search with a noindex tag instead of a
// rule here: a page blocked in robots.txt is never fetched, so its noindex tag would never be seen.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: ['/api/', '/admin', '/panel', '/dashboard'] }],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  }
}
