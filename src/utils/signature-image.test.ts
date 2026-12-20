import { describe, expect, it } from 'vitest'
import {
  MAX_SIGNATURE_IMAGE_PIXELS,
  VISIBLE_SIGNATURE_ALPHA,
  detectSignatureRasterKind,
  findVisibleAlphaBounds,
  removeSignatureBackground,
} from './signature-image'

describe('signature raster detection', () => {
  it('recognizes PNG, JPEG and WebP from complete magic bytes', () => {
    expect(detectSignatureRasterKind(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('png')
    expect(detectSignatureRasterKind(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg')
    expect(detectSignatureRasterKind(Uint8Array.from([
      0x52, 0x49, 0x46, 0x46, 0x04, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]))).toBe('webp')
  })

  it('rejects extensions, partial signatures and other RIFF files', () => {
    expect(detectSignatureRasterKind(new TextEncoder().encode('signature.png'))).toBeNull()
    expect(detectSignatureRasterKind(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]))).toBeNull()
    expect(detectSignatureRasterKind(Uint8Array.from([
      0x52, 0x49, 0x46, 0x46, 0x04, 0x00, 0x00, 0x00, 0x41, 0x56, 0x49, 0x20,
    ]))).toBeNull()
  })
})

describe('signature image background removal', () => {
  it('turns white and near-white backgrounds transparent with soft alpha edges', () => {
    const input = rgba(
      [255, 255, 255, 255],
      [247, 246, 245, 255],
      [220, 220, 220, 255],
      [160, 160, 160, 255],
      [0, 0, 0, 255],
    )

    const result = removeSignatureBackground(input, 5, 1)
    const alphas = [0, 1, 2, 3, 4].map((x) => result.pixels[x * 4 + 3])

    expect(alphas[0]).toBe(0)
    expect(alphas[1]).toBe(0)
    expect(alphas[2]).toBeGreaterThan(0)
    expect(alphas[2]).toBeLessThan(alphas[3])
    expect(alphas[3]).toBeLessThan(255)
    expect(alphas[4]).toBe(255)
    expect(result).toMatchObject({ backgroundRemoved: true, hadTransparency: false })
    expect(result.bounds).toEqual({ x: 2, y: 0, width: 3, height: 1 })
    expect(input).toEqual(rgba(
      [255, 255, 255, 255],
      [247, 246, 245, 255],
      [220, 220, 220, 255],
      [160, 160, 160, 255],
      [0, 0, 0, 255],
    ))
  })

  it('preserves every byte when the input already has transparency', () => {
    const input = rgba(
      [255, 255, 255, 255],
      [40, 30, 20, 180],
      [0, 0, 0, 0],
    )

    const result = removeSignatureBackground(input, 3, 1)

    expect(result.pixels).not.toBe(input)
    expect(result.pixels).toEqual(input)
    expect(result).toMatchObject({ backgroundRemoved: false, hadTransparency: true })
    expect(result.bounds).toEqual({ x: 0, y: 0, width: 2, height: 1 })
  })

  it('keeps coloured ink while removing its white matte', () => {
    const result = removeSignatureBackground(rgba([120, 150, 220, 255]), 1, 1)

    expect(result.pixels[3]).toBeGreaterThan(0)
    expect(result.pixels[3]).toBeLessThan(255)
    expect(result.pixels[2]).toBeGreaterThan(result.pixels[1])
    expect(result.pixels[1]).toBeGreaterThan(result.pixels[0])
  })

  it('rejects an all-white image while keeping a one-pixel-wide stroke visible', () => {
    expect(removeSignatureBackground(rgba(
      [255, 255, 255, 255],
      [255, 255, 255, 255],
    ), 2, 1).bounds).toBeNull()

    const stroke = removeSignatureBackground(rgba(
      [255, 255, 255, 255],
      [0, 0, 0, 255],
      [255, 255, 255, 255],
      [255, 255, 255, 255],
      [0, 0, 0, 255],
      [255, 255, 255, 255],
    ), 3, 2)
    expect(stroke.bounds).toEqual({ x: 1, y: 0, width: 1, height: 2 })
  })
})

describe('signature alpha bounds', () => {
  it('returns an inclusive pixel rectangle expressed as x, y, width and height', () => {
    const pixels = new Uint8ClampedArray(4 * 3 * 4)
    pixels[(0 * 4 + 3) * 4 + 3] = VISIBLE_SIGNATURE_ALPHA
    pixels[(2 * 4 + 1) * 4 + 3] = 255
    pixels[(1 * 4 + 0) * 4 + 3] = VISIBLE_SIGNATURE_ALPHA - 1

    expect(findVisibleAlphaBounds(pixels, 4, 3)).toEqual({ x: 1, y: 0, width: 3, height: 3 })
  })

  it('returns null when no alpha reaches the visibility threshold', () => {
    const pixels = rgba([0, 0, 0, VISIBLE_SIGNATURE_ALPHA - 1])
    expect(findVisibleAlphaBounds(pixels, 1, 1)).toBeNull()
  })

  it('validates dimensions, buffer length, thresholds and the pixel limit', () => {
    expect(() => findVisibleAlphaBounds(new Uint8ClampedArray(4), 0, 1)).toThrow(RangeError)
    expect(() => findVisibleAlphaBounds(new Uint8ClampedArray(3), 1, 1)).toThrow(RangeError)
    expect(() => findVisibleAlphaBounds(new Uint8ClampedArray(4), 1, 1, 0)).toThrow(RangeError)
    expect(() => removeSignatureBackground(new Uint8ClampedArray(), MAX_SIGNATURE_IMAGE_PIXELS + 1, 1)).toThrow(RangeError)
  })
})

function rgba(...pixels: Array<[number, number, number, number]>): Uint8ClampedArray {
  return new Uint8ClampedArray(pixels.flat())
}
