import { describe, expect, it } from 'vitest'
import { flattenOcrWords, placeOcrWord } from './pdfpolish-ocrpdf'

describe('OCR word helpers', () => {
  it('flattens nested blocks and drops empty or invalid boxes', () => {
    const words = flattenOcrWords([{
      paragraphs: [{ lines: [{ words: [
        { text: ' Hallo ', bbox: { x0: 10, y0: 20, x1: 60, y1: 40 } },
        { text: '  ', bbox: { x0: 0, y0: 0, x1: 5, y1: 5 } },
        { text: 'bad', bbox: { x0: 10, y0: 10, x1: 10, y1: 20 } },
      ] }] }],
    }])
    expect(words).toEqual([{ text: 'Hallo', x0: 10, y0: 20, x1: 60, y1: 40 }])
    expect(flattenOcrWords(null)).toEqual([])
  })

  it('places a word in PDF coordinates with a bottom-left origin', () => {
    const page = { imageWidth: 1000, imageHeight: 2000, pageWidth: 500, pageHeight: 1000 }
    const placement = placeOcrWord({ text: 'x', x0: 100, y0: 200, x1: 300, y1: 260 }, page, 2)
    expect(placement.x).toBe(50)
    // box height 30pt; width-fit would be 50 but is clamped to 45
    expect(placement.size).toBe(45)
    expect(placement.y).toBeCloseTo(1000 - 130 + 6)
  })
})
