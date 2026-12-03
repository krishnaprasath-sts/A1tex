/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  compress: true,
  poweredByHeader: false,
  swcMinify: true,
  images: {
    formats: ['image/avif', 'image/webp'],
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
      },
    ],
  },
  // Photos, icons, fonts and the intro video in public/ were sent with "max-age=0", so every visit
  // asked the server about each of them again. They are kept for 30 days now; a picture that has to
  // change sooner should be uploaded under a new file name. API and uploaded photos set their own.
  async headers() {
    return [
      {
        source: '/:file((?!api/|uploads/|_next/).*\\.(?:png|jpe?g|webp|avif|gif|svg|ico|woff2?|ttf|otf|mp4|webm))',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=2592000' }],
      },
    ]
  },
  async redirects() {
    const adminUrl = process.env.NEXT_PUBLIC_ADMIN_URL || 'http://localhost:5173'
    return [
      {
        source: '/admin',
        destination: adminUrl,
        permanent: false,
      },
      {
        source: '/panel',
        destination: adminUrl,
        permanent: false,
      },
      {
        source: '/dashboard',
        destination: adminUrl,
        permanent: false,
      },
    ]
  },
  async rewrites() {
    const apiUrl = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:5005'
    const base = apiUrl.replace(/\/api$/, '') || 'http://localhost:5005'
    return [
      {
        source: '/api/:path*',
        destination: `${base}/api/:path*`,
      },
      {
        source: '/uploads/:path*',
        destination: `${base}/uploads/:path*`,
      },
    ]
  },
}

module.exports = nextConfig
