import { describe, expect, it } from 'vitest'
import { PASSPORT_PRESETS, passportSheetGrid } from '../tools/passport'
import {
  clampPassportTransform,
  computeCoverScale,
  computePanBounds,
  computePassportDrawPlan,
  createInitialPassportTransform,
  zoomPassportTransformAt,
} from './passport-math'

describe('passport math', () => {
  it('computes cover-fit scale so image always covers the biometric frame', () => {
    // Tall portrait in 35x45 frame
    const scaleTall = computeCoverScale({ width: 1000, height: 2000 }, { width: 413, height: 531 })
    expect(scaleTall).toBeCloseTo(413 / 1000, 6)
    expect(1000 * scaleTall).toBeGreaterThanOrEqual(413)
    expect(2000 * scaleTall).toBeGreaterThanOrEqual(531)

    // Wide landscape in 35x45 frame
    const scaleWide = computeCoverScale({ width: 2000, height: 1000 }, { width: 413, height: 531 })
    expect(scaleWide).toBeCloseTo(531 / 1000, 6)
    expect(2000 * scaleWide).toBeGreaterThanOrEqual(413)
    expect(1000 * scaleWide).toBeGreaterThanOrEqual(531)
  })

  it('biases initial vertical framing upward (y = 0.25) for tall portraits', () => {
    const image = { width: 1000, height: 2000 }
    const frame = { width: 400, height: 500 }
    const initial = createInitialPassportTransform(image, frame)
    const { maxPanX, maxPanY } = computePanBounds(image, frame, 1)

    expect(initial.zoom).toBe(1)
    expect(initial.rotationDeg).toBe(0)
    expect(initial.panX).toBe(0)
    expect(maxPanX).toBe(0)
    expect(maxPanY).toBeCloseTo(0.3, 6)
    expect(initial.panY).toBeCloseTo(0.15, 6)
  })

  it('clamps pan, zoom, and rotation within valid bounds', () => {
    const image = { width: 1000, height: 1000 }
    const frame = { width: 400, height: 400 }

    const clampedAt1x = clampPassportTransform(
      { zoom: 0.5, panX: 0.8, panY: -0.9, rotationDeg: 25 },
      image,
      frame,
    )
    expect(clampedAt1x.zoom).toBe(1)
    expect(clampedAt1x.panX).toBe(0)
    expect(clampedAt1x.panY).toBe(0)
    expect(clampedAt1x.rotationDeg).toBe(15)

    const clampedAt2x = clampPassportTransform(
      { zoom: 2, panX: 0.9, panY: -0.9, rotationDeg: -22 },
      image,
      frame,
    )
    expect(clampedAt2x.zoom).toBe(2)
    expect(clampedAt2x.panX).toBeCloseTo(0.5, 6)
    expect(clampedAt2x.panY).toBeCloseTo(-0.5, 6)
    expect(clampedAt2x.rotationDeg).toBe(-15)
  })

  it('keeps focal point anchored when zooming around a point', () => {
    const image = { width: 1000, height: 1000 }
    const frame = { width: 400, height: 400 }
    const start = { zoom: 1.5, panX: 0, panY: 0, rotationDeg: 0 }
    const zoomed = zoomPassportTransformAt(start, 3, 0.2, -0.1, image, frame)

    expect(zoomed.zoom).toBe(3)
    // fx - (fx - panX) * (3 / 1.5) = 0.2 - 0.4 = -0.2
    expect(zoomed.panX).toBeCloseTo(-0.2, 6)
    expect(zoomed.panY).toBeCloseTo(0.1, 6)
  })

  it('maps preview and 300-DPI export identically via normalized draw plan', () => {
    const image = { width: 1200, height: 1600 }
    const previewFrame = { width: 340, height: 437 }
    const exportFrame = { width: 413, height: 531 }
    const transform = { zoom: 1.4, panX: -0.08, panY: 0.12, rotationDeg: -3.5 }

    const previewPlan = computePassportDrawPlan(transform, image, previewFrame)
    const exportPlan = computePassportDrawPlan(transform, image, exportFrame)

    expect(previewPlan.rotationRad).toBeCloseTo((-3.5 * Math.PI) / 180, 6)
    expect(exportPlan.rotationRad).toBeCloseTo(previewPlan.rotationRad, 6)
    expect(previewPlan.centerX / previewFrame.width).toBeCloseTo(exportPlan.centerX / exportFrame.width, 6)
    expect(previewPlan.centerY / previewFrame.height).toBeCloseTo(exportPlan.centerY / exportFrame.height, 6)
  })

  it('computes expected print sheet grids for all passport presets', () => {
    const grids = Object.fromEntries(
      PASSPORT_PRESETS.map((preset) => [preset.id, passportSheetGrid(preset)]),
    )
    expect(grids.eu).toEqual({ columns: 2, rows: 3 })
    expect(grids.us).toEqual({ columns: 2, rows: 3 })
    expect(grids.uk).toEqual({ columns: 2, rows: 3 })
    expect(grids.visa).toEqual({ columns: 3, rows: 3 })
    expect(grids.in).toEqual({ columns: 2, rows: 4 })
  })
})
