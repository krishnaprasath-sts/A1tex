import { Router } from 'express'
import multer from 'multer'
import path from 'node:path'
import crypto from 'node:crypto'
import { Op } from 'sequelize'
import { optionalCustomerAuth, requireCustomerAuth } from '../../middleware/auth.js'
import { asyncHandler, AppError } from '../../utils/http.js'

import * as navigationController from './controllers/navigation.controller.js'
import * as catalogController from './controllers/catalog.controller.js'
import * as orderController from './controllers/order.controller.js'
import * as reviewController from './controllers/review.controller.js'
import { getShippingCharge } from './controllers/shipping-charge.controller.js'
import { getMaintenanceMode, refuseDuringMaintenance } from '../admin/controllers/maintenance.controller.js'

const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads')

const storage = multer.diskStorage({
  destination: UPLOADS_DIR,
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname) || '.jpg'
    const hash = crypto.randomBytes(12).toString('hex')
    cb(null, `${hash}${ext}`)
  },
})

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp']
    if (allowed.includes(file.mimetype)) {
      cb(null, true)
    } else {
      cb(new AppError(422, 'Only JPEG, PNG, and WebP images are allowed.'))
    }
  },
})

const router = Router()

/* ── Navigation Routes ─── */
router.get('/nav-menu', asyncHandler(navigationController.getNavMenu))
router.get('/announcement-bar', asyncHandler(navigationController.getAnnouncementBar))
router.get('/marquee-messages', asyncHandler(navigationController.getMarqueeMessages))
router.get('/navigation', asyncHandler(navigationController.getNavigation))

/* ── Catalog / Content Routes ─── */
router.get('/categories', asyncHandler(catalogController.getCategories))
router.get('/sitemap', asyncHandler(catalogController.getSitemapEntries))
router.get('/categories/by-slug/:slug', asyncHandler(catalogController.getCategoryBySlug))
router.get('/banners', asyncHandler(catalogController.getBanners))
router.get('/products', asyncHandler(catalogController.getProducts))
router.get('/products/:id/related', asyncHandler(catalogController.getRelatedProducts))
router.get('/products/:slug', asyncHandler(catalogController.getProductBySlug))
router.get('/search', asyncHandler(catalogController.search))
router.get('/home', asyncHandler(catalogController.getHome))
router.get('/shipping-config', asyncHandler(catalogController.getShippingConfiguration))
router.get('/guest-discount-popup', asyncHandler(catalogController.getGuestDiscountPopupConfiguration))

/* ── Order / Payment / Shipping Routes ─── */
router.get('/maintenance', asyncHandler(getMaintenanceMode))
router.post('/orders', asyncHandler(refuseDuringMaintenance), optionalCustomerAuth, asyncHandler(orderController.createOrder))
router.get('/orders', requireCustomerAuth, asyncHandler(orderController.getOrders))
router.get('/orders/auto-discount', optionalCustomerAuth, asyncHandler(orderController.getAutoDiscount))
router.get('/orders/track', asyncHandler(orderController.trackOrder))
router.get('/orders/:id', optionalCustomerAuth, asyncHandler(orderController.getOrderById))
/* ── Pincode Lookup Route (India Post API Proxy) ─── */
const pincodeCache = new Map<string, { data: any; ts: number }>()
const PINCODE_CACHE_TTL = 1000 * 60 * 60 // 1 hour

router.get('/pincode/:pincode', asyncHandler(async (req, res) => {
  const pin = req.params.pincode?.trim()
  if (!pin || !/^\d{6}$/.test(pin)) {
    throw new AppError(400, 'Invalid pincode. Must be 6 digits.')
  }

  // Check cache first
  const cached = pincodeCache.get(pin)
  if (cached && Date.now() - cached.ts < PINCODE_CACHE_TTL) {
    return res.json(cached.data)
  }

  try {
    const resp = await fetch(`https://api.postalpincode.in/pincode/${pin}`)
    const json = await resp.json() as any[]
    if (json?.[0]?.Status === 'Success' && json[0].PostOffice?.length > 0) {
      const po = json[0].PostOffice[0]
      const result = {
        isValid: true,
        city: po.Block !== 'NA' ? po.Block : po.Name,
        district: po.District,
        state: po.State,
        country: po.Country,
      }
      pincodeCache.set(pin, { data: result, ts: Date.now() })
      return res.json(result)
    }
    const notFound = { isValid: false, city: '', district: '', state: '', country: '' }
    pincodeCache.set(pin, { data: notFound, ts: Date.now() })
    res.json(notFound)
  } catch (err: any) {
    console.error('[Pincode] India Post API failed:', err?.message)
    res.json({ isValid: false, city: '', district: '', state: '', country: '' })
  }
}))

router.get('/shipping-charge', asyncHandler(getShippingCharge))
router.post('/orders/calculate-shipping', asyncHandler(orderController.calculateShipping))
router.post('/orders/validate-coupon', optionalCustomerAuth, asyncHandler(orderController.validateCoupon))
router.post('/orders/create-razorpay-order', asyncHandler(refuseDuringMaintenance), optionalCustomerAuth, asyncHandler(orderController.createRazorpayOrder))
router.post('/orders/verify-payment', optionalCustomerAuth, asyncHandler(orderController.verifyPayment))
router.post('/orders/:id/confirm-cod', optionalCustomerAuth, asyncHandler(orderController.confirmCodOrder))

/* ── Review Routes ─── */
router.get('/products/:slug/reviews', asyncHandler(reviewController.getProductReviews))
router.get('/products/:productId/can-review', requireCustomerAuth, asyncHandler(reviewController.canReviewProduct))
router.post('/products/:productId/reviews', requireCustomerAuth, upload.array('images', 5), asyncHandler(reviewController.createProductReview))

/* ── Unsubscribe Routes ─── */
router.post('/unsubscribe', asyncHandler(async (req, res) => {
  const { email } = req.body
  if (!email || typeof email !== 'string') {
    throw new AppError(400, 'Email is required.')
  }
  const { Customer } = await import('../../models/index.js')
  const customer = await Customer.findOne({ where: { email } })
  if (customer) {
    await customer.update({ status: 'inactive' })
  }
  res.json({ message: 'You have been unsubscribed from marketing emails.' })
}))

/* ── Back-in-Stock Notification Routes ─── */
router.post('/stock-notify', optionalCustomerAuth, asyncHandler(async (req, res) => {
  const productId = Number(req.body?.productId)
  const variantId = req.body?.variantId != null && req.body.variantId !== '' ? Number(req.body.variantId) : null
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : ''
  const phoneDigits = typeof req.body?.phone === 'string' ? req.body.phone.replace(/\D/g, '') : ''
  const customerName = typeof req.body?.customerName === 'string' ? req.body.customerName.trim().slice(0, 140) : ''

  if (!Number.isInteger(productId) || productId <= 0) {
    throw new AppError(400, 'This product is not available for notifications.')
  }
  if (variantId !== null && (!Number.isInteger(variantId) || variantId <= 0)) {
    throw new AppError(400, 'Invalid product variant.')
  }
  if (!email || email.length > 190 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AppError(400, 'Please enter a valid email address.')
  }
  if (phoneDigits && phoneDigits.length !== 10) {
    throw new AppError(400, 'Please enter a valid 10-digit phone number.')
  }

  const { Product, ProductVariant, StockNotification } = await import('../../models/index.js')
  const product = await Product.findByPk(productId, { attributes: ['id'] })
  if (!product) throw new AppError(404, 'Product not found.')

  let resolvedVariantId: number | null = null
  if (variantId !== null) {
    const variant = await ProductVariant.findOne({ where: { id: variantId, productId }, attributes: ['id'] })
    if (variant) resolvedVariantId = variantId
  }

  // One open request per email per variant — tapping Notify Me again just
  // refreshes the contact details instead of queuing a second email.
  const existing = await StockNotification.findOne({
    where: { productId, variantId: resolvedVariantId, email, notifiedAt: null },
  })
  if (existing) {
    await existing.update({
      ...(phoneDigits ? { phone: phoneDigits } : {}),
      ...(customerName ? { customerName } : {}),
    })
  } else {
    await StockNotification.create({
      productId,
      variantId: resolvedVariantId,
      email,
      phone: phoneDigits || null,
      customerName: customerName || null,
    })
  }

  res.json({ success: true, message: 'We will notify you once this product is back in stock.' })
}))

/* ── Contact Enquiry Routes ─── */
router.post('/contact-enquiries', asyncHandler(async (req, res) => {
  const { name, email, phonenumber, message } = req.body
  if (!name || typeof name !== 'string' || name.trim().length === 0) {
    throw new AppError(400, 'Name is required.')
  }
  if (!email || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AppError(400, 'A valid email is required.')
  }
  if (!phonenumber || typeof phonenumber !== 'string' || phonenumber.trim().length < 10) {
    throw new AppError(400, 'A valid phone number is required.')
  }
  if (!message || typeof message !== 'string' || message.trim().length < 5) {
    throw new AppError(400, 'Message must be at least 5 characters long.')
  }

  const { ContactEnquiry } = await import('../../models/index.js')
  await ContactEnquiry.create({
    name: name.trim(),
    email: email.trim(),
    phonenumber: phonenumber.trim(),
    message: message.trim(),
  })

  try {
    const { sendContactNotificationEmail } = await import('../../services/email.service.js')
    await sendContactNotificationEmail({
      name: name.trim(),
      email: email.trim(),
      phonenumber: phonenumber.trim(),
      message: message.trim(),
    })
  } catch (err) {
    console.error('[Contact] Failed to send email:', err)
  }

  res.json({ success: true, message: 'Your enquiry has been submitted successfully.' })
}))

/* ── Available Coupons ─── */
router.get('/available-coupons', optionalCustomerAuth, asyncHandler(async (req, res) => {
  // Coupons are a registered-customer perk — guests get an empty list rather
  // than seeing codes/values they aren't eligible to use.
  if (!(req as any).auth) {
    return res.json({ coupons: [] })
  }

  const { Coupon, CouponCustomer } = await import('../../models/index.js')
  const now = new Date()
  const coupons = await Coupon.findAll({
    where: {
      active: true,
      [Op.and]: [
        {
          [Op.or]: [
            { startsAt: null },
            { startsAt: { [Op.lte]: now } },
          ],
        },
        {
          [Op.or]: [
            { expiresAt: null },
            { expiresAt: { [Op.gte]: now } },
          ],
        },
      ],
    },
    attributes: ['id', 'code', 'type', 'value', 'minCartValue', 'maxDiscount', 'description', 'expiresAt'],
    order: [['id', 'DESC']],
  })

  // Drop coupons restricted to specific customers unless the current customer is one of them.
  const restrictions = await CouponCustomer.findAll({ attributes: ['couponId', 'customerId'] })
  const restrictedCouponIds = new Set(restrictions.map((r: any) => r.get('couponId')))
  const customerId = (req as any).auth.sub
  const eligibleRestrictedCouponIds = new Set(
    restrictions.filter((r: any) => r.get('customerId') === customerId).map((r: any) => r.get('couponId')),
  )
  const visibleCoupons = coupons.filter((c: any) => {
    const id = c.get('id')
    return !restrictedCouponIds.has(id) || eligibleRestrictedCouponIds.has(id)
  })

  res.json({ coupons: visibleCoupons })
}))

export default router
