import { Request, Response } from 'express'
import path from 'node:path'
import fs from 'node:fs'
import { Op } from 'sequelize'
import { z } from 'zod'
import ExcelJS from 'exceljs'
import {
  Category,
  Product,
  ProductVariant,
  VariantImage,
  ProductImage,
  Order,
  OrderItem,
} from '../../../models/index.js'
import { sequelize } from '../../../database/sequelize.js'
import { writeAuditLog } from '../../../services/audit.service.js'
import { AppError } from '../../../utils/http.js'
import { slugify } from '../../../utils/slug.js'
import {
  DIMENSION_RULES,
  validateImageDimensions,
  optimizeImage,
  cleanupFile,
  filePathFromUrl,
} from '../../../services/image.service.js'
import { UPLOADS_DIR } from './upload.controller.js'
import { adminId, paginationSchema } from './utils.js'
import { notifyBackInStockAsync } from '../../../services/stock-notify.service.js'

function generateSku(): string {
  const ts = Date.now().toString(36).toUpperCase().slice(-5)
  const rand = Math.random().toString(36).substring(2, 7).toUpperCase()
  return `A1-${ts}${rand}`
}

// ─── Validation Schemas ─────────────────────────────────────────
export const productCreateSchema = z.object({
  code: z.union([z.string().max(80), z.null()]).optional(),
  name: z.string().min(3, 'Product name must be at least 3 characters.').max(180, 'Product name cannot exceed 180 characters.'),
  slug: z.string().max(220).optional().default(''),
  type: z.union([z.string().max(180), z.null()]).optional(),
  description: z.union([z.string(), z.null()]).optional(),
  categoryId: z.union([z.number().int().positive(), z.null()]).optional(),
  subCategoryId: z.union([z.number().int().positive(), z.null()]).optional(),
  price: z.number().min(0, 'Price cannot be negative.').optional(),
  originalPrice: z.union([z.number().min(0, 'Original price cannot be negative.'), z.null()]).optional(),
  stockQty: z.number().int().min(0, 'Stock quantity cannot be negative.').optional().default(0),
  enableBackInStockNotify: z.boolean().optional().default(false),
  imageUrl: z.union([z.string().max(255), z.null()]).optional(),
  tag: z.union([z.string().max(80), z.null()]).optional(),
  color: z.union([z.string().max(140), z.null()]).optional(),
  gender: z.union([z.enum(['kids', 'women', 'men', 'unisex']), z.null()]).optional(),
  ageGroup: z.union([z.string().max(20), z.null()]).optional(),
  hasVariants: z.boolean().optional().default(false),
  status: z.enum(['draft', 'active', 'archived', 'inactive'], { message: 'Status must be draft, active, archived, or inactive.' }).optional().default('active'),
  featured: z.boolean().optional().default(false),
  isNew: z.boolean().optional().default(false),
  isBestSeller: z.boolean().optional().default(false),
  isPrebooking: z.boolean().optional().default(false),
  prebookingDispatchDate: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.null()]).optional(),
  /** Dispatch lead time in days from the order date (1–365). */
  prebookingDispatchDays: z.union([z.number().int().min(1).max(365), z.null()]).optional(),
  prebookingNote: z.union([z.string().max(255), z.null()]).optional(),
  sortOrder: z.number().int().min(0, 'Sort order must be 0 or greater.').optional().default(0),
  gstRate: z.union([z.number().min(0).max(100), z.null()]).optional().default(5.00),
  weightKg: z.union([z.number().min(0), z.null()]).optional(),
  lengthCm: z.union([z.number().min(0), z.null()]).optional(),
  breadthCm: z.union([z.number().min(0), z.null()]).optional(),
  heightCm: z.union([z.number().min(0), z.null()]).optional(),
  metaTitle: z.union([z.string().max(255), z.null()]).optional(),
  metaDescription: z.union([z.string(), z.null()]).optional(),
  metadata: z.any().optional(),
  // First variant fields (used by createProduct to create the default variant)
  variantType: z.enum(['color', 'size']).optional().default('color'),
  variantLabel: z.string().max(120).optional().default('Default'),
  colorName: z.union([z.string().min(1, 'Color name must be at least 1 character.').max(80, 'Color name cannot exceed 80 characters.'), z.null()]).optional(),
  colorHex: z.union([z.string().regex(/^#[0-9A-Fa-f]{3,8}$/), z.null()]).optional(),
  size: z.union([z.string().max(40), z.null()]).optional(),
  // Multi-size create: one variant per size (same color / price / image). Stock per size optional.
  sizes: z.union([z.array(z.string().trim().min(1).max(40)).max(12), z.null()]).optional(),
  sizeStock: z.union([z.record(z.string(), z.number().int().min(0)), z.null()]).optional(),
  sku: z.union([z.string().max(120), z.null()]).optional(),
  lowStockThreshold: z.number().int().min(0).optional().default(10),
  variantImageUrl: z.union([z.string().max(255), z.null()]).optional(),
  variantImages: z.array(z.string().max(255)).optional().default([]),
})

export const variantCreateSchema = z.object({
  variantType: z.enum(['color', 'size']).optional().default('color'),
  label: z.union([z.string().max(120), z.null()]).optional(),
  colorName: z.union([z.string().min(1, 'Color name must be at least 1 character.').max(80, 'Color name cannot exceed 80 characters.'), z.null()]).optional(),
  colorHex: z.union([z.string().regex(/^#[0-9A-Fa-f]{3,8}$/), z.null()]).optional(),
  size: z.union([z.string().max(40), z.null()]).optional(),
  // Multi-size create: one variant per size (same color / price / image). Stock per size optional.
  sizes: z.union([z.array(z.string().trim().min(1).max(40)).max(12), z.null()]).optional(),
  sizeStock: z.union([z.record(z.string(), z.number().int().min(0)), z.null()]).optional(),
  sku: z.union([z.string().max(120), z.null()]).optional(),
  price: z.union([z.number().min(0, 'Price cannot be negative.'), z.null()]).optional(),
  originalPrice: z.union([z.number().min(0, 'Original price cannot be negative.'), z.null()]).optional(),
  stockQty: z.number().int().min(0, 'Stock cannot be negative.').optional().default(0),
  imageUrl: z.union([z.string().max(255), z.null()]).optional(),
  isDefault: z.boolean().optional().default(false),
  status: z.enum(['active', 'inactive']).optional().default('active'),
  sortOrder: z.number().int().min(0).optional().default(0),
  lowStockThreshold: z.number().int().min(0).optional().default(10),
  gstRate: z.union([z.number().min(0).max(100), z.null()]).optional().default(5.00),
}).superRefine((data, ctx) => {
  if (data.colorName && !data.colorHex) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['colorHex'], message: 'Color hex is required when a color is set.' })
  }
  if (data.price != null && data.originalPrice != null && data.originalPrice < data.price) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['originalPrice'], message: 'Original price must be greater than or equal to selling price.' })
  }
})

export const stockBatchSchema = z.object({
  updates: z.array(z.object({
    variantId: z.number().int().positive(),
    stockQty: z.number().int().min(0),
    lowStockThreshold: z.union([z.number().int().min(0), z.null()]).optional(),

  })).min(1).max(50),
})

export const stockAdjustSchema = z.object({
  variantId: z.number().int().positive(),
  delta: z.number().int('Delta must be a whole number.'),
  reason: z.string().min(3, 'Reason is required (min 3 characters).'),
  reference: z.union([z.string().max(120), z.null()]).optional(),
})

export const updateProductStock = async (productId: number, options?: { transaction?: any }) => {
  const stock = await ProductVariant.sum('stockQty', {
    where: { productId, status: 'active' },
    ...options,
  })
  const hasVariants = (await ProductVariant.count({ where: { productId, status: 'active' }, ...options })) > 0

  const defaultVar =
    (await ProductVariant.findOne({
      where: { productId, status: 'active', isDefault: true },
      ...options,
    })) ||
    (await ProductVariant.findOne({
      where: { productId, status: 'active' },
      order: [['sortOrder', 'ASC'], ['id', 'ASC']],
      ...options,
    }))

  const updateData: any = { stockQty: stock || 0, hasVariants }
  if (defaultVar && defaultVar.getDataValue('price') != null) {
    updateData.price = Number(defaultVar.getDataValue('price'))
    updateData.originalPrice = defaultVar.getDataValue('originalPrice') != null ? Number(defaultVar.getDataValue('originalPrice')) : null
  }

  await Product.update(
    updateData,
    { where: { id: productId }, ...options }
  )
}

function normalizeVariantPart(value: unknown) {
  return String(value ?? '').trim().toLowerCase()
}

/**
 * Resolve the list of sizes to create from a create payload.
 * `sizes[]` (multi-select) wins over the legacy single `size`. Duplicates are removed
 * case-insensitively while preserving the first spelling. Returns [null] when no size given.
 */
function resolveSizeList(body: { size?: string | null; sizes?: string[] | null }): Array<string | null> {
  const raw: Array<string | null> = Array.isArray(body.sizes) && body.sizes.length > 0 ? body.sizes : [body.size ?? null]
  const seen = new Set<string>()
  const out: Array<string | null> = []
  for (const item of raw) {
    const trimmed = item == null ? '' : String(item).trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(trimmed)
  }
  return out.length > 0 ? out : [null]
}

function stockForSize(body: { stockQty?: number; sizeStock?: Record<string, number> | null }, size: string | null): number {
  if (size && body.sizeStock && typeof body.sizeStock === 'object') {
    const direct = body.sizeStock[size]
    if (typeof direct === 'number' && Number.isFinite(direct)) return Math.max(0, Math.floor(direct))
    const key = Object.keys(body.sizeStock).find(k => k.trim().toLowerCase() === size.toLowerCase())
    if (key != null && Number.isFinite(body.sizeStock[key])) return Math.max(0, Math.floor(body.sizeStock[key]))
  }
  return Math.max(0, Math.floor(Number(body.stockQty ?? 0)) || 0)
}

function skuForSize(baseSku: string | null | undefined, size: string | null, multi: boolean): string | null {
  const base = String(baseSku ?? '').trim()
  if (!base) return null
  if (!multi || !size) return base
  const suffix = size.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return `${base}-${suffix}`.slice(0, 120)
}

async function assertUniqueVariantCombination(productId: number, body: { colorName?: string | null; size?: string | null }, excludeVariantId?: number) {
  const siblings = await ProductVariant.findAll({ where: { productId } })
  const nextColor = normalizeVariantPart(body.colorName)
  const nextSize = normalizeVariantPart(body.size)
  const duplicate = siblings.some((variant: any) => {
    if (excludeVariantId && Number(variant.getDataValue('id')) === excludeVariantId) return false
    if (normalizeVariantPart(variant.getDataValue('colorName')) !== nextColor) return false
    const existingSize = normalizeVariantPart(variant.getDataValue('size'))
    return nextSize && nextSize === existingSize
  })

  if (duplicate) {
    throw new AppError(422, 'A variant with the same color and size already exists for this product.')
  }
}

export const getProductVariants = async (req: Request, res: Response) => {
  const variants = await ProductVariant.findAll({
    where: { productId: Number(req.params.productId) },
    include: [{ model: VariantImage, as: 'images', order: [['sortOrder', 'ASC']] }],
    order: [['sortOrder', 'ASC'], ['id', 'ASC']],
  })
  res.json({ items: variants })
}

export const createProductVariant = async (req: Request, res: Response) => {
  const productId = Number(req.params.productId)
  const product = await Product.findByPk(productId)
  if (!product) throw new AppError(404, 'Product not found')

  const body = variantCreateSchema.parse(req.body)
  const sizeList = resolveSizeList(body)
  const multi = sizeList.length > 1

  const count = await ProductVariant.count({ where: { productId } })
  if (count + sizeList.length > 12) {
    throw new AppError(422, `Maximum 12 variants allowed per product (existing ${count}, trying to add ${sizeList.length}).`)
  }

  for (const size of sizeList) {
    await assertUniqueVariantCombination(productId, { colorName: body.colorName, size })
  }

  const created = await sequelize.transaction(async (t) => {
    const skus = sizeList.map(size => skuForSize(body.sku, size, multi))
    for (const sku of skus) {
      if (!sku) continue
      const existing = await ProductVariant.findOne({ where: { sku }, transaction: t })
      if (existing) throw new AppError(422, `SKU "${sku}" already exists`)
    }

    const shouldBeDefault = count === 0 || body.isDefault
    if (shouldBeDefault) {
      await ProductVariant.update({ isDefault: false }, { where: { productId }, transaction: t })
    }

    const variants: any[] = []
    for (let i = 0; i < sizeList.length; i++) {
      const size = sizeList[i]
      const variantLabel = body.label && !multi
        ? body.label
        : [String(body.colorName || '').trim(), String(size || '').trim()].filter(Boolean).join(' / ') || 'Default'
      const variant = await ProductVariant.create({
        productId,
        variantType: body.variantType,
        label: variantLabel,
        colorName: body.colorName,
        colorHex: body.colorHex,
        size,
        sizes: null,
        sku: skus[i] || generateSku(),
        price: body.price,
        originalPrice: body.originalPrice,
        stockQty: stockForSize(body, size),
        sizeStock: null,
        lowStockThreshold: body.lowStockThreshold,
        gstRate: typeof body.gstRate === 'number' ? body.gstRate : 5.00,
        imageUrl: body.imageUrl,
        isDefault: shouldBeDefault && i === 0,
        status: body.status,
        sortOrder: (body.sortOrder || 0) + i,
      }, { transaction: t })
      variants.push(variant)
    }

    await updateProductStock(productId, { transaction: t })

    return variants
  })

  await writeAuditLog({
    adminId: adminId(req),
    action: 'CREATE',
    entity: 'product_variant',
    entityId: created.map(v => String(v.getDataValue('id'))).join(','),
    details: body
  })

  res.status(201).json({ item: created[0], items: created })
}

export const getProductVariantById = async (req: Request, res: Response) => {
  const variant = await ProductVariant.findOne({
    where: { id: Number(req.params.variantId), productId: Number(req.params.productId) },
    include: [{ model: VariantImage, as: 'images', order: [['sortOrder', 'ASC']] }],
  })
  if (!variant) throw new AppError(404, 'Variant not found')
  res.json({ item: variant })
}

export const updateProductVariant = async (req: Request, res: Response) => {
  const productId = Number(req.params.productId)
  const variantId = Number(req.params.variantId)

  const variant = await ProductVariant.findOne({ where: { id: variantId, productId } })
  if (!variant) throw new AppError(404, 'Variant not found')

  const body = variantCreateSchema.parse(req.body)
  await assertUniqueVariantCombination(productId, body, variantId)
  const stockBeforeUpdate = Number(variant.getDataValue('stockQty') ?? 0)

  await sequelize.transaction(async (t) => {
    if (body.sku && body.sku !== variant.getDataValue('sku')) {
      const existing = await ProductVariant.findOne({ where: { sku: body.sku }, transaction: t })
      if (existing) throw new AppError(422, 'SKU already exists')
    }

    if (body.isDefault && !variant.getDataValue('isDefault')) {
      await ProductVariant.update({ isDefault: false }, { where: { productId }, transaction: t })
    }

    await variant.update({
      variantType: body.variantType,
      label: body.label,
      colorName: body.colorName,
      colorHex: body.colorHex,
      size: body.size || null,
      sizes: null,
      sku: body.sku,
      price: body.price,
      originalPrice: body.originalPrice,
      stockQty: body.stockQty,
      sizeStock: null,
      lowStockThreshold: body.lowStockThreshold,
      gstRate: body.gstRate,
      imageUrl: body.imageUrl,
      isDefault: body.isDefault,
      status: body.status,
      sortOrder: body.sortOrder,
    }, { transaction: t })

    await updateProductStock(productId, { transaction: t })
  })

  await writeAuditLog({
    adminId: adminId(req),
    action: 'UPDATE',
    entity: 'product_variant',
    entityId: String(variantId),
    details: body
  })

  if (stockBeforeUpdate <= 0 && Number(body.stockQty) > 0) {
    notifyBackInStockAsync(productId, variantId)
  }

  res.json({ item: variant })
}

export const deleteProductVariant = async (req: Request, res: Response) => {
  const productId = Number(req.params.productId)
  const variantId = Number(req.params.variantId)

  const variant = await ProductVariant.findOne({ where: { id: variantId, productId } })
  if (!variant) throw new AppError(404, 'Variant not found')

  // Clean up images - only if not referenced in any orders
  const mainImage = variant.getDataValue('imageUrl') as string | null
  if (mainImage) {
    const refCount = await OrderItem.count({ where: { imageUrl: mainImage } })
    if (refCount === 0) {
      const p = filePathFromUrl(mainImage, UPLOADS_DIR)
      if (p) cleanupFile(p)
    }
  }
  
  const images = await VariantImage.findAll({ where: { variantId } }) as any[]
  for (const img of images) {
    if (img.imageUrl) {
      const refCount = await OrderItem.count({ where: { imageUrl: img.imageUrl } })
      if (refCount === 0) {
        const p = filePathFromUrl(img.imageUrl, UPLOADS_DIR)
        if (p) cleanupFile(p)
      }
    }
  }

  await sequelize.transaction(async (t) => {
    await VariantImage.destroy({ where: { variantId }, transaction: t })
    await variant.destroy({ transaction: t })
    await updateProductStock(productId, { transaction: t })

    // Enforce at least one default variant if there are remaining active variants
    const remaining = await ProductVariant.count({ where: { productId, status: 'active' }, transaction: t })
    if (remaining > 0 && variant.getDataValue('isDefault')) {
      const firstRemaining = await ProductVariant.findOne({ where: { productId, status: 'active' }, order: [['sortOrder', 'ASC']], transaction: t })
      if (firstRemaining) await firstRemaining.update({ isDefault: true }, { transaction: t })
    }
  })

  await writeAuditLog({
    adminId: adminId(req),
    action: 'DELETE',
    entity: 'product_variant',
    entityId: String(variantId)
  })

  res.json({ ok: true })
}

export const setVariantDefault = async (req: Request, res: Response) => {
  const productId = Number(req.params.productId)
  const variantId = Number(req.params.variantId)

  const variant = await ProductVariant.findOne({ where: { id: variantId, productId } })
  if (!variant) throw new AppError(404, 'Variant not found')

  await ProductVariant.update({ isDefault: false }, { where: { productId } })
  await variant.update({ isDefault: true })
  await updateProductStock(productId)

  res.json({ ok: true })
}

export const uploadVariantImage = async (req: Request, res: Response) => {
  const variantId = Number(req.params.variantId)
  if (!req.file) throw new AppError(422, 'File is required')

  const count = await VariantImage.count({ where: { variantId } })
  if (count >= 7) { // 1 main + 7 gallery = 8 total
    cleanupFile(req.file.path)
    throw new AppError(422, 'Maximum 7 gallery images allowed per variant')
  }

  const dimensionRuleKey = String(req.body.dimensionRule || req.query.dimensionRule || '').trim()
  const rule = dimensionRuleKey ? DIMENSION_RULES[dimensionRuleKey] : undefined
  let filePath = req.file.path
  let finalFilename = req.file.filename

  if (rule) {
    const validation = await validateImageDimensions(filePath, rule)
    if (!validation.valid) {
      cleanupFile(filePath)
      throw new AppError(422, validation.reason)
    }
    if (validation.dimensions.width > rule.maxWidth || validation.dimensions.height > rule.maxHeight) {
      try {
        const optimized = await optimizeImage(filePath, rule)
        cleanupFile(filePath)
        filePath = optimized.path
        finalFilename = path.basename(filePath)
      } catch {}
    }
  }

  const maxOrder = await VariantImage.max('sortOrder', { where: { variantId } }) as number | null
  const image = await VariantImage.create({
    variantId,
    imageUrl: `/uploads/${finalFilename}`,
    sortOrder: (maxOrder ?? -1) + 1,
  })

  // Auto-copy gallery image to same-color sibling variants
  try {
    const currentVariant = await ProductVariant.findByPk(variantId, { attributes: ['productId', 'colorName'] })
    if (currentVariant?.getDataValue('colorName')) {
      const siblings = await ProductVariant.findAll({
        where: {
          productId: currentVariant.getDataValue('productId'),
          colorName: currentVariant.getDataValue('colorName'),
          id: { [Op.ne]: variantId },
        },
        attributes: ['id'],
      })
      for (const sibling of siblings) {
        const siblingId = sibling.getDataValue('id') as number
        const siblingCount = await VariantImage.count({ where: { variantId: siblingId } })
        if (siblingCount >= 7) continue
        const siblingMaxOrder = await VariantImage.max('sortOrder', { where: { variantId: siblingId } }) as number | null
        await VariantImage.create({
          variantId: siblingId,
          imageUrl: `/uploads/${finalFilename}`,
          sortOrder: (siblingMaxOrder ?? -1) + 1,
        })
      }
    }
  } catch {
    // Sibling copy failure should not block the upload response
  }

  res.status(201).json({ file: image })
}

export const deleteVariantImage = async (req: Request, res: Response) => {
  const imageId = Number(req.params.imageId)
  const image = await VariantImage.findOne({ where: { id: imageId, variantId: Number(req.params.variantId) } }) as any
  if (!image) throw new AppError(404, 'Image not found')

  if (image.imageUrl) {
    const refCount = await OrderItem.count({ where: { imageUrl: image.imageUrl } })
    if (refCount === 0) {
      const p = filePathFromUrl(image.imageUrl, UPLOADS_DIR)
      if (p) cleanupFile(p)
    }
  }
  await image.destroy()
  res.json({ ok: true })
}

export const uploadVariantMainImage = async (req: Request, res: Response) => {
  const productId = Number(req.params.productId)
  const variantId = Number(req.params.variantId)

  const variant = await ProductVariant.findOne({ where: { id: variantId, productId } })
  if (!variant) throw new AppError(404, 'Variant not found')
  if (!req.file) throw new AppError(422, 'File is required')

  // Clean up old main image file - only if not referenced in any orders
  const oldImageUrl = variant.getDataValue('imageUrl') as string | null
  if (oldImageUrl) {
    const refCount = await OrderItem.count({ where: { imageUrl: oldImageUrl } })
    if (refCount === 0) {
      const oldPath = filePathFromUrl(oldImageUrl, UPLOADS_DIR)
      if (oldPath) cleanupFile(oldPath)
    }
  }

  // Validate and optimize using 'variant-main' rule
  const dimensionRuleKey = String(req.body.dimensionRule || req.query.dimensionRule || 'variant-main').trim()
  const rule = dimensionRuleKey ? DIMENSION_RULES[dimensionRuleKey] : undefined
  let filePath = req.file.path
  let finalFilename = req.file.filename

  if (rule) {
    const validation = await validateImageDimensions(filePath, rule)
    if (!validation.valid) {
      cleanupFile(filePath)
      throw new AppError(422, validation.reason)
    }
    if (validation.dimensions.width > rule.maxWidth || validation.dimensions.height > rule.maxHeight) {
      try {
        const optimized = await optimizeImage(filePath, rule)
        cleanupFile(filePath)
        filePath = optimized.path
        finalFilename = path.basename(filePath)
      } catch {}
    }
  }

  const imageUrl = `/uploads/${finalFilename}`
  await variant.update({ imageUrl })

  res.json({ imageUrl })
}

export const reorderVariantImages = async (req: Request, res: Response) => {
  const imageIds = z.array(z.number().int()).parse(req.body.imageIds)
  const variantId = Number(req.params.variantId)

  await Promise.all(
    imageIds.map((id, index) =>
      VariantImage.update({ sortOrder: index }, { where: { id, variantId } })
    )
  )

  res.json({ ok: true })
}

export const getAllVariants = async (req: Request, res: Response) => {
  const { page, perPage } = paginationSchema.parse(req.query)
  const productId = req.query.productId ? Number(req.query.productId) : undefined
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : ''

  const where: any = productId ? { productId } : {}

  if (search) {
    const rawSearch = search.trim()
    const lowerSearch = rawSearch.toLowerCase()
    const words = lowerSearch.split(/\s+/).filter(w => w.length > 0)

    // Helper to generate search variants (including sh/s phonetics)
    const getVariants = (str: string): string[] => {
      const set = new Set<string>()
      const s = str.toLowerCase().trim()
      if (!s) return []
      set.add(s)
      set.add(s.replace(/\s+/g, '-'))
      set.add(s.replace(/-/g, ' '))
      if (s.includes('sh')) {
        set.add(s.replace(/sh/g, 's'))
      } else if (s.includes('s')) {
        set.add(s.replace(/s/g, 'sh'))
      }
      return Array.from(set)
    }

    const allSearchVariants = getVariants(lowerSearch)

    // 1. Find matching categories & subcategories
    const catOrClauses: any[] = []
    for (const t of allSearchVariants) {
      catOrClauses.push(
        { name: { [Op.like]: `%${t}%` } },
        { slug: { [Op.like]: `%${t}%` } },
        { section: { [Op.like]: `%${t}%` } },
        { tag: { [Op.like]: `%${t}%` } }
      )
    }
    const matchingCategories = await Category.findAll({
      where: { [Op.or]: catOrClauses },
      attributes: ['id', 'parentId'],
      paranoid: false,
      raw: true,
    }) as any[]

    const catIdSet = new Set<number>()
    for (const c of matchingCategories) {
      if (c.id) catIdSet.add(Number(c.id))
      if (c.parentId) catIdSet.add(Number(c.parentId))
    }
    if (catIdSet.size > 0) {
      const childCats = await Category.findAll({
        where: { parentId: { [Op.in]: Array.from(catIdSet) } },
        attributes: ['id'],
        paranoid: false,
        raw: true,
      }) as any[]
      for (const cc of childCats) {
        if (cc.id) catIdSet.add(Number(cc.id))
      }
    }
    const matchedCategoryIds = Array.from(catIdSet)

    // 2. Find matching products (by code, name, type, category, tag, categoryId, subCategoryId)
    const productOrClauses: any[] = []
    for (const t of allSearchVariants) {
      productOrClauses.push(
        { name: { [Op.like]: `%${t}%` } },
        { code: { [Op.like]: `%${t}%` } },
        { type: { [Op.like]: `%${t}%` } },
        { slug: { [Op.like]: `%${t}%` } },
        { category: { [Op.like]: `%${t}%` } },
        { color: { [Op.like]: `%${t}%` } },
        { tag: { [Op.like]: `%${t}%` } },
        { description: { [Op.like]: `%${t}%` } }
      )
    }
    if (matchedCategoryIds.length > 0) {
      productOrClauses.push(
        { categoryId: { [Op.in]: matchedCategoryIds } },
        { subCategoryId: { [Op.in]: matchedCategoryIds } }
      )
    }
    if (/^\d+$/.test(rawSearch)) {
      productOrClauses.push({ id: Number(rawSearch) })
    }

    const matchingProducts = await Product.findAll({
      where: { [Op.or]: productOrClauses },
      attributes: ['id'],
      paranoid: false,
      raw: true,
    }) as any[]
    const productIdsFromSearch = Array.from(new Set(matchingProducts.map(p => p.id).filter(Boolean)))

    // 3. Match directly on ProductVariant fields: sku, label, color_name, size, variant_type
    const variantOrClauses: any[] = []
    for (const t of allSearchVariants) {
      variantOrClauses.push(
        sequelize.where(sequelize.fn('LOWER', sequelize.col('ProductVariant.sku')), { [Op.like]: `%${t}%` }),
        sequelize.where(sequelize.fn('LOWER', sequelize.col('ProductVariant.label')), { [Op.like]: `%${t}%` }),
        sequelize.where(sequelize.fn('LOWER', sequelize.col('ProductVariant.color_name')), { [Op.like]: `%${t}%` }),
        sequelize.where(sequelize.fn('LOWER', sequelize.col('ProductVariant.size')), { [Op.like]: `%${t}%` }),
        sequelize.where(sequelize.fn('LOWER', sequelize.col('ProductVariant.variant_type')), { [Op.like]: `%${t}%` })
      )
    }
    if (/^\d+$/.test(rawSearch)) {
      variantOrClauses.push({ id: Number(rawSearch) })
    }
    if (productIdsFromSearch.length > 0) {
      variantOrClauses.push({ productId: { [Op.in]: productIdsFromSearch } })
    }

    if (words.length <= 1) {
      if (productId) {
        where[Op.and] = [{ productId }, { [Op.or]: variantOrClauses }]
        delete where.productId
      } else {
        where[Op.or] = variantOrClauses
      }
    } else {
      // Multi-word search: each word must match
      const andWordConditions: any[] = []
      for (const w of words) {
        const wVariants = getVariants(w)
        const wCatOrClauses: any[] = []
        for (const t of wVariants) {
          wCatOrClauses.push(
            { name: { [Op.like]: `%${t}%` } },
            { slug: { [Op.like]: `%${t}%` } }
          )
        }
        const wMatchedCats = await Category.findAll({
          where: { [Op.or]: wCatOrClauses },
          attributes: ['id', 'parentId'],
          paranoid: false,
          raw: true,
        }) as any[]
        const wCatIds = wMatchedCats.map(c => c.id).filter(Boolean)

        const wProdOrClauses: any[] = []
        for (const t of wVariants) {
          wProdOrClauses.push(
            { name: { [Op.like]: `%${t}%` } },
            { code: { [Op.like]: `%${t}%` } },
            { type: { [Op.like]: `%${t}%` } },
            { category: { [Op.like]: `%${t}%` } },
            { color: { [Op.like]: `%${t}%` } },
            { tag: { [Op.like]: `%${t}%` } }
          )
        }
        if (wCatIds.length > 0) {
          wProdOrClauses.push(
            { categoryId: { [Op.in]: wCatIds } },
            { subCategoryId: { [Op.in]: wCatIds } }
          )
        }
        const wMatchedProds = await Product.findAll({
          where: { [Op.or]: wProdOrClauses },
          attributes: ['id'],
          paranoid: false,
          raw: true,
        }) as any[]
        const wProdIds = wMatchedProds.map(p => p.id).filter(Boolean)

        const wordOr: any[] = []
        for (const t of wVariants) {
          wordOr.push(
            sequelize.where(sequelize.fn('LOWER', sequelize.col('ProductVariant.sku')), { [Op.like]: `%${t}%` }),
            sequelize.where(sequelize.fn('LOWER', sequelize.col('ProductVariant.label')), { [Op.like]: `%${t}%` }),
            sequelize.where(sequelize.fn('LOWER', sequelize.col('ProductVariant.color_name')), { [Op.like]: `%${t}%` }),
            sequelize.where(sequelize.fn('LOWER', sequelize.col('ProductVariant.size')), { [Op.like]: `%${t}%` })
          )
        }
        if (wProdIds.length > 0) {
          wordOr.push({ productId: { [Op.in]: wProdIds } })
        }
        andWordConditions.push({ [Op.or]: wordOr })
      }

      const combinedOr = [
        { [Op.and]: andWordConditions },
        ...variantOrClauses,
      ]

      if (productId) {
        where[Op.and] = [{ productId }, { [Op.or]: combinedOr }]
        delete where.productId
      } else {
        where[Op.or] = combinedOr
      }
    }
  }

  const hasWhere = Object.keys(where).length > 0 || Object.getOwnPropertySymbols(where).length > 0
  const finalWhere = hasWhere ? where : undefined

  const [rows, total] = await Promise.all([
    ProductVariant.findAll({
      where: finalWhere,
      include: [
        { model: Product, required: true, attributes: ['id', 'name', 'code', 'imageUrl', 'categoryId', 'subCategoryId', 'gender'] },
        { model: VariantImage, as: 'images', attributes: ['id', 'imageUrl', 'sortOrder'], order: [['sortOrder', 'ASC']] },
      ],
      order: [['id', 'DESC']],
      offset: (page - 1) * perPage,
      limit: perPage,
    }),
    ProductVariant.count({ where: finalWhere }),
  ])

  const allCategories = await Category.findAll({ attributes: ['id', 'name', 'parentId'], paranoid: false, raw: true }) as any[]
  const catMap: Record<number, { name: string; parentId: number | null }> = {}
  for (const c of allCategories) {
    catMap[Number(c.id)] = { name: String(c.name), parentId: c.parentId ? Number(c.parentId) : null }
  }

  res.json({
    items: rows.map(r => {
      const plain: any = r.get({ plain: true })
      const catId = plain.Product?.categoryId
      const subCatId = plain.Product?.subCategoryId
      if (catId && catMap[catId]) {
        const cat = catMap[catId]
        if (cat.parentId && catMap[cat.parentId]) {
          plain.Product.categoryName = catMap[cat.parentId].name
          plain.Product.subcategoryName = cat.name
        } else {
          plain.Product.categoryName = cat.name
          plain.Product.subcategoryName = subCatId && catMap[subCatId] ? catMap[subCatId].name : null
        }
      } else if (subCatId && catMap[subCatId]) {
        plain.Product.categoryName = null
        plain.Product.subcategoryName = catMap[subCatId].name
      } else {
        if (plain.Product) {
          plain.Product.categoryName = null
          plain.Product.subcategoryName = null
        }
      }
      return plain
    }),
    total,
    page,
    perPage,
    totalPages: Math.ceil(total / perPage),
  })
}

export const getStockList = async (req: Request, res: Response) => {
  const { page, perPage } = paginationSchema.parse(req.query)
  const search = String(req.query.search || '').trim().slice(0, 120)

  const where: Record<string | symbol, unknown> = { status: ['active', 'draft'] }
  if (search) {
    const like = `%${search}%`
    const escapedLike = sequelize.escape(like)
    // Variants are matched through a subquery rather than the include, so the
    // product still comes back with all of its variants and paging stays exact.
    where[Op.or] = [
      { name: { [Op.like]: like } },
      { code: { [Op.like]: like } },
      {
        id: {
          [Op.in]: sequelize.literal(`(
            SELECT pv.product_id FROM product_variants pv
            WHERE pv.sku LIKE ${escapedLike}
              OR pv.label LIKE ${escapedLike}
              OR pv.color_name LIKE ${escapedLike}
              OR pv.size LIKE ${escapedLike}
          )`),
        },
      },
    ]
  }

  const [rows, total] = await Promise.all([
    Product.findAll({
      where,
      include: [{
        model: ProductVariant,
        as: 'variants',
        include: [{ model: VariantImage, as: 'images', attributes: ['id', 'imageUrl', 'sortOrder'], order: [['sortOrder', 'ASC']] }],
        order: [['sortOrder', 'ASC'], ['id', 'ASC']],
      }],
      order: [['id', 'DESC']],
      offset: (page - 1) * perPage,
      limit: perPage,
    }),
    Product.count({ where }),
  ])

  const allVariantIds: number[] = []
  for (const p of rows) {
    const variants = (p.get({ plain: true }) as any).variants || []
    for (const v of variants) {
      allVariantIds.push(v.id)
    }
  }

  const salesStockMap: Record<number, number> = {}
  if (allVariantIds.length > 0) {
    const [salesRows] = await sequelize.query(`
      SELECT oi.variant_id AS variantId, COALESCE(SUM(oi.quantity), 0) AS salesStock
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      WHERE oi.variant_id IN (${allVariantIds.join(',')})
        AND o.payment_status = 'paid'
        AND o.status NOT IN ('cancelled', 'returned')
      GROUP BY oi.variant_id
    `)
    for (const row of salesRows as any[]) {
      salesStockMap[row.variantId] = Number(row.salesStock)
    }
  }

  const items = rows.map(p => {
    const plain = p.get({ plain: true }) as any
    if (plain.variants) {
      for (const v of plain.variants) {
        v.salesStock = salesStockMap[v.id] || 0
      }
    }
    return plain
  })

  res.json({
    items,
    total,
    page,
    perPage,
    totalPages: Math.ceil(total / perPage),
  })
}

export const updateStockBatch = async (req: Request, res: Response) => {
  const { updates } = stockBatchSchema.parse(req.body)

  const auditDetails: any[] = []

  const results = await sequelize.transaction(async (t) => {
    const updated: any[] = []
    for (const u of updates) {
      const variant = await ProductVariant.findByPk(u.variantId, { transaction: t })
      if (!variant) throw new AppError(404, `Variant ${u.variantId} not found`)

      const beforeStock = Number(variant.getDataValue('stockQty'))
      const beforeThreshold = Number(variant.getDataValue('lowStockThreshold') ?? 10)

      const oldStockQty = Number(variant.getDataValue('stockQty'))

      await variant.update({
        stockQty: u.stockQty,
        ...(u.lowStockThreshold !== undefined ? { lowStockThreshold: u.lowStockThreshold } : {}),
      }, { transaction: t })

      const productId = Number(variant.getDataValue('productId'))
      await updateProductStock(productId, { transaction: t })

      auditDetails.push({
        variantId: u.variantId,
        productId,
        before: { stockQty: beforeStock, lowStockThreshold: beforeThreshold },
        after: { stockQty: u.stockQty, lowStockThreshold: u.lowStockThreshold ?? beforeThreshold },
        delta: u.stockQty - beforeStock,
      })

      updated.push(variant.get({ plain: true }))
    }
    return updated
  })

  await writeAuditLog({
    adminId: adminId(req),
    action: 'BATCH_UPDATE',
    entity: 'product_variant_stock',
    entityId: updates.map(u => u.variantId).join(','),
    details: auditDetails,
  })

  for (const d of auditDetails) {
    if (d.before.stockQty <= 0 && d.after.stockQty > 0) {
      notifyBackInStockAsync(d.productId, d.variantId)
    }
  }

  res.json({ items: results })
}

export const adjustStock = async (req: Request, res: Response) => {
  const { variantId, delta, reason, reference } = stockAdjustSchema.parse(req.body)

  const result = await sequelize.transaction(async (t) => {
    const variant = await ProductVariant.findByPk(variantId, { transaction: t })
    if (!variant) throw new AppError(404, `Variant ${variantId} not found`)

    const beforeStock = Number(variant.getDataValue('stockQty'))
    const newStock = Math.max(0, beforeStock + delta)
    const lowStockThreshold = Number(variant.getDataValue('lowStockThreshold') ?? 10)

    await variant.update({ stockQty: newStock }, { transaction: t })

    const productId = Number(variant.getDataValue('productId'))
    await updateProductStock(productId, { transaction: t })

    return { variant: variant.get({ plain: true }), before: beforeStock, after: newStock, productId }
  })

  await writeAuditLog({
    adminId: adminId(req),
    action: 'ADJUST_STOCK',
    entity: 'product_variant',
    entityId: String(variantId),
    details: {
      variantId,
      delta,
      reason,
      reference: reference || null,
      before: result.before,
      after: result.after,
    },
  })

  if (result.before <= 0 && result.after > 0) {
    notifyBackInStockAsync(result.productId, variantId)
  }

  res.json({
    item: result.variant,
    adjustment: { before: result.before, after: result.after, delta },
    message: `Stock adjusted by ${delta >= 0 ? '+' : ''}${delta}. New stock: ${result.after}.`,
  })
}

export const getProductImages = async (req: Request, res: Response) => {
  const { productId } = req.params
  const product = await Product.findByPk(Number(productId))
  if (!product) throw new AppError(404, 'Product not found.')

  const images = await ProductImage.findAll({
    where: { productId: Number(productId) },
    order: [['sortOrder', 'ASC'], ['id', 'ASC']],
  })

  res.json({
    items: images.map((img: any) => img.get({ plain: true })),
  })
}

export const uploadProductImage = async (req: Request, res: Response) => {
  if (!req.file) throw new AppError(422, 'File is required.')

  const { productId } = req.params
  const product = await Product.findByPk(Number(productId))
  if (!product) throw new AppError(404, 'Product not found.')

  const filePath = req.file.path
  const dimensionRuleKey = String(req.body.dimensionRule || req.query.dimensionRule || '').trim()
  const rule = dimensionRuleKey ? DIMENSION_RULES[dimensionRuleKey] : undefined

  let imageUrl = `/uploads/${req.file.filename}`

  if (rule) {
    const validation = await validateImageDimensions(filePath, rule)

    if (!validation.valid) {
      cleanupFile(filePath)
      throw new AppError(422, validation.reason)
    }

    if (validation.dimensions.width > rule.maxWidth || validation.dimensions.height > rule.maxHeight) {
      try {
        const optimized = await optimizeImage(filePath, rule)
        const finalFilename = path.basename(optimized.path)
        imageUrl = `/uploads/${finalFilename}`
        cleanupFile(filePath)
      } catch {
        // optimization failed, use original
      }
    }
  }

  const maxSort = await ProductImage.max('sortOrder', {
    where: { productId: Number(productId) },
  }) as number | null

  const image = await ProductImage.create({
    productId: Number(productId),
    imageUrl,
    altText: req.body.altText || null,
    sortOrder: (maxSort || 0) + 1,
  })

  res.status(201).json({ file: image.get({ plain: true }) })
}

export const deleteProductImage = async (req: Request, res: Response) => {
  const { productId, imageId } = req.params
  const image = await ProductImage.findOne({
    where: { id: Number(imageId), productId: Number(productId) },
  })
  if (!image) throw new AppError(404, 'Image not found.')

  const imageUrl = image.get('imageUrl') as string
  if (imageUrl) {
    const fp = filePathFromUrl(imageUrl, UPLOADS_DIR)
    if (fp) cleanupFile(fp)
  }

  await image.destroy()
  res.json({ ok: true })
}

export const reorderProductImages = async (req: Request, res: Response) => {
  const { productId } = req.params
  const imageIds = z.array(z.number().int()).parse(req.body.imageIds)

  await Promise.all(
    imageIds.map((id, index) =>
      ProductImage.update({ sortOrder: index }, { where: { id, productId: Number(productId) } })
    )
  )

  res.json({ ok: true })
}

export const createProduct = async (req: Request, res: Response) => {
  const body = productCreateSchema.parse(req.body)
  const slug = body.slug && body.slug.trim() ? slugify(body.slug) : slugify(body.name)
  const { sizes: _sizes, sizeStock: _sizeStock, ...productFields } = body
  const productPayload = { ...productFields, slug }
  const sizeList = resolveSizeList(body)
  const multi = sizeList.length > 1

  const result = await sequelize.transaction(async (t) => {
    if (body.code) {
      const existingCode = await Product.findOne({ where: { code: body.code.trim() }, transaction: t })
      if (existingCode) throw new AppError(422, `Product code "${body.code}" already exists.`)
    }
    const skus = sizeList.map(size => skuForSize(body.sku, size, multi))
    for (const sku of skus) {
      if (!sku) continue
      const existingSku = await ProductVariant.findOne({ where: { sku }, transaction: t })
      if (existingSku) throw new AppError(422, `SKU "${sku}" already exists.`)
    }

    const product = await Product.create(productPayload, { transaction: t })
    const galleryImages = body.variantImages || []

    for (let i = 0; i < sizeList.length; i++) {
      const size = sizeList[i]
      const label = multi
        ? ([String(body.colorName || '').trim(), String(size || '').trim()].filter(Boolean).join(' / ') || 'Default')
        : (body.variantLabel || 'Default')
      const variant = await ProductVariant.create({
        productId: product.getDataValue('id'),
        variantType: body.variantType || 'color',
        label,
        colorName: body.colorName || null,
        colorHex: body.colorHex || null,
        size,
        sizes: null,
        sku: skus[i] || generateSku(),
        price: body.price,
        originalPrice: body.originalPrice || null,
        stockQty: stockForSize(body, size),
        lowStockThreshold: body.lowStockThreshold ?? 10,
        gstRate: typeof body.gstRate === 'number' ? body.gstRate : 5.00,
        imageUrl: body.variantImageUrl || null,
        isDefault: i === 0,
        status: 'active',
        sortOrder: i,
      }, { transaction: t })

      for (let g = 0; g < galleryImages.length; g++) {
        await VariantImage.create({
          variantId: variant.getDataValue('id'),
          imageUrl: galleryImages[g],
          sortOrder: g,
        }, { transaction: t })
      }
    }

    await updateProductStock(product.getDataValue('id'), { transaction: t })
    await Product.update({ hasVariants: true }, { where: { id: product.getDataValue('id') }, transaction: t })

    return product
  })

  await writeAuditLog({
    adminId: adminId(req),
    action: 'create',
    entity: 'product',
    entityId: String(result.getDataValue('id')),
    details: body,
  })

  res.status(201).json({ item: result.get({ plain: true }) })
}

function slugifyImport(str: string): string {
  return str
    .toLowerCase()
    .replace(/[&]/g, 'and')
    .replace(/[₹]/g, 'rs')
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .trim()
}

// Excel/CSV cells arrive as strings like "yes"/"no"/"true"/"1" (or a real boolean
// for actual checkbox-typed cells) — a plain `!!value` treats any non-empty
// string (including the literal "no") as true, so this parses the intent instead.
function parseImportBool(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  const normalized = String(value ?? '').trim().toLowerCase()
  return normalized === 'yes' || normalized === 'true' || normalized === '1'
}

interface ImportRow {
  name: string
  categoryId?: number
  subCategoryId?: number
  gender?: string
  description?: string
  price?: number
  originalPrice?: number
  stockQty?: number
  lowStockThreshold?: number
  enableBackInStockNotify?: boolean
  tag?: string
  washCare?: string
  gstRate?: number
  weightKg?: number
  lengthCm?: number
  breadthCm?: number
  heightCm?: number
  featured?: boolean
  isNew?: boolean
  isBestSeller?: boolean
  code?: string
  color?: string
}

export const importProducts = async (req: Request, res: Response) => {
  const file = req.file
  if (!file) throw new AppError(400, 'Excel file is required.')

  let rows: ImportRow[] = []
  const ext = path.extname(file.originalname).toLowerCase()

  try {
    if (ext === '.csv') {
      const ws = await new ExcelJS.Workbook().csv.readFile(file.path)
      if (!ws) throw new AppError(422, 'CSV file is empty.')

      const headersRow = ws.getRow(1)
      const headers: string[] = []
      headersRow.eachCell((cell) => {
        headers.push(String(cell.value || '').trim())
      })

      ws.eachRow((row: any, rowIdx: number) => {
        if (rowIdx === 1) return
        const obj: Record<string, any> = {}
        row.eachCell((cell: any, colIdx: number) => {
          obj[headers[colIdx - 1]] = cell.value
        })
        rows.push(obj as unknown as ImportRow)
      })
    } else {
      // Parse xlsx / xls
      const wb = await new ExcelJS.Workbook().xlsx.readFile(file.path)
      const ws = wb.worksheets[0]
      if (!ws) throw new AppError(422, 'Excel file is empty.')

      const headers: string[] = []
      ws.getRow(1).eachCell((cell) => {
        headers.push(String(cell.value || '').trim())
      })

      ws.eachRow((row, rowIdx) => {
        if (rowIdx === 1) return
        const obj: Record<string, any> = {}
        row.eachCell((cell, colIdx) => {
          obj[headers[colIdx - 1]] = cell.value
        })
        rows.push(obj as unknown as ImportRow)
      })
    }
  } catch (err: any) {
    fs.unlink(file.path, () => {})
    throw new AppError(422, 'Failed to parse file: ' + (err.message || 'Invalid format'))
  }

  // Cleanup uploaded file
  fs.unlink(file.path, () => {})

  if (rows.length === 0) {
    return res.json({ total: 0, created: 0, errors: [{ row: 1, message: 'No data rows found.' }] })
  }

  // Pre-fetch all categories for lookup
  const allCategories = await Category.findAll({ where: { active: true }, raw: true }) as any[]
  const allSubCategories = await Category.findAll({ where: { active: true }, raw: true }) as any[]

  const errors: { row: number; message: string }[] = []
  let createdCount = 0

  const existingCodes = await Product.findAll({ attributes: ['code'], where: { code: { [Op.ne]: null } }, raw: true }) as any[]
  const codeSet = new Set(existingCodes.map((p: any) => String(p.code).toLowerCase()))

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    const rowNum = i + 2

    try {
      if (!r.name || !String(r.name).trim()) {
        errors.push({ row: rowNum, message: 'Product name is required.' })
        continue
      }

      const name = String(r.name).trim()
      const slug = slugifyImport(name)

      let categoryId: number | null = null
      if (r.categoryId) {
        const catId = Number(r.categoryId)
        const match = allCategories.find((c: any) => Number(c.id) === catId)
        if (match) {
          categoryId = catId
        } else {
          errors.push({ row: rowNum, message: `categoryId "${r.categoryId}" not found. Check Categories page for valid IDs.` })
          continue
        }
      }

      let subCategoryId: number | null = null
      if (r.subCategoryId) {
        const subId = Number(r.subCategoryId)
        const match = allSubCategories.find((c: any) => Number(c.id) === subId)
        if (match) {
          subCategoryId = subId
        } else {
          errors.push({ row: rowNum, message: `subCategoryId "${r.subCategoryId}" not found. Check Categories page for valid IDs.` })
          continue
        }
      }

      const gender = ['women', 'kids', 'men', 'unisex'].includes(String(r.gender || '').toLowerCase())
        ? String(r.gender).toLowerCase()
        : null

      // Imported products never come with an image (the sheet has no image column), so they
      // always land as 'draft' — invisible on the storefront until an admin adds images and
      // manually activates them via the edit form.
      const status = 'draft'

      let code: string | null = null
      if (r.code) {
        code = String(r.code).trim()
        if (codeSet.has(code.toLowerCase())) {
          errors.push({ row: rowNum, message: `Product code "${code}" already exists.` })
          continue
        }
        codeSet.add(code.toLowerCase())
      }

      const price = r.price != null ? Number(r.price) : 0
      if (isNaN(price) || price < 0) {
        errors.push({ row: rowNum, message: `Invalid price "${r.price}".` })
        continue
      }

      const originalPrice = r.originalPrice != null ? Number(r.originalPrice) : null
      if (originalPrice !== null && (isNaN(originalPrice) || originalPrice < 0)) {
        errors.push({ row: rowNum, message: `Invalid originalPrice "${r.originalPrice}".` })
        continue
      }

      const stockQty = r.stockQty != null ? Math.floor(Number(r.stockQty)) : 0
      if (isNaN(stockQty) || stockQty < 0) {
        errors.push({ row: rowNum, message: `Invalid stockQty "${r.stockQty}".` })
        continue
      }

      const lowStockThreshold = r.lowStockThreshold != null ? Math.floor(Number(r.lowStockThreshold)) : 10
      if (isNaN(lowStockThreshold) || lowStockThreshold < 0) {
        errors.push({ row: rowNum, message: `Invalid lowStockThreshold "${r.lowStockThreshold}".` })
        continue
      }

      const gstRate = r.gstRate != null ? Number(r.gstRate) : 5
      if (isNaN(gstRate) || gstRate < 0 || gstRate > 100) {
        errors.push({ row: rowNum, message: `Invalid gstRate "${r.gstRate}". Must be 0-100.` })
        continue
      }

      const weightKg = r.weightKg != null ? Number(r.weightKg) : null
      if (weightKg !== null && (isNaN(weightKg) || weightKg < 0)) {
        errors.push({ row: rowNum, message: `Invalid weightKg "${r.weightKg}".` })
        continue
      }

      const lengthCm = r.lengthCm != null ? Number(r.lengthCm) : null
      if (lengthCm !== null && (isNaN(lengthCm) || lengthCm < 0)) {
        errors.push({ row: rowNum, message: `Invalid lengthCm "${r.lengthCm}".` })
        continue
      }

      const breadthCm = r.breadthCm != null ? Number(r.breadthCm) : null
      if (breadthCm !== null && (isNaN(breadthCm) || breadthCm < 0)) {
        errors.push({ row: rowNum, message: `Invalid breadthCm "${r.breadthCm}".` })
        continue
      }

      const heightCm = r.heightCm != null ? Number(r.heightCm) : null
      if (heightCm !== null && (isNaN(heightCm) || heightCm < 0)) {
        errors.push({ row: rowNum, message: `Invalid heightCm "${r.heightCm}".` })
        continue
      }

      const isNewFlag = parseImportBool(r.isNew)
      const isBestSellerFlag = !isNewFlag && parseImportBool(r.isBestSeller)

      await Product.create({
        name,
        slug,
        code,
        categoryId,
        subCategoryId,
        description: r.description ? String(r.description).trim() : null,
        price,
        originalPrice,
        stockQty,
        lowStockThreshold,
        enableBackInStockNotify: parseImportBool(r.enableBackInStockNotify),
        tag: r.tag ? String(r.tag).trim() : null,
        gender,
        metadata: { washCare: r.washCare ? String(r.washCare).trim() : null },
        color: r.color ? String(r.color).trim() : null,
        status,
        gstRate,
        weightKg,
        lengthCm,
        breadthCm,
        heightCm,
        featured: parseImportBool(r.featured),
        isNew: isNewFlag,
        isBestSeller: isBestSellerFlag,
        hasVariants: false,
        sortOrder: 0,
      })

      createdCount++
    } catch (err: any) {
      errors.push({ row: rowNum, message: err.message || 'Unknown error' })
    }
  }

  await writeAuditLog({
    adminId: adminId(req),
    action: 'import',
    entity: 'product',
    entityId: `bulk-${createdCount}-of-${rows.length}`,
    details: { total: rows.length, created: createdCount, errors: errors.length },
  })

  res.json({ total: rows.length, created: createdCount, errors })
}

export const downloadSampleImport = async (_req: Request, res: Response) => {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'A1 TEX'
  wb.created = new Date()

  const ws = wb.addWorksheet('Products', {
    properties: { tabColor: { argb: '8B1A2B' } },
    pageSetup: { paperSize: 9, orientation: 'landscape' },
  })

  ws.columns = [
    { header: 'name', key: 'name', width: 28 },
    { header: 'code', key: 'code', width: 16 },
    { header: 'categoryId', key: 'categoryId', width: 14 },
    { header: 'subCategoryId', key: 'subCategoryId', width: 16 },
    { header: 'gender', key: 'gender', width: 12 },
    { header: 'color', key: 'color', width: 16 },
    { header: 'price', key: 'price', width: 12 },
    { header: 'originalPrice', key: 'originalPrice', width: 14 },
    { header: 'stockQty', key: 'stockQty', width: 12 },
    { header: 'lowStockThreshold', key: 'lowStockThreshold', width: 18 },
    { header: 'enableBackInStockNotify', key: 'enableBackInStockNotify', width: 22 },
    { header: 'description', key: 'description', width: 40 },
    { header: 'tag', key: 'tag', width: 16 },
    { header: 'washCare', key: 'washCare', width: 30 },
    { header: 'gstRate', key: 'gstRate', width: 10 },
    { header: 'featured', key: 'featured', width: 10 },
    { header: 'isNew', key: 'isNew', width: 10 },
    { header: 'isBestSeller', key: 'isBestSeller', width: 12 },
    { header: 'weightKg', key: 'weightKg', width: 10 },
    { header: 'lengthCm', key: 'lengthCm', width: 10 },
    { header: 'breadthCm', key: 'breadthCm', width: 10 },
    { header: 'heightCm', key: 'heightCm', width: 10 },
  ]

  const headerRow = ws.getRow(1)
  headerRow.font = { name: 'Calibri', bold: true, color: { argb: 'FFFFFF' }, size: 11 }
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '8B1A2B' } }
  headerRow.alignment = { vertical: 'middle', horizontal: 'center' }
  headerRow.height = 22

  // Add sample data row
  ws.addRow({
    name: 'Sample Silk Saree',
    code: 'A1-SILK-001',
    categoryId: '',
    subCategoryId: '',
    gender: 'women',
    color: 'Red',
    price: 2500,
    originalPrice: 3500,
    stockQty: 10,
    lowStockThreshold: 5,
    enableBackInStockNotify: 'no',
    description: 'A beautiful sample silk saree with golden border.',
    tag: 'New Arrival',
    washCare: 'Dry clean only',
    gstRate: 5,
    featured: 'yes',
    isNew: 'yes',
    isBestSeller: 'no',
    weightKg: 0.5,
    lengthCm: 10,
    breadthCm: 10,
    heightCm: 5,
  })

  const buf = await wb.xlsx.writeBuffer()

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  res.setHeader('Content-Disposition', 'attachment; filename="product-import-sample.xlsx"')
  res.send(Buffer.from(buf))
}

interface VariantImportRow {
  productId?: number
  productCode?: string
  variantType?: string
  colorName?: string
  colorHex?: string
  size?: string
  sku?: string
  price?: number
  originalPrice?: number
  stockQty?: number
  lowStockThreshold?: number
  gstRate?: number
  isDefault?: boolean
}

export const importVariants = async (req: Request, res: Response) => {
  const file = req.file
  if (!file) throw new AppError(400, 'Excel file is required.')

  let rows: VariantImportRow[] = []
  const ext = path.extname(file.originalname).toLowerCase()

  try {
    if (ext === '.csv') {
      const ws = await new ExcelJS.Workbook().csv.readFile(file.path)
      if (!ws) throw new AppError(422, 'CSV file is empty.')
      const headers: string[] = []
      ws.getRow(1).eachCell((cell) => { headers.push(String(cell.value || '').trim()) })
      ws.eachRow((row: any, rowIdx: number) => {
        if (rowIdx === 1) return
        const obj: Record<string, any> = {}
        row.eachCell((cell: any, colIdx: number) => { obj[headers[colIdx - 1]] = cell.value })
        rows.push(obj as unknown as VariantImportRow)
      })
    } else {
      const wb = await new ExcelJS.Workbook().xlsx.readFile(file.path)
      const ws = wb.worksheets[0]
      if (!ws) throw new AppError(422, 'Excel file is empty.')
      const headers: string[] = []
      ws.getRow(1).eachCell((cell) => { headers.push(String(cell.value || '').trim()) })
      ws.eachRow((row, rowIdx) => {
        if (rowIdx === 1) return
        const obj: Record<string, any> = {}
        row.eachCell((cell, colIdx) => { obj[headers[colIdx - 1]] = cell.value })
        rows.push(obj as unknown as VariantImportRow)
      })
    }
  } catch (err: any) {
    fs.unlink(file.path, () => {})
    throw new AppError(422, 'Failed to parse file: ' + (err.message || 'Invalid format'))
  }

  fs.unlink(file.path, () => {})

  if (rows.length === 0) {
    return res.json({ total: 0, created: 0, errors: [{ row: 1, message: 'No data rows found.' }] })
  }

  const allProducts = await Product.findAll({ attributes: ['id', 'code'], raw: true }) as any[]
  const productById = new Map(allProducts.map((p: any) => [Number(p.id), p]))
  const productByCode = new Map(allProducts.map((p: any) => [String(p.code).toLowerCase(), p]))

  const errors: { row: number; message: string }[] = []
  let createdCount = 0
  const productsToSync = new Set<number>()
  const createdVariants: Array<{ productId: number; variantId: number; stockQty: number }> = []

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    const rowNum = i + 2

    try {
      let productId: number | null = null
      if (r.productId) {
        const pid = Number(r.productId)
        if (productById.has(pid)) {
          productId = pid
        } else {
          errors.push({ row: rowNum, message: `productId "${r.productId}" not found.` })
          continue
        }
      } else if (r.productCode) {
        const code = String(r.productCode).trim().toLowerCase()
        const match = productByCode.get(code)
        if (match) {
          productId = Number(match.id)
        } else {
          errors.push({ row: rowNum, message: `productCode "${r.productCode}" not found.` })
          continue
        }
      } else {
        errors.push({ row: rowNum, message: 'Either productId or productCode is required.' })
        continue
      }

      const count = await ProductVariant.count({ where: { productId } })
      if (count >= 12) {
        errors.push({ row: rowNum, message: `Product ID ${productId} already has 12 variants (maximum).` })
        continue
      }

      const variantType = ['color', 'size'].includes(String(r.variantType || '').toLowerCase())
        ? String(r.variantType).toLowerCase() : 'color'

      const colorName = r.colorName ? String(r.colorName).trim() : null
      const colorHex = r.colorHex ? String(r.colorHex).trim() : null

      if (colorName && !colorHex) {
        errors.push({ row: rowNum, message: 'colorHex is required when colorName is set.' })
        continue
      }

      await assertUniqueVariantCombination(productId, {
        variantType,
        colorName,
        colorHex,
        size: r.size ? String(r.size).trim() : null,
        sku: null,
      } as any)

      let sku = r.sku ? String(r.sku).trim() : null
      if (sku) {
        const existing = await ProductVariant.findOne({ where: { sku } })
        if (existing) {
          errors.push({ row: rowNum, message: `SKU "${sku}" already exists.` })
          continue
        }
      } else {
        sku = generateSku()
      }

      const price = r.price != null ? Number(r.price) : null
      if (price !== null && (isNaN(price) || price < 0)) {
        errors.push({ row: rowNum, message: `Invalid price "${r.price}".` })
        continue
      }

      const originalPrice = r.originalPrice != null ? Number(r.originalPrice) : null
      if (originalPrice !== null && (isNaN(originalPrice) || originalPrice < 0)) {
        errors.push({ row: rowNum, message: `Invalid originalPrice "${r.originalPrice}".` })
        continue
      }

      if (price != null && originalPrice != null && originalPrice < price) {
        errors.push({ row: rowNum, message: 'originalPrice must be >= price.' })
        continue
      }

      const stockQty = r.stockQty != null ? Math.floor(Number(r.stockQty)) : 0
      if (isNaN(stockQty) || stockQty < 0) {
        errors.push({ row: rowNum, message: `Invalid stockQty "${r.stockQty}".` })
        continue
      }

      const lowStockThreshold = r.lowStockThreshold != null ? Math.floor(Number(r.lowStockThreshold)) : 10
      const gstRate = r.gstRate != null ? Number(r.gstRate) : 5
      const isDefault = parseImportBool(r.isDefault)
      // Imported variants never come with an image, so they always land as 'inactive' —
      // hidden from the storefront until an admin adds an image and manually activates them.
      const status = 'inactive'

      const shouldBeDefault = count === 0 || isDefault
      if (shouldBeDefault) {
        await ProductVariant.update({ isDefault: false }, { where: { productId } })
      }

      const label = (colorName || (r.size ? String(r.size).trim() : null)) || 'Default'
      const created = await ProductVariant.create({
        productId,
        variantType,
        label,
        colorName,
        colorHex: colorName ? colorHex : null,
        size: r.size ? String(r.size).trim() : null,
        sizes: null,
        sku,
        price,
        originalPrice,
        stockQty,
        sizeStock: null,
        lowStockThreshold,
        gstRate,
        isDefault: shouldBeDefault,
        status,
        sortOrder: 0,
      })

      createdCount++
      productsToSync.add(productId)
      if ((stockQty ?? 0) > 0) {
        createdVariants.push({ productId, variantId: Number(created.getDataValue('id')), stockQty: stockQty ?? 0 })
      }
    } catch (err: any) {
      errors.push({ row: rowNum, message: err.message || 'Unknown error' })
    }
  }

  for (const pid of productsToSync) {
    await updateProductStock(pid)
  }

  await writeAuditLog({
    adminId: adminId(req),
    action: 'import',
    entity: 'product_variant',
    entityId: `bulk-${createdCount}-of-${rows.length}`,
    details: { total: rows.length, created: createdCount, errors: errors.length },
  })

  res.json({ total: rows.length, created: createdCount, errors })
}

export const downloadVariantImportSample = async (_req: Request, res: Response) => {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'A1 TEX'
  wb.created = new Date()

  const ws = wb.addWorksheet('Variants', {
    properties: { tabColor: { argb: '8B1A2B' } },
    pageSetup: { paperSize: 9, orientation: 'landscape' },
  })

  ws.columns = [
    { header: 'productId', key: 'productId', width: 14 },
    { header: 'productCode', key: 'productCode', width: 16 },
    { header: 'variantType', key: 'variantType', width: 14 },
    { header: 'colorName', key: 'colorName', width: 16 },
    { header: 'colorHex', key: 'colorHex', width: 12 },
    { header: 'size', key: 'size', width: 12 },
    { header: 'sku', key: 'sku', width: 18 },
    { header: 'price', key: 'price', width: 12 },
    { header: 'originalPrice', key: 'originalPrice', width: 14 },
    { header: 'stockQty', key: 'stockQty', width: 12 },
    { header: 'lowStockThreshold', key: 'lowStockThreshold', width: 18 },
    { header: 'gstRate', key: 'gstRate', width: 10 },
    { header: 'isDefault', key: 'isDefault', width: 12 },
  ]

  const headerRow = ws.getRow(1)
  headerRow.font = { name: 'Calibri', bold: true, color: { argb: 'FFFFFF' }, size: 11 }
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '8B1A2B' } }
  headerRow.alignment = { vertical: 'middle', horizontal: 'center' }
  headerRow.height = 22

  ws.addRow({
    productId: '',
    productCode: 'A1-SILK-001',
    variantType: 'color',
    colorName: 'Red',
    colorHex: '#FF0000',
    size: '',
    sku: '',
    price: 2500,
    originalPrice: 3500,
    stockQty: 10,
    lowStockThreshold: 5,
    gstRate: 5,
    isDefault: 'yes',
  })

  ws.addRow({
    productId: '',
    productCode: 'A1-SILK-001',
    variantType: 'color',
    colorName: 'Blue',
    colorHex: '#0000FF',
    size: '',
    sku: '',
    price: 2500,
    originalPrice: 3500,
    stockQty: 8,
    lowStockThreshold: 5,
    gstRate: 5,
    isDefault: '',
  })

  const buf = await wb.xlsx.writeBuffer()

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  res.setHeader('Content-Disposition', 'attachment; filename="variant-import-sample.xlsx"')
  res.send(Buffer.from(buf))
}
