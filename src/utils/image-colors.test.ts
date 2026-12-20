import { describe, expect, it } from 'vitest'
import {
  COLOR_SCHEME_IDS,
  colorDistance,
  createColorScheme,
  formatHexColor,
  formatRgbColor,
  hslToRgb,
  quantizeImageColors,
  rgbToHsl,
  visibleRgbColor,
} from './image-colors'

describe('image color formatting', () => {
  it('formats clamped and rounded channels as uppercase HEX and RGB', () => {
    expect(formatHexColor({ r: 255, g: 16.4, b: -2 })).toBe('#FF1000')
    expect(formatRgbColor({ r: 260, g: 16.6, b: Number.NaN })).toBe('rgb(255, 17, 0)')
  })

  it('composites translucent pixels over the white preview background', () => {
    expect(visibleRgbColor(0, 0, 0, 128)).toEqual({ r: 127, g: 127, b: 127 })
    expect(visibleRgbColor(12, 34, 56, 255)).toEqual({ r: 12, g: 34, b: 56 })
  })

  it('calculates an RGB distance after normalising channels', () => {
    expect(colorDistance({ r: 0, g: 0, b: 0 }, { r: 3, g: 4, b: 0 })).toBe(5)
  })
})

describe('image palette quantisation', () => {
  it('returns the most frequent clearly distinct visible colors', () => {
    const pixels = rgbaPixels([
      ...repeat([240, 0, 0, 255], 8),
      ...repeat([0, 224, 0, 255], 6),
      ...repeat([0, 0, 208, 255], 4),
      ...repeat([248, 8, 8, 255], 3),
      ...repeat([0, 0, 0, 0], 20),
    ])
    expect(quantizeImageColors(pixels, 5, 60)).toEqual([
      { r: 242, g: 2, b: 2 },
      { r: 0, g: 224, b: 0 },
      { r: 0, g: 0, b: 208 },
    ])
  })

  it('keeps frequent shades apart only when their distance is large enough', () => {
    const pixels = rgbaPixels([
      ...repeat([240, 0, 0, 255], 5),
      ...repeat([176, 0, 0, 255], 4),
      ...repeat([0, 0, 0, 255], 3),
    ])
    expect(quantizeImageColors(pixels, 5, 70)).toEqual([
      { r: 240, g: 0, b: 0 },
      { r: 0, g: 0, b: 0 },
    ])
  })

  it('validates pixel data and quantisation options', () => {
    expect(() => quantizeImageColors(new Uint8ClampedArray(3))).toThrow(RangeError)
    expect(() => quantizeImageColors(new Uint8ClampedArray(4), 0)).toThrow(RangeError)
    expect(() => quantizeImageColors(new Uint8ClampedArray(4), 5, -1)).toThrow(RangeError)
  })
})

describe('image color schemes', () => {
  it('converts canonical RGB and HSL colors', () => {
    expect(rgbToHsl({ r: 255, g: 0, b: 0 })).toEqual({ h: 0, s: 1, l: .5 })
    expect(rgbToHsl({ r: 0, g: 0, b: 255 })).toEqual({ h: 240, s: 1, l: .5 })
    expect(rgbToHsl({ r: 128, g: 128, b: 128 })).toEqual({ h: 0, s: 0, l: 128 / 255 })
    expect(hslToRgb({ h: 120, s: 1, l: .25 })).toEqual({ r: 0, g: 128, b: 0 })
    expect(hslToRgb({ h: -60, s: 1, l: .5 })).toEqual({ r: 255, g: 0, b: 255 })
  })

  it('round-trips a non-primary color within one channel step', () => {
    const source = { r: 31, g: 143, b: 212 }
    const result = hslToRgb(rgbToHsl(source))
    expect(colorDistance(source, result)).toBeLessThanOrEqual(1)
  })

  it('creates the fixed-angle schemes with the base color first', () => {
    const red = { r: 255, g: 0, b: 0 }
    expect(createColorScheme(red, 'complementary').map(formatHexColor)).toEqual(['#FF0000', '#00FFFF'])
    expect(createColorScheme(red, 'analogous').map(formatHexColor)).toEqual(['#FF0000', '#FF0080', '#FF8000'])
    expect(createColorScheme(red, 'triad').map(formatHexColor)).toEqual(['#FF0000', '#00FF00', '#0000FF'])
    expect(createColorScheme(red, 'split-complementary').map(formatHexColor)).toEqual(['#FF0000', '#00FF80', '#0080FF'])
    expect(createColorScheme(red, 'tetradic').map(formatHexColor)).toEqual(['#FF0000', '#FFFF00', '#00FFFF', '#0000FF'])
    expect(createColorScheme(red, 'square').map(formatHexColor)).toEqual(['#FF0000', '#80FF00', '#00FFFF', '#8000FF'])
  })

  it('creates four monochromatic lightness variants without changing the base', () => {
    const base = { r: 32, g: 96, b: 160 }
    const colors = createColorScheme(base, 'monochromatic')
    expect(colors).toHaveLength(4)
    expect(colors[0]).toEqual(base)
    const hues = colors.map((color) => rgbToHsl(color).h)
    expect(hues.every((hue) => Math.abs(hue - hues[0]) < 1)).toBe(true)
    expect(new Set(colors.map(formatHexColor)).size).toBe(4)
  })

  it('supports every exposed scheme and rejects unknown values', () => {
    for (const scheme of COLOR_SCHEME_IDS) {
      expect(createColorScheme({ r: 20, g: 40, b: 60 }, scheme)[0]).toEqual({ r: 20, g: 40, b: 60 })
    }
    expect(() => createColorScheme({ r: 20, g: 40, b: 60 }, 'unknown' as never)).toThrow(RangeError)
  })
})

function repeat(pixel: number[], count: number): number[][] {
  return Array.from({ length: count }, () => pixel)
}

function rgbaPixels(pixels: number[][]): Uint8ClampedArray {
  return new Uint8ClampedArray(pixels.flat())
}
