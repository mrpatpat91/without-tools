import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  MAX_IMAGE_SOURCE_EDGE,
  MAX_IMAGE_SOURCE_PIXELS,
  boundedImageDecodePlan,
  canAttemptBrowserHeicDecode,
  hasSafeImageDimensions,
} from './image-protocol'

describe('bounded image decode planning', () => {
  it('keeps ordinary phone photos at their original working resolution', () => {
    expect(boundedImageDecodePlan(4032, 3024, 'downscale')).toEqual({
      width: 4032,
      height: 3024,
      wasDownscaled: false,
    })
  })

  it('fits 24 and 48 megapixel camera photos into the bounded working canvas', () => {
    const twentyFourMegapixels = boundedImageDecodePlan(6000, 4000, 'downscale')
    const fortyEightMegapixels = boundedImageDecodePlan(8064, 6048, 'downscale')

    expect(twentyFourMegapixels).toEqual({ width: 4096, height: 2730, wasDownscaled: true })
    expect(fortyEightMegapixels).toEqual({ width: 4096, height: 3072, wasDownscaled: true })
    expect(hasSafeImageDimensions(twentyFourMegapixels?.width ?? 0, twentyFourMegapixels?.height ?? 0)).toBe(true)
    expect(hasSafeImageDimensions(fortyEightMegapixels?.width ?? 0, fortyEightMegapixels?.height ?? 0)).toBe(true)
  })

  it('retains rejection as the default policy for tools that did not opt in', () => {
    expect(boundedImageDecodePlan(6000, 4000, 'reject')).toBeNull()
  })

  it('rejects source dimensions beyond the explicit anti-bomb boundary', () => {
    expect(boundedImageDecodePlan(MAX_IMAGE_SOURCE_EDGE + 1, 1, 'downscale')).toBeNull()
    expect(boundedImageDecodePlan(8000, Math.floor(MAX_IMAGE_SOURCE_PIXELS / 8000) + 1, 'downscale')).toBeNull()
    expect(boundedImageDecodePlan(Number.MAX_SAFE_INTEGER, 1, 'downscale')).toBeNull()
  })

  it('fails closed when large-photo geometry is unknown and never retries an unscaled bitmap', () => {
    const worker = readFileSync(new URL('../workers/image-decode.worker.ts', import.meta.url), 'utf8')
    expect(worker).toContain("if (!dimensions && value.oversizePolicy === 'downscale')")
    const resizedPath = worker.slice(
      worker.indexOf('async function decodeResizedBitmap'),
      worker.indexOf('function isImageDecodeRequest'),
    )
    expect(resizedPath).toContain('createImageBitmap(blob, resize)')
    expect(resizedPath).toContain("imageOrientation: 'from-image'")
    expect(resizedPath).not.toMatch(/createImageBitmap\(blob\)\s*$/mu)
    expect(resizedPath).not.toContain('decodeAvif')
  })
})

describe('browser HEIC decode gating', () => {
  it('allows Safari 17+ where Apple exposes a local HEIC codec', () => {
    expect(canAttemptBrowserHeicDecode(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
      'Apple Computer, Inc.',
    )).toBe(true)
    expect(canAttemptBrowserHeicDecode(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 26_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.4 Safari/605.1.15',
      'Apple Computer, Inc.',
    )).toBe(true)
  })

  it('allows Apple WKWebView user agents that omit the Safari version token', () => {
    expect(canAttemptBrowserHeicDecode(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)',
      'Apple Computer, Inc.',
    )).toBe(true)
  })

  it('rejects browsers that do not expose a dependable native HEIC decode path', () => {
    expect(canAttemptBrowserHeicDecode(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
      'Google Inc.',
    )).toBe(false)
    expect(canAttemptBrowserHeicDecode(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/128.0.0.0 Safari/537.36',
      'Google Inc.',
    )).toBe(false)
    expect(canAttemptBrowserHeicDecode(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.0; rv:128.0) Gecko/20100101 Firefox/128.0',
      '',
    )).toBe(false)
    expect(canAttemptBrowserHeicDecode('', '')).toBe(false)
  })

  it('keeps older Safari releases out of the HEIC path', () => {
    expect(canAttemptBrowserHeicDecode(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 13_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Safari/605.1.15',
      'Apple Computer, Inc.',
    )).toBe(false)
  })
})
