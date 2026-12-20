import { PDFDocument, degrees } from 'pdf-lib'
import { describe, expect, it, vi } from 'vitest'
import {
  normalizePdfPageRotation,
  reorderPdfPages,
  validatePdfPagePlan,
  writePdfPages,
} from './pdf-pages'
import { writePdfPagesCore } from '../workers/pdf-lib-core'

describe('PDF page plan', () => {
  it('reorders immutably and ignores stale drag indices', () => {
    const pages = ['one', 'two', 'three']
    expect(reorderPdfPages(pages, 0, 2)).toEqual(['two', 'three', 'one'])
    expect(reorderPdfPages(pages, -1, 2)).toEqual(pages)
    expect(reorderPdfPages(pages, 1, 8)).toEqual(pages)
    expect(pages).toEqual(['one', 'two', 'three'])
  })

  it('normalizes right-angle rotations and rejects malformed plans', () => {
    expect(normalizePdfPageRotation(-90)).toBe(270)
    expect(normalizePdfPageRotation(450)).toBe(90)
    expect(() => normalizePdfPageRotation(45)).toThrow(/multiple of 90/i)
    expect(() => validatePdfPagePlan([], 3)).toThrow(/at least one/i)
    expect(() => validatePdfPagePlan([{ originalIndex: 3, rotation: 0 }], 3)).toThrow(/invalid source page/i)
  })
})

describe('PDF page writer', () => {
  it('writes the requested order, rotations and deletion as a valid PDF', async () => {
    const source = await PDFDocument.create()
    const first = source.addPage([200, 300])
    const second = source.addPage([310, 220])
    const third = source.addPage([420, 500])
    first.setRotation(degrees(0))
    second.setRotation(degrees(90))
    third.setRotation(degrees(270))
    const sourceBytes = await source.save()
    const progress = vi.fn()

    const input = new Uint8Array(sourceBytes).slice().buffer
    const result = await writePdfPagesCore({
      operation: 'write-pages',
      input,
      options: { plan: [
        { originalIndex: 2, rotation: 180 },
        { originalIndex: 0, rotation: 90 },
      ] },
    }, progress)
    const output = await PDFDocument.load(result.data)

    expect(output.getPageCount()).toBe(2)
    expect(output.getPages().map((page) => [page.getWidth(), page.getHeight()])).toEqual([
      [420, 500],
      [200, 300],
    ])
    expect(output.getPages().map((page) => page.getRotation().angle)).toEqual([90, 90])
    expect(progress.mock.calls).toEqual([
      [{ completed: 1, total: 2 }],
      [{ completed: 2, total: 2 }],
    ])
  })

  it('stops before parsing when cancelled', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(writePdfPages(new Uint8Array([1, 2, 3]), [
      { originalIndex: 0, rotation: 0 },
    ], controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })
})
