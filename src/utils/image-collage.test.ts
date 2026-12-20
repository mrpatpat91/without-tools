import { describe, expect, it } from 'vitest'
import { calculateImageCollageLayout } from './image-collage'

const images = [
  { width: 100, height: 50 },
  { width: 60, height: 80 },
]

describe('image collage layouts', () => {
  it('places images side by side in source order and centres their heights', () => {
    expect(calculateImageCollageLayout(images, 'side-by-side', { gap: 10 })).toEqual({
      width: 190,
      height: 100,
      columns: 2,
      rows: 1,
      scale: 1,
      limited: false,
      placements: [
        { sourceIndex: 0, x: 10, y: 25, width: 100, height: 50 },
        { sourceIndex: 1, x: 120, y: 10, width: 60, height: 80 },
      ],
    })
  })

  it('stacks images in source order and centres their widths', () => {
    expect(calculateImageCollageLayout(images, 'stacked', { gap: 10 })).toEqual({
      width: 120,
      height: 160,
      columns: 1,
      rows: 2,
      scale: 1,
      limited: false,
      placements: [
        { sourceIndex: 0, x: 10, y: 10, width: 100, height: 50 },
        { sourceIndex: 1, x: 30, y: 70, width: 60, height: 80 },
      ],
    })
  })

  it('chooses square-root columns for a contact sheet', () => {
    const sources = Array.from({ length: 5 }, () => ({ width: 100, height: 50 }))
    const layout = calculateImageCollageLayout(sources, 'contact-sheet', { gap: 10 })

    expect({ width: layout.width, height: layout.height, columns: layout.columns, rows: layout.rows }).toEqual({
      width: 340,
      height: 130,
      columns: 3,
      rows: 2,
    })
    expect(layout.placements.map(({ sourceIndex, x, y }) => ({ sourceIndex, x, y }))).toEqual([
      { sourceIndex: 0, x: 10, y: 10 },
      { sourceIndex: 1, x: 120, y: 10 },
      { sourceIndex: 2, x: 230, y: 10 },
      { sourceIndex: 3, x: 10, y: 70 },
      { sourceIndex: 4, x: 120, y: 70 },
    ])
  })

  it('scales the complete layout into canvas safety limits', () => {
    const layout = calculateImageCollageLayout([
      { width: 4_000, height: 3_000 },
      { width: 4_000, height: 3_000 },
      { width: 4_000, height: 3_000 },
    ], 'side-by-side')

    expect(layout.width).toBeLessThanOrEqual(4_096)
    expect(layout.height).toBeLessThanOrEqual(4_096)
    expect(layout.width * layout.height).toBeLessThanOrEqual(16_000_000)
    expect(layout.scale).toBeLessThan(1)
    expect(layout.limited).toBe(true)
    expect(layout.placements.map(({ sourceIndex }) => sourceIndex)).toEqual([0, 1, 2])
  })

  it('rejects missing or invalid image dimensions', () => {
    expect(() => calculateImageCollageLayout([], 'contact-sheet')).toThrow(RangeError)
    expect(() => calculateImageCollageLayout([{ width: 0, height: 10 }], 'stacked')).toThrow(RangeError)
    expect(() => calculateImageCollageLayout([{ width: 10, height: 10 }], 'stacked', { gap: -1 })).toThrow(RangeError)
  })
})
