import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { calculateBadgeMetrics } from '../tools/ki'

describe('AI badge geometry', () => {
  it.each(['xs', 'min', 'std'])('scales every badge dimension strictly proportionally for %s', (size) => {
    const small = calculateBadgeMetrics(80, 120, size)
    const large = calculateBadgeMetrics(800, 1200, size)

    for (const key of Object.keys(small) as Array<keyof typeof small>) {
      expect(large[key]).toBeCloseTo(small[key] * 10, 12)
    }
  })

  it('does not impose a font or stroke pixel floor', () => {
    const metrics = calculateBadgeMetrics(1, 1, 'xs')
    const source = readFileSync(new URL('../tools/ki.ts', import.meta.url), 'utf8')

    expect(metrics.fontSize).toBe(0.011)
    expect(metrics.lineWidth).toBeCloseTo(0.00066, 12)
    expect(source).not.toMatch(/Math\.max\(\s*1\s*,\s*Math\.round\(canvas\.width/)
    expect(source).not.toMatch(/Math\.max\(\s*\.5\s*,\s*fontSize/)
  })
})
