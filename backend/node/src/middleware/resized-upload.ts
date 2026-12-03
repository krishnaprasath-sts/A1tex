import type { NextFunction, Request, Response } from 'express'
import fs from 'node:fs'
import path from 'node:path'

/**
 * Serves a smaller WebP copy of an uploaded image when the URL asks for a width:
 *
 *   /uploads/abc.jpg          the file as it was uploaded
 *   /uploads/abc.jpg?w=640    the same picture, at most 640 px wide, as WebP
 *
 * Each copy is made once, kept in uploads/.resized and reused. Anything that cannot be resized
 * (sharp missing on the host, unknown file, browser without WebP) falls through to the original
 * file, so asking for a width can never break an image.
 */

const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads')
const CACHE_DIR = path.join(UPLOADS_DIR, '.resized')

/** Only these widths are produced, so the cache cannot be filled with endless sizes. */
export const RESIZE_WIDTHS = [160, 320, 480, 640, 800, 1200, 1600]

const SOURCE_TYPES = new Set(['.jpg', '.jpeg', '.png', '.webp'])
const WEBP_QUALITY = 78

type Sharp = (input: string) => any
let sharpLoad: Promise<Sharp | null> | null = null
/** Why resizing is switched off on this host, in a few plain words; empty while it works. */
let unavailableReason = ''

/** The first line of an error, without file paths, short enough for a response header. */
export function shortReason(err: unknown): string {
  const message = String((err as any)?.message || err || 'unknown error')
  const firstLine = message.split(/\r?\n/).map(line => line.trim()).find(Boolean) || 'unknown error'
  return firstLine
    .replace(/[A-Za-z]:\\[^\s"']+/g, '<path>') // Windows paths
    .replace(/\/[^\s"']*\/[^\s"']*/g, '<path>') // Unix paths
    .replace(/[^\x20-\x7e]/g, '?')
    .slice(0, 140)
}

// sharp has no prebuilt binary for some older hosts; without it images are simply served unresized.
function loadSharp(): Promise<Sharp | null> {
  if (!sharpLoad) {
    sharpLoad = import('sharp')
      .then(mod => mod.default as unknown as Sharp)
      .catch(err => {
        unavailableReason = `image library not loaded: ${shortReason(err)}`
        console.warn('[resized-upload] sharp could not be loaded: uploaded images are served at their original size.', err?.message)
        return null
      })
  }
  return sharpLoad
}

// A page of new photos asks for dozens of copies at once. Only a few are made at a time, so a
// small host is not pushed out of memory; the rest wait their turn.
const MAX_RESIZES_AT_ONCE = 3
let resizing = 0
const waiting: Array<() => void> = []

async function withResizeSlot<T>(work: () => Promise<T>): Promise<T> {
  if (resizing >= MAX_RESIZES_AT_ONCE) await new Promise<void>(resolve => waiting.push(resolve))
  resizing++
  try {
    return await work()
  } finally {
    resizing--
    waiting.shift()?.()
  }
}

/** The width that will be served for a requested one: the next size up, capped at the largest. */
export function snapWidth(requested: number): number | null {
  if (!Number.isFinite(requested) || requested <= 0) return null
  return RESIZE_WIDTHS.find(width => width >= requested) ?? RESIZE_WIDTHS[RESIZE_WIDTHS.length - 1]
}

/**
 * The photo a URL path names, as a path inside uploads/ ("abc.jpg", "categories/silk.png"), or null
 * when it cannot be resized. Hidden files and folders, and anything that would step outside
 * uploads/, are refused.
 */
export function resizableFilename(urlPath: string): string | null {
  let name: string
  try {
    name = decodeURIComponent(urlPath.replace(/^\/+/, ''))
  } catch {
    return null
  }
  if (!name || name.includes('\\') || name.includes('\0')) return null
  // A part starting with a dot covers "..", ".resized" and dot-files in one test.
  if (name.split('/').some(part => !part || part.startsWith('.'))) return null
  return SOURCE_TYPES.has(path.extname(name).toLowerCase()) ? name : null
}

// Copies being made right now, so ten visitors asking for the same new size trigger one resize.
const inFlight = new Map<string, Promise<string | null>>()

async function makeCopy(filename: string, width: number): Promise<string | null> {
  const source = path.join(UPLOADS_DIR, filename)
  const target = path.join(CACHE_DIR, `${filename}.w${width}.webp`)
  if (!source.startsWith(UPLOADS_DIR + path.sep)) return null

  const sourceStat = await fs.promises.stat(source).catch(() => null)
  if (!sourceStat?.isFile()) return null
  const targetStat = await fs.promises.stat(target).catch(() => null)
  if (targetStat && targetStat.mtimeMs >= sourceStat.mtimeMs) return target

  const sharp = await loadSharp()
  if (!sharp) return null

  await fs.promises.mkdir(path.dirname(target), { recursive: true })
  // Written under a temporary name first: a request arriving mid-write never gets half a file.
  const temp = `${target}.${process.pid}.${Date.now()}.tmp`
  try {
    await withResizeSlot(() => sharp(source)
      .rotate() // apply the camera's orientation before the metadata is dropped
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: WEBP_QUALITY })
      .toFile(temp))
    await fs.promises.rename(temp, target)
    return target
  } catch (err: any) {
    await fs.promises.unlink(temp).catch(() => {})
    console.warn(`[resized-upload] could not resize ${filename} to ${width}px:`, err?.message)
    return null
  }
}

function resizedCopy(filename: string, width: number): Promise<string | null> {
  const key = `${filename}|${width}`
  let job = inFlight.get(key)
  if (!job) {
    job = makeCopy(filename, width).finally(() => inFlight.delete(key))
    inFlight.set(key, job)
  }
  return job
}

export async function serveResizedUpload(req: Request, res: Response, next: NextFunction) {
  const width = snapWidth(Number(req.query.w))
  if (!width || (req.method !== 'GET' && req.method !== 'HEAD')) return next()

  // The same URL answers with WebP or with the original, depending on what the browser accepts.
  res.vary('Accept')
  if (!String(req.headers.accept || '').includes('image/webp')) return next()

  const filename = resizableFilename(req.path)
  if (!filename) return next()

  // No smaller copy could be made, so the original goes out instead. It is cached only briefly
  // (a browser must not keep a multi-megabyte photo for this address once resizing works again),
  // and a header says why, so the cause can be read from outside the server.
  const serveOriginal = () => {
    res.setHeader('Cache-Control', 'public, max-age=300')
    res.setHeader('X-Image-Resize', `off; ${unavailableReason || 'this photo could not be resized'}`)
    next()
  }

  try {
    const file = await resizedCopy(filename, width)
    if (!file) return serveOriginal()
    res.type('image/webp')
    res.setHeader('Cache-Control', 'public, max-age=2592000, immutable')
    // The cache folder name starts with a dot, which sendFile refuses unless told otherwise.
    res.sendFile(file, { dotfiles: 'allow' }, err => {
      if (err && !res.headersSent) serveOriginal()
    })
  } catch {
    serveOriginal()
  }
}
