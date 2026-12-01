import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { EXPRESS_CODE, STANDARD_CODE, pickCheckoutOptions } from '../../src/services/shiprocket-rates.service.js'

function courier(name: string, rate: number, days: string, extra: Record<string, unknown> = {}) {
  return {
    courierId: Math.round(rate * 100),
    name,
    rate,
    freightCharge: rate,
    codCharge: 0,
    etd: '',
    estimatedDays: days,
    rating: 4,
    isSurface: true,
    recommended: false,
    ...extra,
  }
}

describe('Checkout options from Shiprocket couriers', () => {
  it('offers the cheapest courier as Standard, rounded up to a whole rupee', () => {
    const options = pickCheckoutOptions([
      courier('Blue Dart Air', 108, '2'),
      courier('Shadowfax Surface', 60.72, '3'),
    ])

    assert.equal(options[0].code, STANDARD_CODE)
    assert.equal(options[0].name, 'Standard Delivery')
    assert.equal(options[0].rate, 61)
    assert.equal(options[0].courierName, 'Shadowfax Surface')
    assert.equal(options[0].courierRate, 60.72)
    assert.equal(options[0].estimatedDays, '3 days after dispatch')
  })

  it('adds Express only when a courier is faster and costs more', () => {
    const options = pickCheckoutOptions([
      courier('Shadowfax Surface', 60.72, '3'),
      courier('Blue Dart Air', 108, '2'),
      courier('Slow And Dear', 150, '5'),
    ])

    assert.deepEqual(options.map(o => o.code), [STANDARD_CODE, EXPRESS_CODE])
    assert.equal(options[1].courierName, 'Blue Dart Air')
    assert.equal(options[1].rate, 108)
  })

  it('offers a single choice when nothing is faster than the cheapest', () => {
    const options = pickCheckoutOptions([
      courier('Shadowfax Surface', 60.72, '3'),
      courier('Amazon Surface', 60.72, '3'),
      courier('Dearer Same Speed', 90, '3'),
    ])

    assert.deepEqual(options.map(o => o.code), [STANDARD_CODE])
  })

  it('picks the faster of two equally cheap couriers', () => {
    const options = pickCheckoutOptions([
      courier('Slow', 61, '5'),
      courier('Quick', 61, '2'),
    ])

    assert.equal(options[0].courierName, 'Quick')
    assert.equal(options.length, 1)
  })

  it('ignores couriers with no price and copes with a missing delivery estimate', () => {
    const options = pickCheckoutOptions([
      courier('Broken', 0, '2'),
      courier('No Estimate', 75, ''),
    ])

    assert.equal(options.length, 1)
    assert.equal(options[0].courierName, 'No Estimate')
    assert.equal(options[0].estimatedDays, '2-7 days after dispatch')
  })

  it('returns nothing when no courier serves the pincode', () => {
    assert.deepEqual(pickCheckoutOptions([]), [])
  })
})
