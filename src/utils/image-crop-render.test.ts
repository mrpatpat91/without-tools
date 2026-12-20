import { describe, expect, it } from 'vitest'
import { boundedCropRenderSize } from './image-crop-render'

describe('bounded crop render size', () => {
  it('preserves an owner-selected crop when it already fits', () => {
    expect(boundedCropRenderSize({ width: 1600, height: 900 })).toEqual({ width: 1600, height: 900 })
  })

  it('reduces large crops proportionally for a device-safe canvas', () => {
    expect(boundedCropRenderSize({ width: 8000, height: 6000 }, 4000, 16_000_000)).toEqual({
      width: 4000,
      height: 3000,
    })
    expect(boundedCropRenderSize({ width: 8000, height: 8000 }, 4096, 16_000_000)).toEqual({
      width: 4000,
      height: 4000,
    })
  })

  it('rejects invalid crop sizes and limits', () => {
    expect(() => boundedCropRenderSize({ width: 0, height: 100 })).toThrow(RangeError)
    expect(() => boundedCropRenderSize({ width: 100, height: Number.NaN })).toThrow(RangeError)
    expect(() => boundedCropRenderSize({ width: 100, height: 100 }, -1, 10_000)).toThrow(RangeError)
  })
})
