import { describe, expect, it } from 'vitest'
import {
  normalisePercentRedaction,
  redactionPixelRect,
  redactionSourceRect,
  sourceRectRedaction,
} from './redaction-editor'
import {
  createRedactionId,
  normaliseRedactionIdentities,
  redactionHandleAtPreviewPoint,
} from './redaction-selection-editor'

describe('redaction geometry', () => {
  it('uses exactly one source pixel as the numeric minimum', () => {
    expect(normalisePercentRedaction(20, 30, 0, 0, 2_000, 1_000)).toEqual({
      x: .2,
      y: .3,
      width: .0005,
      height: .001,
    })
  })

  it('moves an edge-positioned one-pixel bar inside the image', () => {
    expect(normalisePercentRedaction(100, 100, 0, 0, 100, 50)).toEqual({
      x: .99,
      y: .98,
      width: .01,
      height: .02,
    })
  })

  it('rounds destructive black rectangles outwards to whole pixels', () => {
    expect(redactionPixelRect({ x: .101, y: .201, width: .001, height: .001 }, 1_000, 1_000)).toEqual({
      x: 101,
      y: 201,
      width: 1,
      height: 1,
    })
    expect(redactionPixelRect({ x: .1012, y: .2012, width: .0011, height: .0011 }, 1_000, 1_000)).toEqual({
      x: 101,
      y: 201,
      width: 2,
      height: 2,
    })
  })

  it('preserves normalised placement across proportionally scaled previews', () => {
    const redaction = { x: .173, y: .241, width: .319, height: .087 }
    const small = redactionSourceRect(redaction, 400, 500)
    const large = redactionSourceRect(redaction, 1_600, 2_000)
    expect(small.x).toBeCloseTo(69.2)
    expect(small.y).toBeCloseTo(120.5)
    expect(small.width).toBeCloseTo(127.6)
    expect(small.height).toBeCloseTo(43.5)
    expect(large.x).toBeCloseTo(276.8)
    expect(large.y).toBeCloseTo(482)
    expect(large.width).toBeCloseTo(510.4)
    expect(large.height).toBeCloseTo(174)
  })

  it('round-trips an upright rotated-page rectangle without preview-scale drift', () => {
    const rectangle = { x: 215.25, y: 87.5, width: 310.5, height: 66.25 }
    const normalised = sourceRectRedaction(rectangle, 800, 600)
    expect(redactionSourceRect(normalised, 800, 600)).toEqual(rectangle)
    expect(redactionSourceRect(normalised, 1_600, 1_200)).toEqual({
      x: 430.5,
      y: 175,
      width: 621,
      height: 132.5,
    })
  })

  it('keeps a move target inside a tiny area while the nearest 44 px edge target wins', () => {
    const bounds = { x: 100, y: 200, width: 400, height: 500 }
    const tiny = { x: .25, y: .2, width: .04, height: .024 }
    expect(redactionHandleAtPreviewPoint({ x: 208, y: 306 }, tiny, bounds)).toBeNull()
    expect(redactionHandleAtPreviewPoint({ x: 216, y: 312 }, tiny, bounds)).toBe('se')
    expect(redactionHandleAtPreviewPoint({ x: 208, y: 300 }, tiny, bounds)).toBe('n')
  })

  it('retains unique restored IDs, replaces duplicates and reserves them for additions', () => {
    const rectangle = { x: .1, y: .2, width: .3, height: .1 }
    const restored = normaliseRedactionIdentities([
      { ...rectangle, id: 'redaction-40' },
      { ...rectangle, id: 'redaction-40' },
      { ...rectangle, id: 'redaction-42' },
      { ...rectangle, id: 'redaction-invalid' },
    ])
    const ids = restored.map((redaction) => redaction.id as string)
    expect(ids[0]).toBe('redaction-40')
    expect(ids[2]).toBe('redaction-42')
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).not.toContain(createRedactionId(restored))
  })
})
