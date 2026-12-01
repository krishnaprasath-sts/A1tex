import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_PIECE,
  buildParcel,
  chargeableWeightKg,
  volumetricWeightKg,
} from '../../src/services/parcel.service.js'

describe('Product-wise parcel', () => {
  it('uses the weight and size saved on the product', () => {
    const { parcel, lines } = buildParcel([
      { productId: 1, name: 'Silk saree', quantity: 1, product: { weightKg: '0.800', lengthCm: '32.00', breadthCm: '26.00', heightCm: '6.00' } },
    ])

    assert.deepEqual(parcel, { weightKg: 0.8, lengthCm: 32, breadthCm: 26, heightCm: 6 })
    assert.equal(lines[0].defaultWeight, false)
    assert.equal(lines[0].defaultSize, false)
  })

  it('adds weights and stacks heights across products and quantities', () => {
    const { parcel, lines } = buildParcel([
      { productId: 1, name: 'Silk saree', quantity: 2, product: { weightKg: 0.8, lengthCm: 32, breadthCm: 26, heightCm: 6 } },
      { productId: 2, name: 'Cotton saree', quantity: 1, product: { weightKg: 0.45, lengthCm: 28, breadthCm: 30, heightCm: 3 } },
    ])

    assert.equal(parcel.weightKg, 2.05)     // 0.8 x 2 + 0.45
    assert.equal(parcel.lengthCm, 32)       // longest piece
    assert.equal(parcel.breadthCm, 30)      // widest piece
    assert.equal(parcel.heightCm, 15)       // 6 x 2 + 3
    assert.equal(lines[0].lineWeightKg, 1.6)
  })

  it('falls back to one default saree for a product with nothing saved, and says so', () => {
    const { parcel, lines } = buildParcel([
      { productId: 7, name: 'Old product', quantity: 3, product: { weightKg: null, lengthCm: null, breadthCm: null, heightCm: null } },
    ])

    assert.equal(parcel.weightKg, DEFAULT_PIECE.weightKg * 3)
    assert.equal(parcel.heightCm, DEFAULT_PIECE.heightCm * 3)
    assert.equal(lines[0].defaultWeight, true)
    assert.equal(lines[0].defaultSize, true)
  })

  it('treats zero, blank and a deleted product as not set', () => {
    const { lines } = buildParcel([
      { productId: 1, name: 'Zero weight', quantity: 1, product: { weightKg: 0, lengthCm: 30, breadthCm: 25, heightCm: '' } },
      { productId: null, name: 'Deleted product', quantity: 1, product: null },
    ])

    assert.equal(lines[0].weightKg, DEFAULT_PIECE.weightKg)
    assert.equal(lines[0].defaultWeight, true)
    assert.equal(lines[0].defaultSize, true)   // height missing
    assert.equal(lines[0].lengthCm, 30)        // the dimensions that are set are still used
    assert.equal(lines[1].defaultWeight, true)
  })

  it('keeps the parcel inside what the booking form accepts', () => {
    const { parcel } = buildParcel([
      { productId: 1, name: 'Bulk', quantity: 100, product: { weightKg: 0.9, lengthCm: 30, breadthCm: 25, heightCm: 5 } },
    ])

    assert.equal(parcel.weightKg, 50)
    assert.equal(parcel.heightCm, 200)
  })

  it('gives one default piece for an order with no lines', () => {
    assert.deepEqual(buildParcel([]).parcel, { ...DEFAULT_PIECE })
  })

  it('bills on the higher of actual and volumetric weight', () => {
    const light = { weightKg: 0.5, lengthCm: 30, breadthCm: 25, heightCm: 5 }
    assert.equal(volumetricWeightKg(light), 0.75)
    assert.equal(chargeableWeightKg(light), 0.75)

    const dense = { weightKg: 1.2, lengthCm: 20, breadthCm: 20, heightCm: 5 }
    assert.equal(volumetricWeightKg(dense), 0.4)
    assert.equal(chargeableWeightKg(dense), 1.2)
  })
})
