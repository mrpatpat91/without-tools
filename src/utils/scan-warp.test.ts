import { describe, expect, it } from 'vitest'
import { applyHomography, bradleyThreshold, computeHomography, warpPerspective } from './scan-warp'

describe('homography', () => {
  it('maps source corners onto target corners', () => {
    const from = [{ x: 10, y: 20 }, { x: 110, y: 30 }, { x: 100, y: 130 }, { x: 5, y: 120 }]
    const to = [{ x: 0, y: 0 }, { x: 99, y: 0 }, { x: 99, y: 149 }, { x: 0, y: 149 }]
    const h = computeHomography(from, to)
    from.forEach((p, i) => {
      const r = applyHomography(h, p)
      expect(r.x).toBeCloseTo(to[i].x, 6)
      expect(r.y).toBeCloseTo(to[i].y, 6)
    })
  })

  it('identity quad warp reproduces the image', () => {
    const w = 8, h = 6
    const src = new Uint8ClampedArray(w * h * 4)
    for (let i = 0; i < w * h; i += 1) { src[i * 4] = i * 4; src[i * 4 + 1] = 50; src[i * 4 + 2] = 9; src[i * 4 + 3] = 255 }
    const quad = { topLeft: { x: 0, y: 0 }, topRight: { x: w - 1, y: 0 }, bottomRight: { x: w - 1, y: h - 1 }, bottomLeft: { x: 0, y: h - 1 } }
    const out = warpPerspective(src, w, h, quad, w, h)
    for (let i = 0; i < src.length; i += 1) expect(Math.abs(out[i] - src[i])).toBeLessThanOrEqual(1)
  })

  it('rejects degenerate corners', () => {
    const p = { x: 1, y: 1 }
    expect(() => computeHomography([p, p, p, p], [p, p, p, p])).toThrow()
  })
})

describe('bradleyThreshold', () => {
  it('binarises dark text on an unevenly lit background', () => {
    const w = 40, h = 40
    const gray = new Uint8ClampedArray(w * h)
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) gray[y * w + x] = 120 + x * 3
    gray[20 * w + 10] = 20
    gray[20 * w + 35] = 100
    const out = bradleyThreshold(gray, w, h, 15, 11)
    expect(out[20 * w + 10]).toBe(0)
    expect(out[20 * w + 35]).toBe(0)
    expect(out[5 * w + 5]).toBe(255)
    expect(out[30 * w + 30]).toBe(255)
  })
})
