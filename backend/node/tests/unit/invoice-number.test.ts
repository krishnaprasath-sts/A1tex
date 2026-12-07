import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { nextInvoiceNumber, oneAtATime, renamesForRepeatedNumbers } from '../../src/services/invoice.service.js'

describe('Invoice numbers', () => {
  describe('renamesForRepeatedNumbers', () => {
    it('changes nothing when every number is used once', () => {
      assert.deepEqual(renamesForRepeatedNumbers([
        { id: 1, invoiceNumber: 'INV-2026-01524' },
        { id: 2, invoiceNumber: 'INV-2026-01525' },
      ]), [])
    })

    it('keeps the number on the older invoice and adds a letter to the later one', () => {
      assert.deepEqual(renamesForRepeatedNumbers([
        { id: 702, invoiceNumber: 'INV-2026-01526' },
        { id: 701, invoiceNumber: 'INV-2026-01525' },
        { id: 700, invoiceNumber: 'INV-2026-01525' },
        { id: 699, invoiceNumber: 'INV-2026-01524' },
      ]), [{ id: 701, from: 'INV-2026-01525', to: 'INV-2026-01525A' }])
    })

    it('gives a third copy the next letter', () => {
      assert.deepEqual(renamesForRepeatedNumbers([
        { id: 1, invoiceNumber: 'INV-2026-00010' },
        { id: 2, invoiceNumber: 'INV-2026-00010' },
        { id: 3, invoiceNumber: 'INV-2026-00010' },
      ]).map(change => change.to), ['INV-2026-00010A', 'INV-2026-00010B'])
    })

    it('does not pick a number that is already in use', () => {
      assert.deepEqual(renamesForRepeatedNumbers([
        { id: 1, invoiceNumber: 'INV-2026-00010' },
        { id: 2, invoiceNumber: 'INV-2026-00010A' },
        { id: 3, invoiceNumber: 'INV-2026-00010' },
      ]), [{ id: 3, from: 'INV-2026-00010', to: 'INV-2026-00010B' }])
    })

    it('treats numbers the database would call equal as repeats', () => {
      assert.deepEqual(renamesForRepeatedNumbers([
        { id: 1, invoiceNumber: 'INV-2026-00010' },
        { id: 2, invoiceNumber: 'inv-2026-00010 ' },
      ]), [{ id: 2, from: 'inv-2026-00010 ', to: 'inv-2026-00010A' }])
    })

    it('leaves the next new number where it was', () => {
      assert.equal(nextInvoiceNumber('INV-2026-', ['INV-2026-01525', 'INV-2026-01525A', 'INV-2026-01600']), 'INV-2026-01601')
    })
  })

  describe('nextInvoiceNumber', () => {
    it('starts a year at 00001', () => {
      assert.equal(nextInvoiceNumber('INV-2026-', []), 'INV-2026-00001')
    })

    it('follows the highest number used, not the count or the order of the list', () => {
      assert.equal(nextInvoiceNumber('INV-2026-', ['INV-2026-01525', 'INV-2026-00903', 'INV-2026-01524']), 'INV-2026-01526')
    })

    it('moves on after a number that was given out twice', () => {
      assert.equal(nextInvoiceNumber('INV-2026-', ['INV-2026-01525', 'INV-2026-01525']), 'INV-2026-01526')
    })

    it('ignores numbers it cannot read', () => {
      assert.equal(nextInvoiceNumber('INV-2026-', ['INV-2026-01525A', 'INV-2026-', 'INV-2026-00007']), 'INV-2026-01526')
      assert.equal(nextInvoiceNumber('INV-2026-', ['INV-2026-abc']), 'INV-2026-00001')
    })
  })

  describe('oneAtATime', () => {
    it('never lets two jobs read the highest number at the same moment', async () => {
      const used: string[] = []
      let running = 0
      let mostAtOnce = 0
      const numberOneInvoice = () => oneAtATime(async () => {
        mostAtOnce = Math.max(mostAtOnce, ++running)
        const number = nextInvoiceNumber('INV-2026-', used)
        await new Promise(resolve => setTimeout(resolve, 5)) // the save takes a moment
        used.push(number)
        running--
        return number
      })
      const numbers = await Promise.all(Array.from({ length: 12 }, numberOneInvoice))
      assert.equal(mostAtOnce, 1)
      assert.equal(new Set(numbers).size, 12)
      assert.equal(numbers[11], 'INV-2026-00012')
    })

    it('carries on after a job that failed', async () => {
      await assert.rejects(oneAtATime(async () => { throw new Error('database went away') }))
      assert.equal(await oneAtATime(async () => 'next one still runs'), 'next one still runs')
    })
  })
})
