import { describe, expect, it } from 'vitest'
import { calculateCustomWatermarkLayout } from './pdf-watermark'

describe('custom watermark layout', () => {
  it('centres rotated content on the page', () => {
    const layout = calculateCustomWatermarkLayout(600, 800, 5, 1, 'diagonal', 30, 100)
    const w = 5 * layout.size
    const h = layout.size
    const r = Math.PI / 6
    expect(layout.x + Math.cos(r) * w / 2 - Math.sin(r) * h / 2).toBeCloseTo(300, 5)
    expect(layout.y + Math.sin(r) * w / 2 + Math.cos(r) * h / 2).toBeCloseTo(400, 5)
    expect(layout.rotation).toBeCloseTo(30)
  })

  it('scales with the size percentage and clamps it', () => {
    const base = calculateCustomWatermarkLayout(600, 800, 5, 1, 'diagonal', 0, 100).size
    expect(calculateCustomWatermarkLayout(600, 800, 5, 1, 'diagonal', 0, 50).size).toBeCloseTo(base / 2)
    expect(calculateCustomWatermarkLayout(600, 800, 5, 1, 'diagonal', 0, 9999).size).toBeCloseTo(base * 3)
  })

  it('keeps the corner watermark inside the page', () => {
    const layout = calculateCustomWatermarkLayout(600, 800, 5, 1, 'bottom-right', 0, 100)
    expect(layout.x + 5 * layout.size).toBeLessThanOrEqual(600)
    expect(layout.y).toBeGreaterThanOrEqual(0)
  })
})
