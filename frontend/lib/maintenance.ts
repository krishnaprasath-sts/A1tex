// The "under maintenance" page and the rule for which addresses it replaces. Used by middleware.ts.
// The switch itself lives in the admin panel (Website Maintenance) and is read from the API.

const STATIC_FILE = /\.(?:png|jpe?g|webp|avif|gif|svg|ico|css|js|mjs|map|txt|xml|json|webmanifest|woff2?|ttf|otf|mp4|webm|pdf)$/i

/**
 * Addresses that keep working while the shop is closed: files (the logo on the maintenance page,
 * robots.txt, the sitemap), Next's own assets, calls passed on to the API (payment confirmations
 * must still arrive), and the short links that send staff to the admin panel.
 */
export function staysOpenDuringMaintenance(pathname: string): boolean {
  if (pathname.startsWith('/_next/') || pathname.startsWith('/api/') || pathname.startsWith('/uploads/')) return true
  if (pathname === '/admin' || pathname === '/panel' || pathname === '/dashboard') return true
  return STATIC_FILE.test(pathname)
}

/** The whole page a visitor sees while maintenance mode is on. It loads nothing from the shop except the logo. */
export const MAINTENANCE_HTML = `<!DOCTYPE html>
<html lang="en-IN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="60">
<title>A1 TEX | Website Under Maintenance</title>
<link rel="icon" href="/favicon.ico">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;700&display=swap">
<style>
  *, *::before, *::after { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body {
    display: flex; align-items: center; justify-content: center;
    padding: 24px;
    font-family: 'DM Sans', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
    color: #0F172A;
    background: #FAFAFC;
    -webkit-font-smoothing: antialiased;
  }
  main { width: 100%; max-width: 520px; text-align: center; }
  .logo { display: block; width: 190px; height: auto; margin: 0 auto 36px; }
  .rule { width: 56px; height: 4px; margin: 0 auto 28px; border-radius: 2px; background: #FCB900; }
  h1 { margin: 0 0 16px; font-size: 30px; line-height: 1.2; font-weight: 700; letter-spacing: -0.02em; text-wrap: balance; }
  p { margin: 0; font-size: 16px; line-height: 1.65; color: #475569; text-wrap: pretty; }
  @media (min-width: 640px) {
    .logo { width: 230px; margin-bottom: 44px; }
    h1 { font-size: 38px; }
    p { font-size: 17px; }
  }
</style>
</head>
<body>
<main>
  <img class="logo" src="/a1-tex-logo-transparent.png" alt="A1 TEX" width="667" height="160">
  <div class="rule" aria-hidden="true"></div>
  <h1>Website Under Maintenance</h1>
  <p>We are making a few improvements and will be back shortly. Thank you for your patience.</p>
</main>
</body>
</html>
`
