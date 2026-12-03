import { NextResponse, type NextFetchEvent, type NextRequest } from 'next/server'
import { getApiBaseUrl } from '@/lib/api/client'
import { MAINTENANCE_HTML, staysOpenDuringMaintenance } from '@/lib/maintenance'

// Maintenance mode: while the switch in the admin panel is on, every page of the shop is answered
// with the "under maintenance" page and nothing else. The switch is read from the API and
// remembered for a few seconds, so turning it on or off shows on the site within about 15 seconds.

const REMEMBER_MS = 10_000
const LOOKUP_TIMEOUT_MS = 2500

let known: { enabled: boolean; checkedAt: number } | null = null
let lookup: Promise<boolean> | null = null

async function readSwitch(): Promise<boolean> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), LOOKUP_TIMEOUT_MS)
  try {
    const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || 'https://a1tex.in').replace(/\/$/, '')
    const response = await fetch(`${getApiBaseUrl()}/storefront/maintenance`, {
      cache: 'no-store',
      signal: controller.signal,
      headers: { Referer: `${siteUrl}/` },
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = await response.json()
    known = { enabled: data?.enabled === true, checkedAt: Date.now() }
  } catch {
    // The API did not answer: keep the last known answer (open, if there is none yet) and ask again
    // later. A slow or restarting API must not close the shop by itself.
    known = { enabled: known?.enabled ?? false, checkedAt: Date.now() }
  } finally {
    clearTimeout(timer)
  }
  return known.enabled
}

function refresh(): Promise<boolean> {
  if (!lookup) lookup = readSwitch().finally(() => { lookup = null })
  return lookup
}

export async function middleware(request: NextRequest, event: NextFetchEvent) {
  if (staysOpenDuringMaintenance(request.nextUrl.pathname)) return NextResponse.next()

  let enabled: boolean
  if (!known) {
    enabled = await refresh() // first visitor after a restart waits for the answer
  } else {
    enabled = known.enabled
    // Older than a few seconds: answer with what is known and look it up again in the background.
    if (Date.now() - known.checkedAt > REMEMBER_MS) event.waitUntil(refresh())
  }
  if (!enabled) return NextResponse.next()

  // 503 with Retry-After tells search engines the pages are only away for a while, so they keep
  // their place in the results instead of being replaced by this notice.
  return new NextResponse(MAINTENANCE_HTML, {
    status: 503,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Retry-After': '3600',
    },
  })
}

export const config = {
  // Next's own build files never need the check.
  matcher: ['/((?!_next/static|_next/image).*)'],
}
