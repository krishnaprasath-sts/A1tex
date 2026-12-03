import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { MAINTENANCE_HTML, staysOpenDuringMaintenance } from '../../lib/maintenance'

describe('staysOpenDuringMaintenance', () => {
  it('closes every page of the shop', () => {
    for (const path of ['/', '/shop', '/collections/silk-sarees', '/products/soft-silk-saree', '/cart', '/checkout', '/account/orders', '/order-confirmation', '/track-order', '/login']) {
      assert.equal(staysOpenDuringMaintenance(path), false, path)
    }
  })

  it('closes a product whose address has a dot in it', () => {
    assert.equal(staysOpenDuringMaintenance('/products/cotton-saree-5.5m'), false)
    assert.equal(staysOpenDuringMaintenance('/products/saree-v2.0'), false)
  })

  it('keeps files, Next assets, API calls and the admin short links working', () => {
    for (const path of ['/a1-tex-logo-transparent.png', '/favicon.ico', '/robots.txt', '/sitemap.xml', '/_next/static/chunks/main.js',
      '/api/webhook/razorpay', '/api/storefront/maintenance', '/uploads/abc.jpg', '/admin', '/panel', '/dashboard']) {
      assert.equal(staysOpenDuringMaintenance(path), true, path)
    }
  })
})

describe('MAINTENANCE_HTML', () => {
  it('says the website is under maintenance and links to no other page of the shop', () => {
    assert.match(MAINTENANCE_HTML, /Website Under Maintenance/)
    assert.doesNotMatch(MAINTENANCE_HTML, /<a\s/i)
    assert.doesNotMatch(MAINTENANCE_HTML, /<script/i)
  })
})
