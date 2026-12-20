import { describe, expect, it } from 'vitest'
import {
  CROP_HANDLES,
  centeredCropRect,
  cropRectFromDrag,
  cropRectToPixels,
  inscribeCropRatio,
  moveCropRect,
  previewPointToSource,
  reframeCropRatio,
  resizeCropRect,
  scaleCropRect,
  type CropBounds,
  type CropHandle,
  type CropPoint,
  type CropRect,
} from './manual-crop'

const BOUNDS: CropBounds = { x: 0, y: 0, width: 400, height: 300 }

describe('manual crop creation', () => {
  it('creates a free rectangle from the user drag in either direction', () => {
    expect(cropRectFromDrag({ x: 100, y: 80 }, { x: 250, y: 200 }, BOUNDS)).toEqual({
      x: 100,
      y: 80,
      width: 150,
      height: 120,
    })
    expect(cropRectFromDrag({ x: 100, y: 80 }, { x: 20, y: 30 }, BOUNDS)).toEqual({
      x: 20,
      y: 30,
      width: 80,
      height: 50,
    })
  })

  it('uses the minimum size after a zero-distance drag without inventing an initial selection', () => {
    expect(cropRectFromDrag(
      { x: 100, y: 80 },
      { x: 100, y: 80 },
      BOUNDS,
      { minWidth: 20, minHeight: 10 },
    )).toEqual({ x: 100, y: 80, width: 20, height: 10 })
  })

  it('keeps the declared minimum when a drag starts next to a source edge', () => {
    expect(cropRectFromDrag(
      { x: 399.5, y: 299.5 },
      { x: 400, y: 300 },
      BOUNDS,
      { minWidth: 20, minHeight: 10 },
    )).toEqual({ x: 380, y: 290, width: 20, height: 10 })

    expect(cropRectFromDrag(
      { x: 399.5, y: 299.5 },
      { x: 400, y: 300 },
      BOUNDS,
      { ratio: { width: 7, height: 9 }, minWidth: 7, minHeight: 9 },
    )).toEqual({ x: 393, y: 291, width: 7, height: 9 })
  })

  it('centres a fixed-ratio crop created by an explicit keyboard action', () => {
    expect(centeredCropRect(BOUNDS, { ratio: { width: 1, height: 1 } })).toEqual({
      x: 86,
      y: 36,
      width: 228,
      height: 228,
    })
    expect(centeredCropRect(BOUNDS)).toEqual({ x: 48, y: 36, width: 304, height: 228 })
  })

  it('resolves immediately usable full-size and centred fixed-ratio defaults', () => {
    expect(centeredCropRect(BOUNDS, {}, 1)).toEqual(BOUNDS)
    expect(centeredCropRect(BOUNDS, { ratio: { width: 1, height: 1 } }, 1)).toEqual({
      x: 50,
      y: 0,
      width: 300,
      height: 300,
    })
    expect(centeredCropRect(BOUNDS, { ratio: { width: 9, height: 16 } }, 1)).toEqual({
      x: 115.625,
      y: 0,
      width: 168.75,
      height: 300,
    })
  })

  it('keeps the user anchor fixed and shrinks at source boundaries', () => {
    expect(cropRectFromDrag(
      { x: 380, y: 290 },
      { x: 900, y: 900 },
      BOUNDS,
    )).toEqual({ x: 380, y: 290, width: 20, height: 10 })

    const ratioCrop = cropRectFromDrag(
      { x: 350, y: 250 },
      { x: 900, y: 900 },
      BOUNDS,
      { ratio: { width: 16, height: 9 } },
    )
    expect(ratioCrop.x).toBe(350)
    expect(ratioCrop.y).toBe(250)
    expect(ratioCrop.width).toBe(50)
    expect(ratioCrop.height).toBeCloseTo(28.125)
  })

  it('inscribes a locked ratio in the user drag box instead of projecting beyond it', () => {
    expect(cropRectFromDrag(
      { x: 50, y: 50 },
      { x: 150, y: 100 },
      BOUNDS,
      { ratio: { width: 1, height: 1 } },
    )).toEqual({ x: 50, y: 50, width: 50, height: 50 })

    expect(cropRectFromDrag(
      { x: 100, y: 100 },
      { x: 260, y: 190 },
      BOUNDS,
      { ratio: { width: 32, height: 18 } },
    )).toEqual({ x: 100, y: 100, width: 160, height: 90 })
  })
})

describe('manual crop movement and free resizing', () => {
  it('moves without changing size and clamps at every source edge', () => {
    const start = { x: 100, y: 50, width: 200, height: 100 }
    expect(moveCropRect(start, { x: 500, y: -500 }, BOUNDS)).toEqual({
      x: 200,
      y: 0,
      width: 200,
      height: 100,
    })
  })

  it.each<[CropHandle, CropPoint, CropRect]>([
    ['n', { x: 0, y: 30 }, { x: 100, y: 30, width: 120, height: 140 }],
    ['ne', { x: 300, y: 30 }, { x: 100, y: 30, width: 200, height: 140 }],
    ['e', { x: 300, y: 0 }, { x: 100, y: 80, width: 200, height: 90 }],
    ['se', { x: 300, y: 250 }, { x: 100, y: 80, width: 200, height: 170 }],
    ['s', { x: 0, y: 250 }, { x: 100, y: 80, width: 120, height: 170 }],
    ['sw', { x: 20, y: 250 }, { x: 20, y: 80, width: 200, height: 170 }],
    ['w', { x: 20, y: 0 }, { x: 20, y: 80, width: 200, height: 90 }],
    ['nw', { x: 20, y: 30 }, { x: 20, y: 30, width: 200, height: 140 }],
  ])('resizes the %s handle from the original pointer-down rectangle', (handle, point, expected) => {
    const start = { x: 100, y: 80, width: 120, height: 90 }
    expect(resizeCropRect(start, handle, point, BOUNDS, { minWidth: 20, minHeight: 10 })).toEqual(expected)
  })

  it('enforces the physical minimum while resizing', () => {
    const start = { x: 100, y: 80, width: 120, height: 90 }
    expect(resizeCropRect(start, 'e', { x: 105, y: 0 }, BOUNDS, { minWidth: 20 })).toEqual({
      x: 100,
      y: 80,
      width: 20,
      height: 90,
    })
    expect(resizeCropRect(start, 'n', { x: 0, y: 500 }, BOUNDS, { minHeight: 10 })).toEqual({
      x: 100,
      y: 160,
      width: 120,
      height: 10,
    })
  })

  it('exposes all eight handle identifiers', () => {
    expect(CROP_HANDLES).toEqual(['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'])
  })
})

describe('locked-ratio crop geometry', () => {
  const ratioConstraint = { ratio: { width: 16, height: 9 }, minWidth: 32, minHeight: 18 }

  it('keeps the opposite corner fixed during corner resizing', () => {
    const start = { x: 50, y: 50, width: 160, height: 90 }
    expect(resizeCropRect(start, 'se', { x: 370, y: 230 }, BOUNDS, ratioConstraint)).toEqual({
      x: 50,
      y: 50,
      width: 320,
      height: 180,
    })
    expect(resizeCropRect(start, 'nw', { x: 190, y: 130 }, BOUNDS, ratioConstraint)).toEqual({
      x: 178,
      y: 122,
      width: 32,
      height: 18,
    })
  })

  it('keeps the orthogonal centre while resizing an edge', () => {
    const start = { x: 50, y: 50, width: 160, height: 90 }
    expect(resizeCropRect(start, 'e', { x: 370, y: 999 }, BOUNDS, ratioConstraint)).toEqual({
      x: 50,
      y: 5,
      width: 320,
      height: 180,
    })
    expect(resizeCropRect(start, 's', { x: -999, y: 194 }, BOUNDS, ratioConstraint)).toEqual({
      x: 2,
      y: 50,
      width: 256,
      height: 144,
    })
  })

  it('inscribes a ratio into the current user rectangle without creating a new default crop', () => {
    expect(inscribeCropRatio(
      { x: 20, y: 30, width: 300, height: 200 },
      { width: 1, height: 1 },
      BOUNDS,
    )).toEqual({ x: 70, y: 30, width: 200, height: 200 })
  })

  it('changes ratios without ratcheting the owner crop smaller', () => {
    const original = { x: 40, y: 110, width: 320, height: 80 }
    const portrait = reframeCropRatio(original, { width: 4, height: 1 }, { width: 9, height: 16 }, BOUNDS)
    expect(portrait).toEqual({ x: 132.5, y: 30, width: 135, height: 240 })
    expect(reframeCropRatio(portrait, { width: 9, height: 16 }, { width: 4, height: 1 }, BOUNDS)).toEqual(original)
  })
})

describe('crop scaling and coordinate conversion', () => {
  it('zooms around the chosen anchor and clamps zoom-out to source bounds', () => {
    const start = { x: 100, y: 80, width: 200, height: 100 }
    expect(scaleCropRect(start, 2, { x: 150, y: 100 }, BOUNDS)).toEqual({
      x: 125,
      y: 90,
      width: 100,
      height: 50,
    })
    expect(scaleCropRect(start, 0.25, { x: 200, y: 130 }, BOUNDS)).toEqual({
      x: 0,
      y: 30,
      width: 400,
      height: 200,
    })
  })

  it('preserves a locked ratio and clamps zoom-in at the minimum', () => {
    expect(scaleCropRect(
      { x: 80, y: 60, width: 160, height: 90 },
      100,
      { x: 160, y: 105 },
      BOUNDS,
      { ratio: { width: 16, height: 9 }, minWidth: 32, minHeight: 18 },
    )).toEqual({ x: 144, y: 96, width: 32, height: 18 })
  })

  it('maps preview points to source coordinates and clamps outside points', () => {
    const preview = { x: 10, y: 20, width: 200, height: 100 }
    const source = { x: 0, y: 0, width: 4000, height: 2000 }
    expect(previewPointToSource({ x: 110, y: 70 }, preview, source)).toEqual({ x: 2000, y: 1000 })
    expect(previewPointToSource({ x: -100, y: 999 }, preview, source)).toEqual({ x: 0, y: 2000 })
  })

  it('returns bounded integer source geometry and exact integer ratio units', () => {
    expect(cropRectToPixels(
      { x: 10.4, y: 20.6, width: 99.4, height: 49.6 },
      BOUNDS,
    )).toEqual({ x: 10, y: 21, width: 99, height: 50 })

    const locked = cropRectToPixels(
      { x: 10.2, y: 20.4, width: 161.2, height: 90.7 },
      BOUNDS,
      { ratio: { width: 16, height: 9 } },
    )
    expect(locked).toEqual({ x: 11, y: 21, width: 160, height: 90 })
    expect(locked.width / locked.height).toBe(16 / 9)
    for (const value of Object.values(locked)) expect(Number.isInteger(value)).toBe(true)
  })

  it('keeps an owner-drawn original-ratio crop on prime-sized images', () => {
    const crop = cropRectToPixels(
      { x: 1_007.7, y: 750.2, width: 2_015.5, height: 1_499.6 },
      { x: 0, y: 0, width: 4_031, height: 3_000 },
    )
    expect(crop).toEqual({ x: 1008, y: 750, width: 2016, height: 1500 })
    expect(crop).not.toEqual({ x: 0, y: 0, width: 4031, height: 3000 })
  })

  it('uses fractional source sampling when a fixed ratio is larger than the source', () => {
    expect(cropRectToPixels(
      { x: 0, y: 1.75, width: 8, height: 4.5 },
      { x: 0, y: 0, width: 8, height: 8 },
      { ratio: { width: 16, height: 9 } },
    )).toEqual({ x: 0, y: 1.75, width: 8, height: 4.5 })
  })
})

describe('manual crop validation', () => {
  it('rejects invalid bounds, ratios, minimums, points and scale factors', () => {
    expect(() => cropRectFromDrag({ x: 0, y: 0 }, { x: 1, y: 1 }, { ...BOUNDS, width: 0 })).toThrow(RangeError)
    expect(() => cropRectFromDrag({ x: 0, y: 0 }, { x: 10, y: 10 }, BOUNDS, { ratio: { width: 1.5, height: 1 } })).toThrow(RangeError)
    expect(() => cropRectFromDrag({ x: 0, y: 0 }, { x: 10, y: 10 }, BOUNDS, { minWidth: 401 })).toThrow(RangeError)
    expect(() => moveCropRect({ x: 0, y: 0, width: 10, height: 10 }, { x: Number.NaN, y: 0 }, BOUNDS)).toThrow(RangeError)
    expect(() => scaleCropRect({ x: 0, y: 0, width: 10, height: 10 }, 0, { x: 5, y: 5 }, BOUNDS)).toThrow(RangeError)
  })
})
