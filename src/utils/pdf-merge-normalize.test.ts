import { degrees, PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { executePdfOperation } from '../workers/pdf-lib-core'
import {
  A4_SIZE,
  computeNormalizedPlacement,
  LETTER_SIZE,
  resolveMergeTargetSize,
  visualPageDimensions,
} from './pdf-merge-normalize'

describe('pdf-merge-normalize', () => {
  it('recognizes matching sizes within tolerance without re-wrapping', () => {
    const p = computeNormalizedPlacement(595.28, 841.89, 0, A4_SIZE)
    expect(p.alreadyMatches).toBe(true)

    const pMinor = computeNormalizedPlacement(595.0, 842.0, 0, A4_SIZE)
    expect(pMinor.alreadyMatches).toBe(true)
  })

  it('computes centered bounds accurately for all four PDF rotations', () => {
    // Source rectangle 200x400 rotated onto 600x800
    const target = { width: 600, height: 800 }

    const p0 = computeNormalizedPlacement(200, 400, 0, target)
    expect(p0.alreadyMatches).toBe(false)
    expect(p0.drawWidth).toBeCloseTo(400)
    expect(p0.drawHeight).toBeCloseTo(800)
    expect(p0.x).toBeCloseTo(100)
    expect(p0.y).toBeCloseTo(0)

    const p90 = computeNormalizedPlacement(400, 200, 90, target)
    expect(visualPageDimensions(400, 200, 90)).toEqual({ width: 200, height: 400 })
    expect(p90.rotateDegrees).toBe(-90)
    expect(p90.x).toBeCloseTo(100)
    expect(p90.y).toBeCloseTo(800)

    const p180 = computeNormalizedPlacement(200, 400, 180, target)
    expect(p180.rotateDegrees).toBe(-180)
    expect(p180.x).toBeCloseTo(500)
    expect(p180.y).toBeCloseTo(800)

    const p270 = computeNormalizedPlacement(400, 200, 270, target)
    expect(p270.rotateDegrees).toBe(90)
    expect(p270.x).toBeCloseTo(500)
    expect(p270.y).toBeCloseTo(0)
  })

  it('resolves match-first, a4, letter, and original target modes', () => {
    expect(resolveMergeTargetSize('original', A4_SIZE)).toBeNull()
    expect(resolveMergeTargetSize('a4', LETTER_SIZE)).toEqual(A4_SIZE)
    expect(resolveMergeTargetSize('letter', A4_SIZE)).toEqual(LETTER_SIZE)
    expect(resolveMergeTargetSize('match-first', LETTER_SIZE)).toEqual(LETTER_SIZE)
  })

  it('normalizes mixed A4, US Letter, and rotated receipt PDFs to identical dimensions during merge', async () => {
    const a4Doc = await PDFDocument.create()
    const a4Page = a4Doc.addPage([A4_SIZE.width, A4_SIZE.height])
    a4Page.drawText('Page 1 A4', { x: 40, y: 780 })

    const mixedDoc = await PDFDocument.create()
    const letterPage = mixedDoc.addPage([LETTER_SIZE.width, LETTER_SIZE.height])
    letterPage.drawText('Page 2 Letter', { x: 40, y: 700 })
    const receiptPage = mixedDoc.addPage([300, 900])
    receiptPage.setRotation(degrees(90))
    receiptPage.drawText('Page 3 Receipt', { x: 20, y: 200 })

    const a4Bytes = (await a4Doc.save()).buffer as ArrayBuffer
    const mixedBytes = (await mixedDoc.save()).buffer as ArrayBuffer

    // Default merge = match-first -> all pages exact A4
    const mergedDefault = await executePdfOperation({
      operation: 'merge',
      inputs: [a4Bytes.slice(0), mixedBytes.slice(0)],
    })
    expect(mergedDefault.operation).toBe('merge')
    if (mergedDefault.operation !== 'merge') throw new Error('unexpected')
    expect(mergedDefault.pageCount).toBe(3)
    expect(mergedDefault.normalizedCount).toBe(2)

    const outDoc = await PDFDocument.load(mergedDefault.data)
    for (const p of outDoc.getPages()) {
      const { width, height } = p.getSize()
      expect(width).toBeCloseTo(A4_SIZE.width, 1)
      expect(height).toBeCloseTo(A4_SIZE.height, 1)
    }

    // Original mode leaves page sizes untouched
    const mergedOrig = await executePdfOperation({
      operation: 'merge',
      inputs: [a4Bytes.slice(0), mixedBytes.slice(0)],
      options: { pageSize: 'original' },
    })
    if (mergedOrig.operation !== 'merge') throw new Error('unexpected')
    expect(mergedOrig.normalizedCount).toBeUndefined()
    const origDoc = await PDFDocument.load(mergedOrig.data)
    expect(origDoc.getPage(0).getSize().width).toBeCloseTo(A4_SIZE.width, 1)
    expect(origDoc.getPage(1).getSize().width).toBeCloseTo(LETTER_SIZE.width, 1)
    expect(origDoc.getPage(2).getSize().width).toBeCloseTo(300, 1)
  })
})
