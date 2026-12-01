export function getApiBaseUrl(): string {
  const isServer = typeof window === 'undefined'
  if (!isServer) {
    const host = window.location.hostname
    const protocol = window.location.protocol || 'http:'

    // If accessing via Wi-Fi/LAN IP (192.168.x.x, 10.x.x.x, 172.16-31.x.x, or .local)
    const isLanIp = /^192\.168\.|^10\.|^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(host) || host.endsWith('.local')
    if (isLanIp) {
      return `${protocol}//${host}:5005/api`
    }

    if (host === 'localhost' || host === '127.0.0.1') {
      const envUrl = process.env.NEXT_PUBLIC_API_BASE_URL
      if (envUrl && (envUrl.includes('localhost') || envUrl.includes('127.0.0.1'))) {
        return envUrl.endsWith('/api') ? envUrl : `${envUrl.replace(/\/$/, '')}/api`
      }
      return 'http://localhost:5005/api'
    }

    // Production or remote domains (e.g. a1tex.in, vercel.app, etc.)
    const envUrl = process.env.NEXT_PUBLIC_API_BASE_URL
    if (envUrl && !envUrl.includes('localhost') && !envUrl.includes('127.0.0.1')) {
      return envUrl.endsWith('/api') ? envUrl : `${envUrl.replace(/\/$/, '')}/api`
    }
  }

  let url = isServer
    ? (process.env.BACKEND_URL || process.env.NEXT_PUBLIC_API_BASE_URL || (process.env.NODE_ENV === 'development' ? 'http://localhost:5005/api' : 'https://aitexapi.a1tex.in/api'))
    : (process.env.NEXT_PUBLIC_API_BASE_URL || 'https://aitexapi.a1tex.in/api')

  if (!url.endsWith('/api') && !url.includes('/api/')) {
    url = `${url.replace(/\/$/, '')}/api`
  }
  return url
}

export const apiBaseUrl = getApiBaseUrl()

type ApiOptions = RequestInit & {
  timeoutMs?: number
}

export class ApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

// Server-rendered requests leave from the frontend server's own IP with no Origin/Referer,
// so the API rate limiter counts every visitor's page render against one shared bucket.
// Sending the storefront URL as Referer marks them as storefront traffic, same as browser calls.
function getServerHeaders(): Record<string, string> {
  if (typeof window !== 'undefined') return {}
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || 'https://a1tex.in').replace(/\/$/, '')
  return { Referer: `${siteUrl}/` }
}

export async function apiFetch<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const baseUrl = getApiBaseUrl()
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 7000)

  try {
    const response = await fetch(`${baseUrl}${path}`, {
      ...options,
      cache: options.cache || 'no-store',
      credentials: 'include',
      signal: controller.signal,
      headers: options.body instanceof FormData
        ? { ...getServerHeaders(), ...(options.headers as Record<string, string> || {}) }
        : {
            ...(options.body ? { 'Content-Type': 'application/json' } : {}),
            ...getServerHeaders(),
            ...(options.headers || {}),
          },
    })

    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      throw new ApiError(data?.message || data?.error || 'API request failed', response.status)
    }
    return data as T
  } finally {
    clearTimeout(timeout)
  }
}

export function resolveImageUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:')) {
    return url
  }
  // Only prepend backend base URL for uploaded files
  // Paths like /categories/*, /saree*.png, etc. are served from Next.js public/
  if (url.startsWith('/uploads/')) {
    const base = getApiBaseUrl().replace(/\/api$/, '')
    return `${base}${url}`
  }
  // All other relative paths are Next.js public folder assets — return as-is
  return url
}

const PHOTO_FILE = /^[^?#]+\.(jpe?g|png|webp)$/i

/** True for a photo in the API's own uploads folder (another site's /uploads/ address is not ours to resize). */
function isUploadedPhoto(resolved: string): boolean {
  const ours = resolved.startsWith('/uploads/') || resolved.startsWith(`${getApiBaseUrl().replace(/\/api$/, '')}/uploads/`)
  return ours && PHOTO_FILE.test(resolved)
}
/**
 * A smaller copy of a photo, about `width` px wide: for uploaded photos the API answers `?w=` with
 * a WebP copy (resized-upload.ts there). Anything else cannot be resized and gives null: another
 * site's image, an SVG, or a photo in the storefront's own public folder. Those public photos are
 * kept small as files instead; Next's image optimizer is not used for them because the live
 * storefront runs without the `sharp` library that optimizer needs to be fast.
 */
function sizedCopy(resolved: string, width: number): { url: string; width: number } | null {
  if (isUploadedPhoto(resolved)) return { url: `${resolved}?w=${width}`, width }
  return null
}

/** A photo at about the width it is shown instead of the full-size file. Images that cannot be resized pass through unchanged. */
export function sizedImageUrl(url: string | null | undefined, width: number): string | undefined {
  const resolved = resolveImageUrl(url)
  if (!resolved) return resolved
  return sizedCopy(resolved, width)?.url ?? resolved
}

/** `srcSet` offering a photo at several widths, so each screen downloads the smallest one that is sharp. */
export function imageSrcSet(url: string | null | undefined, widths: number[]): string | undefined {
  const resolved = resolveImageUrl(url)
  if (!resolved) return undefined
  const seen = new Set<number>()
  const entries: string[] = []
  for (const width of widths) {
    const copy = sizedCopy(resolved, width)
    if (!copy || seen.has(copy.width)) continue
    seen.add(copy.width)
    entries.push(`${copy.url} ${copy.width}w`)
  }
  return entries.length > 0 ? entries.join(', ') : undefined
}
