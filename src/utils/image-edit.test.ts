import { describe, expect, it } from 'vitest'
import {
  anchoredImageCropCenter,
  centeredImageCrop,
  imageTransform,
  maximumPositionedImageZoom,
  mapImageCropBetweenTransforms,
  positionedImageCrop,
  sourceImagePoint,
  transformedImagePoint,
} from './image-edit'

describe('image edit transform geometry', () => {
  it('swaps dimensions for quarter turns and normalises negative rotations', () => {
    expect(imageTransform(4000, 3000, 1, false, false)).toEqual({
      width: 3000,
      height: 4000,
      matrix: [0, 1, -1, 0, 3000, 0],
    })
    expect(imageTransform(4000, 3000, -1, false, false)).toEqual({
      width: 3000,
      height: 4000,
      matrix: [0, -1, 1, 0, 0, 4000],
    })
  })

  it('applies mirrors in the rotated coordinate system', () => {
    expect(imageTransform(400, 300, 1, true, false).matrix).toEqual([0, 1, 1, 0, 0, 0])
    expect(imageTransform(400, 300, 1, false, true).matrix).toEqual([0, -1, -1, 0, 300, 400])
    expect(imageTransform(400, 300, 0, true, true).matrix).toEqual([-1, 0, 0, -1, 400, 300])
  })

  it('keeps every rotated and mirrored source corner inside the transformed bounds', () => {
    for (let turns = 0; turns < 4; turns += 1) {
      for (const mirrorHorizontal of [false, true]) {
        for (const mirrorVertical of [false, true]) {
          const transform = imageTransform(400, 300, turns, mirrorHorizontal, mirrorVertical)
          const points = [[0, 0], [400, 0], [0, 300], [400, 300]].map(([x, y]) => {
            const [a, b, c, d, e, f] = transform.matrix
            return [a * x + c * y + e, b * x + d * y + f]
          })
          expect(Math.min(...points.map(([x]) => x))).toBe(0)
          expect(Math.max(...points.map(([x]) => x))).toBe(transform.width)
          expect(Math.min(...points.map(([, y]) => y))).toBe(0)
          expect(Math.max(...points.map(([, y]) => y))).toBe(transform.height)
        }
      }
    }
  })

  it('rejects invalid source dimensions', () => {
    expect(() => imageTransform(0, 100, 0, false, false)).toThrow(RangeError)
    expect(() => imageTransform(100.5, 100, 0, false, false)).toThrow(RangeError)
  })
})

describe('centred image crops', () => {
  it('keeps the complete image for the original mode', () => {
    expect(centeredImageCrop(4000, 3000, 'original')).toEqual({ x: 0, y: 0, width: 4000, height: 3000 })
  })

  it('takes the largest centred crop for fixed ratios', () => {
    expect(centeredImageCrop(4000, 3000, '1:1')).toEqual({ x: 500, y: 0, width: 3000, height: 3000 })
    expect(centeredImageCrop(4000, 3000, '16:9')).toEqual({ x: 0, y: 375, width: 4000, height: 2250 })
    expect(centeredImageCrop(3000, 4000, '4:3')).toEqual({ x: 0, y: 875, width: 3000, height: 2250 })
  })

  it('uses independent dimensions for a simple free centred crop', () => {
    expect(centeredImageCrop(4000, 3000, 'free', .5, .25)).toEqual({ x: 1000, y: 1125, width: 2000, height: 750 })
    expect(centeredImageCrop(100, 100, 'free', 0, Number.NaN)).toEqual({ x: 49, y: 0, width: 1, height: 100 })
    expect(centeredImageCrop(4000, 3000, 'free', 0, 0)).toEqual({ x: 1999, y: 1499, width: 1, height: 1 })
  })
})

describe('interactive image crops', () => {
  it('zooms into the original pixels around a movable focal point', () => {
    expect(positionedImageCrop(4000, 3000, '1:1', 0.75, 0.25, 2)).toEqual({
      x: 2250,
      y: 0,
      width: 1500,
      height: 1500,
    })
  })

  it('keeps the crop inside the transformed image at every edge', () => {
    expect(positionedImageCrop(4000, 3000, '16:9', 0, 1, 1)).toEqual({
      x: 0,
      y: 750,
      width: 4000,
      height: 2250,
    })
    expect(positionedImageCrop(100, 100, 'free', Number.NaN, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, 0, 0)).toEqual({
      x: 49,
      y: 49,
      width: 1,
      height: 1,
    })
  })

  it('keeps preset ratios exact through the deepest useful zoom', () => {
    expect(maximumPositionedImageZoom(4_031, 3_000, '16:9')).toBe(251)
    expect(positionedImageCrop(4_031, 3_000, '16:9', 0.5, 0.5, 100)).toMatchObject({ width: 32, height: 18 })
    expect(positionedImageCrop(4_031, 3_000, '16:9', 0.5, 0.5, Number.POSITIVE_INFINITY)).toMatchObject({
      width: 4_016,
      height: 2_259,
    })
    expect(positionedImageCrop(4_031, 3_000, '16:9', 0.5, 0.5, Number.MAX_VALUE)).toMatchObject({ width: 16, height: 9 })
  })

  it('keeps arbitrary-ratio zoom within a source-pixel accuracy floor', () => {
    expect(maximumPositionedImageZoom(4_000, 3_000, 'original')).toBe(46.875)
    expect(positionedImageCrop(4_000, 3_000, 'original', 0.5, 0.5, Number.MAX_VALUE)).toMatchObject({
      width: 85,
      height: 64,
    })
    expect(maximumPositionedImageZoom(100, 100, 'free', 1, 0)).toBe(1)
  })

  it('maps a focal point through rotation and mirroring without losing it', () => {
    const point = { x: 123.5, y: 87.25 }
    for (let turns = 0; turns < 4; turns += 1) {
      for (const mirrorHorizontal of [false, true]) {
        for (const mirrorVertical of [false, true]) {
          const transform = imageTransform(400, 300, turns, mirrorHorizontal, mirrorVertical)
          const transformed = transformedImagePoint(transform, point)
          expect(sourceImagePoint(transform, transformed).x).toBeCloseTo(point.x)
          expect(sourceImagePoint(transform, transformed).y).toBeCloseTo(point.y)
        }
      }
    }
  })

  it('maps a user-selected rectangle through rotation and mirroring', () => {
    const source = imageTransform(400, 300, 0, false, false)
    const rotated = imageTransform(400, 300, 1, false, false)
    const crop = { x: 50, y: 40, width: 120, height: 80 }
    expect(mapImageCropBetweenTransforms(crop, source, rotated)).toEqual({
      x: 180,
      y: 50,
      width: 80,
      height: 120,
    })
    expect(mapImageCropBetweenTransforms(
      mapImageCropBetweenTransforms(crop, source, rotated),
      rotated,
      source,
    )).toEqual(crop)
  })

  it('keeps the source point under the moving pinch midpoint', () => {
    const anchor = { x: 2_240, y: 1_180 }
    const crop = { width: 1_200, height: 675 }
    const localPoint = { x: 0.72, y: 0.31 }
    const center = anchoredImageCropCenter(anchor, localPoint, crop)

    expect(center.x - crop.width / 2 + localPoint.x * crop.width).toBeCloseTo(anchor.x)
    expect(center.y - crop.height / 2 + localPoint.y * crop.height).toBeCloseTo(anchor.y)
  })

  it('rejects non-finite focal points in transform helpers', () => {
    const transform = imageTransform(400, 300, 0, false, false)
    expect(() => transformedImagePoint(transform, { x: Number.NaN, y: 1 })).toThrow(RangeError)
    expect(() => sourceImagePoint(transform, { x: 1, y: Number.POSITIVE_INFINITY })).toThrow(RangeError)
  })
})

import { largestInscribedRect as imgaInscribed } from './image-edit'
describe('largestInscribedRect', () => {
  it('keeps size at 0 degrees and shrinks when rotated', () => {
    expect(imgaInscribed(400, 300, 0)).toEqual({ width: 400, height: 300 })
    const r = imgaInscribed(400, 300, 10)
    expect(r.width).toBeLessThan(400)
    expect(r.height).toBeLessThan(300)
    expect(r.width).toBeGreaterThan(200)
  })
})
