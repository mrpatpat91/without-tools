import { describe, expect, it } from 'vitest'
import {
  checkWcagContrast,
  formatColor,
  generateTailwindScale,
  parseColor,
  scaleToCssVars,
  scaleToTailwindJson,
} from './color-convert'

describe('color-convert', () => {
  it('parses HEX, RGB, HSL, and OKLCH inputs accurately', () => {
    expect(parseColor('#3b82f6')).toEqual({ r: 59, g: 130, b: 246 })
    expect(parseColor('#fff')).toEqual({ r: 255, g: 255, b: 255 })
    expect(parseColor('rgb(59, 130, 246)')).toEqual({ r: 59, g: 130, b: 246 })
    expect(parseColor('hsl(0, 100%, 50%)')).toEqual({ r: 255, g: 0, b: 0 })
    const fromOklch = parseColor('oklch(62.3% 0.214 259.8)')
    expect(fromOklch).not.toBeNull()
    expect(fromOklch!.b).toBeGreaterThan(200)
  })

  it('generates an 11-step Tailwind OKLCH palette (50..950) and exports CSS/JSON', () => {
    const scale = generateTailwindScale({ r: 59, g: 130, b: 246 })
    expect(scale).toHaveLength(11)
    expect(scale[0].step).toBe(50)
    expect(scale[10].step).toBe(950)
    expect(scaleToCssVars(scale, 'primary')).toContain('--color-primary-500:')
    expect(JSON.parse(scaleToTailwindJson(scale, 'primary')).primary['500']).toMatch(/^#[0-9a-f]{6}$/)
  })

  it('computes WCAG 2.1 contrast ratios and pass/fail flags', () => {
    const bw = checkWcagContrast({ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 })
    expect(bw.ratio).toBe(21)
    expect(bw.aaaNormal).toBe(true)
    expect(bw.aaUi).toBe(true)

    const low = checkWcagContrast({ r: 200, g: 200, b: 200 }, { r: 255, g: 255, b: 255 })
    expect(low.aaNormal).toBe(false)
    expect(low.aaLarge).toBe(false)
  })

  it('formats all color spaces consistently', () => {
    const fmt = formatColor({ r: 59, g: 130, b: 246 })
    expect(fmt.hex).toBe('#3b82f6')
    expect(fmt.rgbString).toBe('rgb(59, 130, 246)')
    expect(fmt.hslString).toContain('hsl(')
    expect(fmt.oklchString).toContain('oklch(')
  })
})
