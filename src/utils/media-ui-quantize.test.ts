import { describe, expect, it } from 'vitest'
import { GifWriter, inspectGif } from './local-gif'
import { medianCutPalette, padPalette256, quantizeFrame, quantizeToPalette } from './media-ui-quantize'

describe('median-cut quantizer and Floyd-Steinberg dithering', () => {
  it('produces exact colours when input has fewer than maxColors distinct colours', () => {
    const rgba = new Uint8ClampedArray([
      255, 0, 0, 255,
      0, 255, 0, 255,
      0, 0, 255, 255,
      255, 255, 0, 255,
    ])
    const palette = medianCutPalette(rgba, 256)
    expect(palette.length).toBe(12) // 4 colours × 3 channels
    const colours = new Set<string>()
    for (let i = 0; i < palette.length; i += 3) {
      colours.add(`${palette[i]},${palette[i + 1]},${palette[i + 2]}`)
    }
    expect(colours).toEqual(new Set(['255,0,0', '0,255,0', '0,0,255', '255,255,0']))
  })

  it('caps rich gradients to at most maxColors (<=256) entries', () => {
    const width = 64
    const height = 64
    const rgba = new Uint8ClampedArray(width * height * 4)
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4
        rgba[i] = x * 4
        rgba[i + 1] = y * 4
        rgba[i + 2] = ((x + y) * 2) & 255
        rgba[i + 3] = 255
      }
    }
    const palette = medianCutPalette(rgba, 256)
    expect(palette.length % 3).toBe(0)
    expect(palette.length / 3).toBeGreaterThan(64)
    expect(palette.length / 3).toBeLessThanOrEqual(256)

    const small = medianCutPalette(rgba, 16)
    expect(small.length / 3).toBeLessThanOrEqual(16)
    expect(padPalette256(small).length).toBe(768)
  })

  it('distributes quantization error with Floyd-Steinberg dithering so average brightness is preserved', () => {
    // Mid-grey 16x16 image quantized onto a 2-colour black/white palette:
    // Without dithering every pixel maps to one solid colour; with dithering,
    // black and white pixels alternate so the spatial average approaches 128.
    const width = 16
    const height = 16
    const rgba = new Uint8ClampedArray(width * height * 4)
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = 128
      rgba[i + 1] = 128
      rgba[i + 2] = 128
      rgba[i + 3] = 255
    }
    const bwPalette = Uint8Array.of(0, 0, 0, 255, 255, 255)
    const noDither = quantizeToPalette(rgba, width, height, bwPalette, false)
    const withDither = quantizeToPalette(rgba, width, height, bwPalette, true)

    const uniqueNoDither = new Set(noDither)
    const uniqueWithDither = new Set(withDither)
    expect(uniqueNoDither.size).toBe(1)
    expect(uniqueWithDither).toEqual(new Set([0, 1]))

    const whiteFraction = withDither.reduce((sum, idx) => sum + idx, 0) / withDither.length
    expect(whiteFraction).toBeGreaterThan(0.35)
    expect(whiteFraction).toBeLessThan(0.65)
  })

  it('quantizes RGBA frames and writes structurally valid dithered GIF89a bytes', () => {
    const width = 8
    const height = 8
    const rgba = new Uint8ClampedArray(width * height * 4)
    for (let i = 0; i < width * height; i += 1) {
      rgba[i * 4] = (i * 4) & 255
      rgba[i * 4 + 1] = 120
      rgba[i * 4 + 2] = 255 - ((i * 4) & 255)
      rgba[i * 4 + 3] = 255
    }
    const q = quantizeFrame(rgba, width, height, { dither: true, maxColors: 32 })
    expect(q.indices.length).toBe(width * height)
    expect(q.palette.length / 3).toBeLessThanOrEqual(32)

    const writer = new GifWriter(width, height, 10)
    writer.addRgba(rgba, 10, { dither: true })
    writer.addRgba(rgba, 12, { dither: false })
    const bytes = writer.finish()
    expect(inspectGif(bytes)).toEqual({
      width,
      height,
      frames: 2,
      looped: true,
      delaysCentiseconds: [10, 12],
      duration: 0.22,
    })
  })
})
