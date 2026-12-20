export interface RgbColor {
  r: number
  g: number
  b: number
}

export interface HslColor {
  h: number
  s: number
  l: number
}

export const COLOR_SCHEME_IDS = [
  'complementary',
  'analogous',
  'triad',
  'split-complementary',
  'tetradic',
  'square',
  'monochromatic',
] as const

export type ColorSchemeId = typeof COLOR_SCHEME_IDS[number]

const SCHEME_HUE_OFFSETS: Readonly<Record<Exclude<ColorSchemeId, 'monochromatic'>, readonly number[]>> = {
  complementary: [0, 180],
  analogous: [0, -30, 30],
  triad: [0, 120, 240],
  'split-complementary': [0, 150, 210],
  tetradic: [0, 60, 180, 240],
  square: [0, 90, 180, 270],
}

interface ColorBucket {
  count: number
  red: number
  green: number
  blue: number
}

export function formatHexColor(color: RgbColor): string {
  return `#${channel(color.r).toString(16).padStart(2, '0')}${channel(color.g).toString(16).padStart(2, '0')}${channel(color.b).toString(16).padStart(2, '0')}`.toUpperCase()
}

export function formatRgbColor(color: RgbColor): string {
  return `rgb(${channel(color.r)}, ${channel(color.g)}, ${channel(color.b)})`
}

export function visibleRgbColor(red: number, green: number, blue: number, alpha = 255): RgbColor {
  const opacity = channel(alpha) / 255
  return {
    r: Math.round(channel(red) * opacity + 255 * (1 - opacity)),
    g: Math.round(channel(green) * opacity + 255 * (1 - opacity)),
    b: Math.round(channel(blue) * opacity + 255 * (1 - opacity)),
  }
}

export function rgbToHsl(color: RgbColor): HslColor {
  const red = channel(color.r) / 255
  const green = channel(color.g) / 255
  const blue = channel(color.b) / 255
  const maximum = Math.max(red, green, blue)
  const minimum = Math.min(red, green, blue)
  const delta = maximum - minimum
  const lightness = (maximum + minimum) / 2
  if (delta === 0) return { h: 0, s: 0, l: lightness }

  let hue: number
  if (maximum === red) hue = 60 * (((green - blue) / delta) % 6)
  else if (maximum === green) hue = 60 * ((blue - red) / delta + 2)
  else hue = 60 * ((red - green) / delta + 4)
  const saturation = delta / (1 - Math.abs(2 * lightness - 1))
  return { h: normaliseHue(hue), s: clampUnit(saturation), l: clampUnit(lightness) }
}

export function hslToRgb(color: HslColor): RgbColor {
  const hue = normaliseHue(color.h)
  const saturation = clampUnit(color.s)
  const lightness = clampUnit(color.l)
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation
  const segment = hue / 60
  const secondary = chroma * (1 - Math.abs(segment % 2 - 1))
  let red = 0
  let green = 0
  let blue = 0
  if (segment < 1) [red, green] = [chroma, secondary]
  else if (segment < 2) [red, green] = [secondary, chroma]
  else if (segment < 3) [green, blue] = [chroma, secondary]
  else if (segment < 4) [green, blue] = [secondary, chroma]
  else if (segment < 5) [red, blue] = [secondary, chroma]
  else [red, blue] = [chroma, secondary]
  const match = lightness - chroma / 2
  return {
    r: channel((red + match) * 255),
    g: channel((green + match) * 255),
    b: channel((blue + match) * 255),
  }
}

export function createColorScheme(base: RgbColor, scheme: ColorSchemeId): RgbColor[] {
  if (!COLOR_SCHEME_IDS.includes(scheme)) throw new RangeError('Unknown color scheme.')
  const normalisedBase = { r: channel(base.r), g: channel(base.g), b: channel(base.b) }
  const hsl = rgbToHsl(normalisedBase)
  if (scheme === 'monochromatic') {
    return monochromaticLightnesses(hsl.l).map((lightness, index) => index === 0
      ? normalisedBase
      : hslToRgb({ ...hsl, l: lightness }))
  }
  return SCHEME_HUE_OFFSETS[scheme].map((offset, index) => index === 0
    ? normalisedBase
    : hslToRgb({ ...hsl, h: hsl.h + offset }))
}

export function quantizeImageColors(
  pixels: Uint8ClampedArray,
  maximumColors = 5,
  minimumDistance = 60,
): RgbColor[] {
  if (pixels.length % 4 !== 0) throw new RangeError('RGBA pixel data must contain complete pixels.')
  if (!Number.isSafeInteger(maximumColors) || maximumColors <= 0) throw new RangeError('Maximum colors must be a positive integer.')
  if (!Number.isFinite(minimumDistance) || minimumDistance < 0) throw new RangeError('Minimum color distance must not be negative.')

  const buckets = new Map<number, ColorBucket>()
  for (let offset = 0; offset < pixels.length; offset += 4) {
    const alpha = pixels[offset + 3]
    if (alpha < 16) continue
    const color = visibleRgbColor(pixels[offset], pixels[offset + 1], pixels[offset + 2], alpha)
    const key = (color.r >> 4) << 8 | (color.g >> 4) << 4 | (color.b >> 4)
    const bucket = buckets.get(key) ?? { count: 0, red: 0, green: 0, blue: 0 }
    bucket.count += 1
    bucket.red += color.r
    bucket.green += color.g
    bucket.blue += color.b
    buckets.set(key, bucket)
  }

  const candidates = [...buckets.values()]
    .map((bucket) => ({
      color: {
        r: Math.round(bucket.red / bucket.count),
        g: Math.round(bucket.green / bucket.count),
        b: Math.round(bucket.blue / bucket.count),
      },
      count: bucket.count,
    }))
    .sort((left, right) => right.count - left.count || formatHexColor(left.color).localeCompare(formatHexColor(right.color)))

  const result: RgbColor[] = []
  for (const candidate of candidates) {
    if (result.every((color) => colorDistance(color, candidate.color) >= minimumDistance)) result.push(candidate.color)
    if (result.length === maximumColors) break
  }
  return result
}

export function colorDistance(first: RgbColor, second: RgbColor): number {
  const red = channel(first.r) - channel(second.r)
  const green = channel(first.g) - channel(second.g)
  const blue = channel(first.b) - channel(second.b)
  return Math.hypot(red, green, blue)
}

function channel(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(255, Math.round(value)))
}

function normaliseHue(value: number): number {
  if (!Number.isFinite(value)) return 0
  return (value % 360 + 360) % 360
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(1, value))
}

function monochromaticLightnesses(base: number): readonly number[] {
  if (base < .35) return [base, clampUnit(base + .2), clampUnit(base + .4), clampUnit(base + .6)]
  if (base > .65) return [base, clampUnit(base - .2), clampUnit(base - .4), clampUnit(base - .6)]
  return [base, clampUnit(base - .24), clampUnit(base + .2), clampUnit(base + .38)]
}

export function paletteToCssVariables(colors: readonly RgbColor[]): string {
  const lines = colors.map((color, index) => `  --palette-${index + 1}: ${formatHexColor(color)};`)
  return `:root {\n${lines.join('\n')}\n}\n`
}

export function paletteToJson(colors: readonly RgbColor[]): string {
  const items = colors.map((color, index) => {
    const hsl = rgbToHsl(color)
    return {
      name: `palette-${index + 1}`,
      hex: formatHexColor(color),
      rgb: { r: color.r, g: color.g, b: color.b },
      hsl: { h: Math.round(hsl.h), s: Math.round(hsl.s * 100), l: Math.round(hsl.l * 100) },
    }
  })
  return `${JSON.stringify({ colors: items }, null, 2)}\n`
}
