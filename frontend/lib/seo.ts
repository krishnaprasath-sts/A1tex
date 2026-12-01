import type { Metadata } from 'next'

/** Public origin of the storefront, without a trailing slash. */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://a1tex.in').replace(/\/+$/, '')

export const SITE_NAME = 'A1 TEX'

/** Turns a site-relative path into a full URL; full URLs pass through unchanged. */
export function absoluteUrl(pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl
  return `${SITE_URL}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`
}

/** For account, cart and checkout style pages that must stay out of search results. */
export const NO_INDEX: Metadata['robots'] = { index: false, follow: false }

/** Plain-text summary for a meta description: tags and extra spaces removed, cut at a word. */
export function metaDescription(text: string | null | undefined, max = 155): string {
  const clean = String(text || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
  if (clean.length <= max) return clean
  const cut = clean.slice(0, max)
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 30)).trim()}…`
}

/** Serialises structured data for a script tag; "<" is escaped so the data cannot close the tag. */
export function jsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c')
}
