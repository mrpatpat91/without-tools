import { describe, expect, it } from 'vitest'
import {
  clampSignatureRect,
  fitSignaturePlacement,
  hasProportionalSignatureAspect,
  isNormalizedSignatureRect,
  moveSignatureRect,
  previewRectToPdfImagePlacement,
  previewRectToPdfPlacement,
  resizeSignatureRect,
  signatureRectFromLegacy,
} from './signature-placement'
import type { SignaturePlacement } from './signature-placement'

describe('signature placement in PDFs', () => {
  it('uses one quarter of the page width by default', () => {
    const placement = fitSignaturePlacement(900, 240, 595.28, 841.89, 'br')

    expect(placement.width).toBeCloseTo(595.28 * .25)
    expect(placement.x + placement.width).toBeCloseTo(595.28 - 40)
    expect(placement.y).toBe(40)
  })

  it('accepts a freely chosen positive page-width percentage', () => {
    const placement = fitSignaturePlacement(900, 240, 595.28, 841.89, 'bc', 7.5)

    expect(placement.width).toBeCloseTo(595.28 * .075)
    expect(placement.x).toBeCloseTo((595.28 - placement.width) / 2)
  })

  it('fits very large requested sizes inside small pages', () => {
    const placement = fitSignaturePlacement(400, 100, 120, 90, 'bl', 100_000)

    expect(placement.x).toBeGreaterThanOrEqual(0)
    expect(placement.y).toBeGreaterThanOrEqual(0)
    expect(placement.x + placement.width).toBeLessThanOrEqual(120)
    expect(placement.y + placement.height).toBeLessThanOrEqual(90)
    expect(() => fitSignaturePlacement(0, 100, 595, 842, 'br')).toThrow(RangeError)
    expect(() => fitSignaturePlacement(100, 100, 595, 842, 'br', 0)).toThrow(RangeError)
  })

  it('keeps pointer and keyboard-style moves and resizes inside the full preview bounds', () => {
    const initial = signatureRectFromLegacy('br', 25, 4)
    const moved = moveSignatureRect(initial, 10, -10, 4)
    const enlarged = resizeSignatureRect(moved, 4, 4)
    const shrunk = resizeSignatureRect(enlarged, -1, 4)

    expect(moved.x + moved.width).toBeLessThanOrEqual(1)
    expect(moved.y).toBe(0)
    expect(enlarged.x + enlarged.width).toBeLessThanOrEqual(1)
    expect(enlarged.y + enlarged.height).toBeLessThanOrEqual(1)
    expect(shrunk.width).toBeGreaterThan(0)
    expect(shrunk.height).toBeCloseTo(shrunk.width / 4)
  })

  it('converts the exact top-left preview rectangle into crop-box PDF coordinates for every rotation', () => {
    const rect = { x: .1, y: .2, width: .3, height: .1 }
    const crop = { x: 25, y: 50, width: 400, height: 600 }

    expectPlacement(previewRectToPdfPlacement(rect, crop, 0), { x: 65, y: 470, width: 120, height: 60 })
    expectPlacement(previewRectToPdfPlacement(rect, crop, 90), { x: 105, y: 110, width: 40, height: 180 })
    expectPlacement(previewRectToPdfPlacement(rect, crop, 180), { x: 265, y: 170, width: 120, height: 60 })
    expectPlacement(previewRectToPdfPlacement(rect, crop, 270), { x: 305, y: 410, width: 40, height: 180 })
  })

  it('rejects malformed worker placements instead of silently clamping them', () => {
    expect(isNormalizedSignatureRect({ x: 0, y: 0, width: 1, height: 1 })).toBe(true)
    expect(isNormalizedSignatureRect({ x: -.01, y: 0, width: .5, height: .5 })).toBe(false)
    expect(isNormalizedSignatureRect({ x: .8, y: 0, width: .3, height: .5 })).toBe(false)
    expect(isNormalizedSignatureRect({ x: 0, y: 0, width: Number.NaN, height: .5 })).toBe(false)
    expect(() => clampSignatureRect({ x: 0, y: 0, width: .3, height: .2 }, 0)).toThrow(RangeError)
  })

  it('rejects worker rectangles that would stretch an embedded signature on rotated or cropped pages', () => {
    const crop = { x: 20, y: 40, width: 400, height: 600 }
    const imageAspect = 2
    // 0° visible crop aspect is 2:3, so normalized rect ratio must be 3:1.
    expect(hasProportionalSignatureAspect({ x: .1, y: .1, width: .3, height: .1 }, imageAspect, crop, 0)).toBe(true)
    // 90° swaps the visible crop axes, so the required normalized ratio is 4:3.
    expect(hasProportionalSignatureAspect({ x: .1, y: .1, width: .4, height: .3 }, imageAspect, crop, 90)).toBe(true)
    expect(hasProportionalSignatureAspect({ x: .1, y: .1, width: .4, height: .1 }, imageAspect, crop, 90)).toBe(false)
  })

  it('accepts a fractional A4 preview aspect while retaining strict distortion rejection', () => {
    const crop = { x: 11.25, y: 19.5, width: 595.28, height: 841.89 }
    const imageAspect = 3.7
    const expectedRatio = imageAspect / (crop.width / crop.height)
    const rect = { x: .2, y: .2, width: .25, height: .25 / expectedRatio }

    expect(hasProportionalSignatureAspect(rect, imageAspect, crop, 0)).toBe(true)
    expect(hasProportionalSignatureAspect({ ...rect, height: rect.height * 1.01 }, imageAspect, crop, 0)).toBe(false)
  })

  it('counter-rotates an asymmetric signature around the corrected anchor for rotated PDF pages', () => {
    const rect = { x: .1, y: .2, width: .3, height: .1 }
    const crop = { x: 25, y: 50, width: 400, height: 600 }

    const zero = previewRectToPdfImagePlacement(rect, crop, 0)
    const ninety = previewRectToPdfImagePlacement(rect, crop, 90)
    const oneEighty = previewRectToPdfImagePlacement(rect, crop, 180)
    const twoSeventy = previewRectToPdfImagePlacement(rect, crop, 270)
    expectPlacement(zero, { x: 65, y: 470, width: 120, height: 60 })
    expectPlacement(ninety, { x: 145, y: 110, width: 180, height: 40 })
    expectPlacement(oneEighty, { x: 385, y: 230, width: 120, height: 60 })
    expectPlacement(twoSeventy, { x: 305, y: 590, width: 180, height: 40 })
    expect([zero.rotate, ninety.rotate, oneEighty.rotate, twoSeventy.rotate]).toEqual([0, 90, 180, 270])
  })
})

function expectPlacement(actual: SignaturePlacement, expected: SignaturePlacement): void {
  expect(actual.x).toBeCloseTo(expected.x)
  expect(actual.y).toBeCloseTo(expected.y)
  expect(actual.width).toBeCloseTo(expected.width)
  expect(actual.height).toBeCloseTo(expected.height)
}
