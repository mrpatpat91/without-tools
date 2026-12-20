import { describe, expect, it } from 'vitest'
import { clampFocus, computeSocialCropRect, focusFromCropPointer } from './media-ui-social'

describe('social video crop geometry and interactive focus', () => {
  it('computes fill crop rectangles across 9:16, 4:5, 1:1 and 16:9 targets', () => {
    // 1920x1080 -> 9:16 (1080x1920): full height, narrow horizontal crop
    const vCenter = computeSocialCropRect(1920, 1080, 1080, 1920, { x: 0.5, y: 0.5 })
    expect(vCenter.sh).toBeCloseTo(1080, 4)
    expect(vCenter.sw).toBeCloseTo(607.5, 4)
    expect(vCenter.sx).toBeCloseTo((1920 - 607.5) / 2, 4)
    expect(vCenter.sy).toBeCloseTo(0, 4)

    // Left edge focus (x=0) vs right edge focus (x=1)
    const vLeft = computeSocialCropRect(1920, 1080, 1080, 1920, { x: 0, y: 0.5 })
    const vRight = computeSocialCropRect(1920, 1080, 1080, 1920, { x: 1, y: 0.5 })
    expect(vLeft.sx).toBeCloseTo(0, 4)
    expect(vRight.sx).toBeCloseTo(1920 - 607.5, 4)

    // 1920x1080 -> 4:5 (1080x1350): sw = 864, sh = 1080
    const p45 = computeSocialCropRect(1920, 1080, 1080, 1350, { x: 0.5, y: 0.5 })
    expect(p45.sw).toBeCloseTo(864, 4)
    expect(p45.sh).toBeCloseTo(1080, 4)

    // 1080x1920 vertical source -> 16:9 (1920x1080): full width, vertical crop
    const l169 = computeSocialCropRect(1080, 1920, 1920, 1080, { x: 0.5, y: 0.25 })
    expect(l169.sw).toBeCloseTo(1080, 4)
    expect(l169.sh).toBeCloseTo(607.5, 4)
    expect(l169.sy).toBeCloseTo((1920 - 607.5) * 0.25, 4)
  })

  it('maps pointer drags back to normalized focus and clamps out-of-bounds values', () => {
    expect(clampFocus({ x: -0.4, y: 1.8 })).toEqual({ x: 0, y: 1 })
    const layout = {
      frameRect: { x: 0, y: 0, width: 400, height: 225 },
      cropWidthFrac: 0.5,
      cropHeightFrac: 1,
    }
    // Centre of frame -> focus 0.5
    expect(focusFromCropPointer(200, 112.5, layout)).toEqual({ x: 0.5, y: 0.5 })
    // Quarter width = left-most crop centre -> focus 0
    expect(focusFromCropPointer(100, 112.5, layout).x).toBeCloseTo(0, 5)
    // Three-quarter width = right-most crop centre -> focus 1
    expect(focusFromCropPointer(300, 112.5, layout).x).toBeCloseTo(1, 5)
  })
})
