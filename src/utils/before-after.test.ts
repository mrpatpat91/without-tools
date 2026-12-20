import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  clampSplit,
  computeComparisonCanvasSize,
  pointerClientXToSplit,
} from './before-after'

describe('before-after comparison helpers', () => {
  it('clamps split ratio to [0, 1] and falls back to 0.5 on non-finite input', () => {
    expect(clampSplit(-0.4)).toBe(0)
    expect(clampSplit(0)).toBe(0)
    expect(clampSplit(0.35)).toBe(0.35)
    expect(clampSplit(1.8)).toBe(1)
    expect(clampSplit(Number.NaN)).toBe(0.5)
    expect(clampSplit(Number.POSITIVE_INFINITY)).toBe(0.5)
  })

  it('bounds comparison canvas dimensions while preserving aspect ratio', () => {
    expect(computeComparisonCanvasSize(800, 600, 1600)).toEqual({ width: 800, height: 600 })
    expect(computeComparisonCanvasSize(4000, 2000, 1600)).toEqual({ width: 1600, height: 800 })
    expect(computeComparisonCanvasSize(1000, 3200, 1600)).toEqual({ width: 500, height: 1600 })
    expect(computeComparisonCanvasSize(0, -10, 1600)).toEqual({ width: 1, height: 1 })
  })

  it('maps pointer clientX coordinates to bounded split ratios', () => {
    expect(pointerClientXToSplit(100, 100, 400)).toBe(0)
    expect(pointerClientXToSplit(300, 100, 400)).toBe(0.5)
    expect(pointerClientXToSplit(500, 100, 400)).toBe(1)
    expect(pointerClientXToSplit(50, 100, 400)).toBe(0)
    expect(pointerClientXToSplit(650, 100, 400)).toBe(1)
    expect(pointerClientXToSplit(200, 100, 0)).toBe(0.5)
  })

  it('uses zero inline style attributes for strict CSP compliance', () => {
    const source = readFileSync(new URL('./before-after.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/\bstyle\s*=/)
    expect(source).not.toMatch(/\.style\./)
    expect(source).toContain('before-after-stage')
    expect(source).toContain('before-after-range')
  })
})
