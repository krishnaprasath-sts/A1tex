import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { RESIZE_WIDTHS, resizableFilename, snapWidth } from '../../src/middleware/resized-upload.js'

describe('Resized uploads', () => {
  describe('snapWidth', () => {
    it('serves the next size up, so an image is never shown blurry', () => {
      assert.equal(snapWidth(300), 320)
      assert.equal(snapWidth(320), 320)
      assert.equal(snapWidth(641), 800)
    })

    it('caps very large requests at the biggest size', () => {
      assert.equal(snapWidth(5000), RESIZE_WIDTHS[RESIZE_WIDTHS.length - 1])
    })

    it('ignores a missing or meaningless width', () => {
      assert.equal(snapWidth(NaN), null)
      assert.equal(snapWidth(0), null)
      assert.equal(snapWidth(-200), null)
    })
  })

  describe('resizableFilename', () => {
    it('accepts an image in uploads or in one of its folders', () => {
      assert.equal(resizableFilename('/abc123.jpg'), 'abc123.jpg')
      assert.equal(resizableFilename('/Photo%201.PNG'), 'Photo 1.PNG')
      assert.equal(resizableFilename('/categories/silk.png'), 'categories/silk.png')
    })

    it('rejects paths that leave the uploads folder', () => {
      assert.equal(resizableFilename('/..%2F.env'), null)
      assert.equal(resizableFilename('/categories/../../secret.jpg'), null)
      assert.equal(resizableFilename('/categories%2F..%2F..%2Fsecret.jpg'), null)
      assert.equal(resizableFilename('/..\\abc.jpg'), null)
      assert.equal(resizableFilename('/categories//abc.jpg'), null)
    })

    it('rejects hidden files and files that are not photos', () => {
      assert.equal(resizableFilename('/.resized'), null)
      assert.equal(resizableFilename('/.resized/abc.jpg.w640.webp'), null)
      assert.equal(resizableFilename('/logo.svg'), null)
      assert.equal(resizableFilename('/invoice.pdf'), null)
      assert.equal(resizableFilename('/%E0%A4%A'), null)
    })
  })
})
