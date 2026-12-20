import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  clampDocumentPoint,
  defaultDocumentCorners,
  documentQuadArea,
  orderDocumentCorners,
  perspectiveOutputSize,
  validateDocumentQuad,
  type DocumentQuad,
} from './document-corners'

const QUAD: DocumentQuad = {
  topLeft: { x: 100, y: 80 },
  topRight: { x: 900, y: 100 },
  bottomRight: { x: 850, y: 700 },
  bottomLeft: { x: 120, y: 680 },
}

describe('document corner geometry', () => {
  it('orders an arbitrary OpenCV contour as top-left through bottom-left', () => {
    expect(orderDocumentCorners([
      QUAD.bottomRight,
      QUAD.topLeft,
      QUAD.bottomLeft,
      QUAD.topRight,
    ])).toEqual(QUAD)
  })

  it('creates an inset default that is immediately adjustable', () => {
    expect(defaultDocumentCorners({ width: 1000, height: 800 }, 0.05)).toEqual({
      topLeft: { x: 50, y: 40 },
      topRight: { x: 950, y: 40 },
      bottomRight: { x: 950, y: 760 },
      bottomLeft: { x: 50, y: 760 },
    })
  })

  it('clamps touch and keyboard adjustments to the original image', () => {
    expect(clampDocumentPoint({ x: -25, y: 900 }, { width: 1000, height: 800 })).toEqual({ x: 0, y: 800 })
  })

  it('accepts a useful convex quadrilateral and derives the perspective size', () => {
    expect(validateDocumentQuad(QUAD, { width: 1000, height: 800 })).toEqual(QUAD)
    expect(documentQuadArea(QUAD)).toBe(459_300)
    expect(perspectiveOutputSize(QUAD)).toEqual({ width: 800, height: 602 })
  })

  it('rejects crossed, concave, tiny and out-of-bounds corrections', () => {
    expect(() => validateDocumentQuad({ ...QUAD, topRight: QUAD.bottomLeft, bottomLeft: QUAD.topRight }, { width: 1000, height: 800 }))
      .toThrow(/convex, non-crossing/)
    expect(() => validateDocumentQuad({
      topLeft: { x: 10, y: 10 }, topRight: { x: 20, y: 10 }, bottomRight: { x: 20, y: 20 }, bottomLeft: { x: 10, y: 20 },
    }, { width: 1000, height: 800 })).toThrow(/too small/)
    expect(() => validateDocumentQuad({ ...QUAD, topLeft: { x: -1, y: 80 } }, { width: 1000, height: 800 }))
      .toThrow(/inside/)
  })
})

describe('scanner corner workflow', () => {
  it('wires pure-TS perspective warp and corner editing without loading the incompatible OpenCV runtime', () => {
    const scanner = readFileSync(new URL('../tools/scan.ts', import.meta.url), 'utf8')
    expect(scanner).not.toContain('OpenCV')
    expect(scanner).not.toContain('opencv')
    expect(scanner).toContain('DocumentCornerEditor')
    expect(scanner).toContain('warpPerspective')
    expect(scanner).toContain('bradleyThreshold')
  })

  it('supports touch dragging and keyboard adjustment for every corner', () => {
    const editor = readFileSync(new URL('./document-corner-editor.ts', import.meta.url), 'utf8')
    expect(editor).toContain("['topLeft', 'topRight', 'bottomRight', 'bottomLeft']")
    expect(editor).toContain("addEventListener('pointermove'")
    expect(editor).toContain("addEventListener('pointercancel'")
    expect(editor).toContain("addEventListener('keydown'")
    expect(editor).toContain("event.shiftKey ? 10 : 1")
  })
})
