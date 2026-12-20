import { describe, expect, it } from 'vitest'
import {
  ASPECT_PRESETS,
  BACKGROUND_PRESETS,
  canvasPointToNormalizedImage,
  computeShotFrameLayout,
  getBackgroundPreset,
  normalizeBlurRect,
} from './shot-frame'

describe('shot-frame', () => {
  it('exposes 8 background presets including transparent and 5 aspect presets', () => {
    expect(BACKGROUND_PRESETS).toHaveLength(8)
    expect(BACKGROUND_PRESETS.map((preset) => preset.id)).toEqual([
      'ocean',
      'sunset',
      'mint',
      'midnight',
      'rose',
      'sand',
      'graphite',
      'transparent',
    ])
    expect(getBackgroundPreset('transparent').stops).toBeNull()
    expect(getBackgroundPreset('ocean').stops).toHaveLength(3)
    expect(ASPECT_PRESETS).toEqual(['auto', '16:9', '4:3', '1:1', '9:16'])
  })

  it('computes centered layout with padding, radius clamping, and optional window bar', () => {
    const withBar = computeShotFrameLayout(800, 500, {
      aspect: 'auto',
      padding: 64,
      radius: 16,
      windowBar: true,
    })
    expect(withBar.titlebarHeight).toBeGreaterThanOrEqual(28)
    expect(withBar.titlebarHeight).toBeLessThanOrEqual(44)
    expect(withBar.canvasWidth).toBe(800 + 128)
    expect(withBar.canvasHeight).toBe(500 + withBar.titlebarHeight + 128)
    expect(withBar.frameX).toBe(64)
    expect(withBar.frameY).toBe(64)
    expect(withBar.imageX).toBe(64)
    expect(withBar.imageY).toBe(64 + withBar.titlebarHeight)

    const withoutBar = computeShotFrameLayout(800, 500, {
      aspect: 'auto',
      padding: 4,
      radius: 99,
      windowBar: false,
    })
    expect(withoutBar.padding).toBe(16)
    expect(withoutBar.radius).toBe(32)
    expect(withoutBar.titlebarHeight).toBe(0)
    expect(withoutBar.imageY).toBe(withoutBar.frameY)
  })

  it('expands canvas to satisfy fixed aspect ratio presets without cropping image', () => {
    const square = computeShotFrameLayout(800, 400, {
      aspect: '1:1',
      padding: 40,
      radius: 12,
      windowBar: false,
    })
    expect(square.canvasWidth).toBe(square.canvasHeight)
    expect(square.canvasWidth).toBeGreaterThanOrEqual(880)
    expect(square.imageWidth).toBe(800)
    expect(square.imageHeight).toBe(400)

    const wide = computeShotFrameLayout(400, 600, {
      aspect: '16:9',
      padding: 32,
      radius: 12,
      windowBar: false,
    })
    expect(wide.canvasWidth / wide.canvasHeight).toBeCloseTo(16 / 9, 1)
    expect(wide.imageWidth).toBe(400)
    expect(wide.imageHeight).toBe(600)
  })

  it('normalizes drag rectangles including negative directions and discards tiny specks', () => {
    const flipped = normalizeBlurRect({ x: 0.7, y: 0.8, width: -0.3, height: -0.2 })
    expect(flipped).not.toBeNull()
    expect(flipped!.x).toBeCloseTo(0.4, 5)
    expect(flipped!.y).toBeCloseTo(0.6, 5)
    expect(flipped!.width).toBeCloseTo(0.3, 5)
    expect(flipped!.height).toBeCloseTo(0.2, 5)

    const clamped = normalizeBlurRect({ x: -0.2, y: 0.5, width: 1.5, height: 0.8 })
    expect(clamped).toEqual({ x: 0, y: 0.5, width: 1, height: 0.5 })

    expect(normalizeBlurRect({ x: 0.2, y: 0.2, width: 0.001, height: 0.001 })).toBeNull()
  })

  it('maps canvas coordinates into clamped normalized image coordinates', () => {
    const layout = computeShotFrameLayout(400, 200, {
      aspect: 'auto',
      padding: 50,
      radius: 0,
      windowBar: false,
    })
    expect(canvasPointToNormalizedImage(50, 50, layout)).toEqual({ x: 0, y: 0 })
    expect(canvasPointToNormalizedImage(250, 150, layout)).toEqual({ x: 0.5, y: 0.5 })
    expect(canvasPointToNormalizedImage(999, -10, layout)).toEqual({ x: 1, y: 0 })
  })
})
