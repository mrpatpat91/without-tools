export interface RgbColor {
  r: number // 0..255
  g: number // 0..255
  b: number // 0..255
}

export interface HslColor {
  h: number // 0..360
  s: number // 0..100
  l: number // 0..100
}

export interface OklchColor {
  l: number // 0..1
  c: number // 0..0.4
  h: number // 0..360
}

export interface ColorFormats {
  rgb: RgbColor
  hsl: HslColor
  oklch: OklchColor
  hex: string
  rgbString: string
  hslString: string
  oklchString: string
}

export interface ShadeStep {
  step: number
  hex: string
  oklch: string
}

export interface WcagResult {
  ratio: number
  aaNormal: boolean
  aaaNormal: boolean
  aaLarge: boolean
  aaaLarge: boolean
  aaUi: boolean
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

function round(v: number, decimals = 0): number {
  const f = 10 ** decimals
  return Math.round(v * f) / f
}

// ---------------------------------------------------------------------------
// sRGB <-> Linear sRGB <-> OKLab <-> OKLCH
// ---------------------------------------------------------------------------

function srgbToLinear(c: number): number {
  const v = c / 255
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}

function linearToSrgb(c: number): number {
  const clamped = clamp(c, 0, 1)
  const v = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * (clamped ** (1 / 2.4)) - 0.055
  return Math.round(clamp(v, 0, 1) * 255)
}

export function rgbToHex({ r, g, b }: RgbColor): string {
  const toHex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0')
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

export function rgbToHsl({ r, g, b }: RgbColor): HslColor {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const d = max - min
  let h = 0
  const l = (max + min) / 2
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1))

  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6
    else if (max === gn) h = (bn - rn) / d + 2
    else h = (rn - gn) / d + 4
    h *= 60
    if (h < 0) h += 360
  }

  return { h: round(h, 1), s: round(s * 100, 1), l: round(l * 100, 1) }
}

export function hslToRgb({ h, s, l }: HslColor): RgbColor {
  const hn = ((h % 360) + 360) % 360
  const sn = clamp(s, 0, 100) / 100
  const ln = clamp(l, 0, 100) / 100
  const c = (1 - Math.abs(2 * ln - 1)) * sn
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1))
  const m = ln - c / 2
  let r1 = 0
  let g1 = 0
  let b1 = 0

  if (hn < 60) [r1, g1, b1] = [c, x, 0]
  else if (hn < 120) [r1, g1, b1] = [x, c, 0]
  else if (hn < 180) [r1, g1, b1] = [0, c, x]
  else if (hn < 240) [r1, g1, b1] = [0, x, c]
  else if (hn < 300) [r1, g1, b1] = [x, 0, c]
  else [r1, g1, b1] = [c, 0, x]

  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  }
}

export function rgbToOklch({ r, g, b }: RgbColor): OklchColor {
  const lr = srgbToLinear(r)
  const lg = srgbToLinear(g)
  const lb = srgbToLinear(b)

  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)

  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s
  const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s
  const bVal = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s

  const C = Math.sqrt(a * a + bVal * bVal)
  let H = (Math.atan2(bVal, a) * 180) / Math.PI
  if (H < 0) H += 360

  return {
    l: round(clamp(L, 0, 1), 4),
    c: round(C, 4),
    h: C < 0.0001 ? 0 : round(H, 1),
  }
}

export function oklchToRgb({ l, c, h }: OklchColor): RgbColor {
  const rad = (h * Math.PI) / 180
  const a = c * Math.cos(rad)
  const bVal = c * Math.sin(rad)

  const l_ = l + 0.3963377774 * a + 0.2158037573 * bVal
  const m_ = l - 0.1055613458 * a - 0.0638541728 * bVal
  const s_ = l - 0.0894841775 * a - 1.2914855480 * bVal

  const l3 = l_ * l_ * l_
  const m3 = m_ * m_ * m_
  const s3 = s_ * s_ * s_

  const lr = +4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3
  const lg = -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3
  const lb = -0.0041960863 * l3 - 0.7034186147 * m3 + 1.7076147010 * s3

  return {
    r: linearToSrgb(lr),
    g: linearToSrgb(lg),
    b: linearToSrgb(lb),
  }
}

// ---------------------------------------------------------------------------
// Parsing & Formatting
// ---------------------------------------------------------------------------

export function parseColor(input: string): RgbColor | null {
  const s = input.trim().toLowerCase()
  if (!s) return null

  // HEX: #rgb, #rgba, #rrggbb or #rrggbbaa
  const hexMatch = s.match(/^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/)
  if (hexMatch) {
    const raw = hexMatch[1]
    const full = raw.length === 3 || raw.length === 4
      ? raw[0] + raw[0] + raw[1] + raw[1] + raw[2] + raw[2]
      : raw.slice(0, 6)
    return {
      r: parseInt(full.slice(0, 2), 16),
      g: parseInt(full.slice(2, 4), 16),
      b: parseInt(full.slice(4, 6), 16),
    }
  }

  // RGB: rgb(r, g, b) or rgb(r g b)
  const rgbMatch = s.match(/^rgba?\(\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)(?:\s*[,/]\s*[0-9.%]+)?\s*\)$/)
  if (rgbMatch) {
    return {
      r: clamp(Math.round(Number(rgbMatch[1])), 0, 255),
      g: clamp(Math.round(Number(rgbMatch[2])), 0, 255),
      b: clamp(Math.round(Number(rgbMatch[3])), 0, 255),
    }
  }

  // HSL: hsl(h, s%, l%) or hsl(h s% l%)
  const hslMatch = s.match(/^hsla?\(\s*(-?[0-9.]+)(?:deg)?\s*[,\s]\s*([0-9.]+)%\s*[,\s]\s*([0-9.]+)%(?:\s*[,/]\s*[0-9.%]+)?\s*\)$/)
  if (hslMatch) {
    return hslToRgb({
      h: Number(hslMatch[1]),
      s: Number(hslMatch[2]),
      l: Number(hslMatch[3]),
    })
  }

  // OKLCH: oklch(L C H) or oklch(L% C H)
  const oklchMatch = s.match(/^oklch\(\s*([0-9.]+)(%?)\s+([0-9.]+)\s+(-?[0-9.]+)(?:deg)?(?:\s*\/\s*[0-9.%]+)?\s*\)$/)
  if (oklchMatch) {
    const lRaw = Number(oklchMatch[1])
    const l = oklchMatch[2] === '%' ? lRaw / 100 : lRaw
    return oklchToRgb({
      l: clamp(l, 0, 1),
      c: clamp(Number(oklchMatch[3]), 0, 0.5),
      h: ((Number(oklchMatch[4]) % 360) + 360) % 360,
    })
  }

  return null
}

export function formatColor(rgb: RgbColor): ColorFormats {
  const hsl = rgbToHsl(rgb)
  const oklch = rgbToOklch(rgb)
  const hex = rgbToHex(rgb)
  return {
    rgb,
    hsl,
    oklch,
    hex,
    rgbString: `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`,
    hslString: `hsl(${hsl.h}, ${hsl.s}%, ${hsl.l}%)`,
    oklchString: `oklch(${round(oklch.l * 100, 1)}% ${oklch.c} ${oklch.h})`,
  }
}

// ---------------------------------------------------------------------------
// 11-step Tailwind-style OKLCH Shade Scale (50..950)
// ---------------------------------------------------------------------------

const TAILWIND_STEPS: Array<{ step: number; l: number; cScale: number }> = [
  { step: 50, l: 0.97, cScale: 0.16 },
  { step: 100, l: 0.93, cScale: 0.32 },
  { step: 200, l: 0.86, cScale: 0.52 },
  { step: 300, l: 0.77, cScale: 0.74 },
  { step: 400, l: 0.67, cScale: 0.92 },
  { step: 500, l: 0.58, cScale: 1.0 },
  { step: 600, l: 0.49, cScale: 0.96 },
  { step: 700, l: 0.41, cScale: 0.86 },
  { step: 800, l: 0.33, cScale: 0.72 },
  { step: 900, l: 0.26, cScale: 0.56 },
  { step: 950, l: 0.18, cScale: 0.40 },
]

export function generateTailwindScale(rgb: RgbColor): ShadeStep[] {
  const base = rgbToOklch(rgb)
  return TAILWIND_STEPS.map(({ step, l, cScale }) => {
    const c = round(base.c * cScale, 4)
    const shadeRgb = oklchToRgb({ l, c, h: base.h })
    return {
      step,
      hex: rgbToHex(shadeRgb),
      oklch: `oklch(${round(l * 100, 1)}% ${c} ${base.h})`,
    }
  })
}

export function scaleToCssVars(scale: ShadeStep[], name = 'brand'): string {
  const lines = scale.map((s) => `  --color-${name}-${s.step}: ${s.hex};`)
  return `:root {\n${lines.join('\n')}\n}`
}

export function scaleToTailwindJson(scale: ShadeStep[], name = 'brand'): string {
  const map: Record<string, string> = {}
  for (const s of scale) map[String(s.step)] = s.hex
  return JSON.stringify({ [name]: map }, null, 2)
}

// ---------------------------------------------------------------------------
// WCAG 2.1 Contrast
// ---------------------------------------------------------------------------

export function relativeLuminance({ r, g, b }: RgbColor): number {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b)
}

export function checkWcagContrast(fg: RgbColor, bg: RgbColor): WcagResult {
  const l1 = relativeLuminance(fg)
  const l2 = relativeLuminance(bg)
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  const ratio = round((lighter + 0.05) / (darker + 0.05), 2)
  return {
    ratio,
    aaNormal: ratio >= 4.5,
    aaaNormal: ratio >= 7.0,
    aaLarge: ratio >= 3.0,
    aaaLarge: ratio >= 4.5,
    aaUi: ratio >= 3.0,
  }
}
