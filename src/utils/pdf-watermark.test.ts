import { describe, expect, it } from 'vitest'
import { calculatePdfWatermarkLayout } from './pdf-watermark'

describe('PDF watermark layout', () => {
  it('centres the rotated text bounds on an upright page', () => {
    const layout = calculatePdfWatermarkLayout(600, 800, 5, 1, 'diagonal')
    const width = 5 * layout.fontSize
    const height = layout.fontSize
    const radians = Math.PI / 4
    const centreX = layout.x + Math.cos(radians) * width / 2 - Math.sin(radians) * height / 2
    const centreY = layout.y + Math.sin(radians) * width / 2 + Math.cos(radians) * height / 2

    expect(centreX).toBeCloseTo(300)
    expect(centreY).toBeCloseTo(400)
    expect(layout.rotation).toBe(45)
  })

  it('keeps a bottom-right watermark inside the visible page margin', () => {
    const layout = calculatePdfWatermarkLayout(600, 800, 5, 1, 'bottom-right')
    const margin = 24
    expect(layout.x + 5 * layout.fontSize).toBeCloseTo(600 - margin)
    expect(layout.y).toBeCloseTo(margin)
    expect(layout.rotation).toBe(0)
  })

  it('maps bottom-right placement to the visible corner of a rotated page', () => {
    const layout = calculatePdfWatermarkLayout(600, 800, 5, 1, 'bottom-right', 90)
    const visualX = layout.y
    const visualY = 600 - layout.x
    const margin = 24

    expect(visualX + 5 * layout.fontSize).toBeCloseTo(800 - margin)
    expect(visualY).toBeCloseTo(margin)
    expect(layout.rotation).toBe(90)
  })

  it('shrinks long text to the available width and rejects invalid geometry', () => {
    const layout = calculatePdfWatermarkLayout(300, 400, 1_000, 1, 'bottom-right')
    expect(layout.x).toBeCloseTo(12)
    expect(layout.x + 1_000 * layout.fontSize).toBeCloseTo(288)
    expect(() => calculatePdfWatermarkLayout(0, 400, 10, 1, 'diagonal')).toThrow()
    expect(() => calculatePdfWatermarkLayout(300, 400, 10, 1, 'diagonal', 45)).toThrow()
  })
})
