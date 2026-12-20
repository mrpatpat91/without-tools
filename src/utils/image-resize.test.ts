import { describe, expect, it } from 'vitest'
import { calculateImageResize, resizeToLongEdge } from './image-resize'

describe('image resize dimensions', () => {
  it('keeps the source aspect ratio when pixel width or height drives the calculation', () => {
    expect(calculateImageResize(4000, 3000, 'pixels', 1920, 3000, true, 'width')).toEqual({
      width: 1920,
      height: 1440,
      widthValue: 1920,
      heightValue: 1440,
    })
    expect(calculateImageResize(4000, 3000, 'pixels', 4000, 1080, true, 'height')).toEqual({
      width: 1440,
      height: 1080,
      widthValue: 1440,
      heightValue: 1080,
    })
  })

  it('allows deliberately independent pixel dimensions when the ratio is unlocked', () => {
    expect(calculateImageResize(4000, 3000, 'pixels', 1920, 1080, false, 'width')).toEqual({
      width: 1920,
      height: 1080,
      widthValue: 1920,
      heightValue: 1080,
    })
  })

  it('uses one percentage for a locked ratio and separate percentages when unlocked', () => {
    expect(calculateImageResize(4000, 3000, 'percent', 50, 80, true, 'width')).toEqual({
      width: 2000,
      height: 1500,
      widthValue: 50,
      heightValue: 50,
    })
    expect(calculateImageResize(4000, 3000, 'percent', 50, 25, false, 'height')).toEqual({
      width: 2000,
      height: 750,
      widthValue: 50,
      heightValue: 25,
    })
  })

  it('rejects invalid dimensions, values and modes', () => {
    expect(() => calculateImageResize(0, 100, 'pixels', 10, 10, true, 'width')).toThrow(RangeError)
    expect(() => calculateImageResize(100, 100, 'percent', 0, 10, false, 'width')).toThrow(RangeError)
    expect(() => calculateImageResize(100, 100, 'other' as 'pixels', 10, 10, true, 'width')).toThrow(RangeError)
  })
})

describe('long-edge resize presets', () => {
  it('fits landscape and portrait images to the requested long edge', () => {
    expect(resizeToLongEdge(4000, 3000, 1920)).toEqual({ width: 1920, height: 1440 })
    expect(resizeToLongEdge(3000, 4000, 1080)).toEqual({ width: 810, height: 1080 })
  })

  it('keeps a very narrow dimension visible and validates its target', () => {
    expect(resizeToLongEdge(1, 3, 1)).toEqual({ width: 1, height: 1 })
    expect(() => resizeToLongEdge(100, 100, Number.NaN)).toThrow(RangeError)
  })
})
