import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { RESIZE_WIDTHS, resizableFilename, shortReason, snapWidth } from '../../src/middleware/resized-upload.js'

describe('Resized uploads', () => {
  describe('shortReason', () => {
    it('keeps the first line of an error only', () => {
      const err = new Error('\nCould not load the "sharp" module using the linux-x64 runtime\nPossible solutions:\n- Add platform-specific dependencies')
      assert.equal(shortReason(err), 'Could not load the "sharp" module using the linux-x64 runtime')
    })

    it('hides where the application is installed', () => {
      const unix = shortReason(new Error("Cannot find module '/home/someone/api/node_modules/sharp/lib/index.js' imported from /home/someone/api/dist/server.js"))
      assert.ok(!unix.includes('someone'), unix)
      assert.ok(unix.startsWith("Cannot find module '<path>'"), unix)
      const windows = shortReason(new Error('The specified module could not be found. D:\\Sites\\api\\node_modules\\sharp.node'))
      assert.ok(!windows.includes('Sites'), windows)
    })

    it('is always safe to send as a response header', () => {
      const reason = shortReason(new Error(`படம் ${'x'.repeat(500)}`))
      assert.ok(reason.length <= 140)
      assert.match(reason, /^[\x20-\x7e]+$/)
      assert.equal(shortReason(undefined), 'unknown error')
      assert.equal(shortReason(''), 'unknown error')
    })
  })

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
