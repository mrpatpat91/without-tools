import { describe, expect, it } from 'vitest'
import {
  OCR_MAX_PDF_PAGES,
  OcrLimitError,
  OcrTextAccumulator,
  classifyOcrInput,
  throwIfOcrAborted,
  validateOcrInput,
  validateOcrPageCount,
} from './ocr'

describe('bounded OCR input and output', () => {
  it('accepts only catalog image and PDF inputs, including extension fallbacks', () => {
    expect(classifyOcrInput({ name: 'scan.bin', type: 'application/pdf' })).toBe('pdf')
    expect(classifyOcrInput({ name: 'scan.PDF', type: '' })).toBe('pdf')
    expect(classifyOcrInput({ name: 'photo.bin', type: 'image/heic' })).toBe('image')
    expect(classifyOcrInput({ name: 'photo.JPEG', type: '' })).toBe('image')
    expect(classifyOcrInput({ name: 'vector.svg', type: 'image/svg+xml' })).toBeNull()
    expect(classifyOcrInput({ name: 'notes.txt', type: 'text/plain' })).toBeNull()
  })

  it('enforces a non-empty, bounded file before any bytes are read', () => {
    expect(validateOcrInput({ name: 'scan.png', type: 'image/png', size: 10 }, 10)).toBe('image')
    expect(() => validateOcrInput({ name: 'scan.png', type: 'image/png', size: 0 }, 10))
      .toThrow(new OcrLimitError('empty-input'))
    expect(() => validateOcrInput({ name: 'scan.png', type: 'image/png', size: 11 }, 10))
      .toThrow(new OcrLimitError('input-too-large'))
    expect(() => validateOcrInput({ name: 'scan.svg', type: 'image/svg+xml', size: 1 }, 10))
      .toThrow(new OcrLimitError('unsupported-input'))
  })

  it('rejects PDFs outside the explicit page bound', () => {
    expect(() => validateOcrPageCount(1)).not.toThrow()
    expect(() => validateOcrPageCount(OCR_MAX_PDF_PAGES)).not.toThrow()
    expect(() => validateOcrPageCount(OCR_MAX_PDF_PAGES + 1)).toThrow(new OcrLimitError('page-limit'))
    expect(() => validateOcrPageCount(Number.NaN)).toThrow(new OcrLimitError('page-limit'))
  })

  it('joins non-empty pages and fails instead of truncating an oversized result', () => {
    const text = new OcrTextAccumulator('\n--- Page ---\n', 30)
    text.append(' First page ')
    text.append('')
    text.append('Second')
    expect(text.toString()).toBe('First page\n--- Page ---\nSecond')
    expect(() => text.append('too much text')).toThrow(new OcrLimitError('text-limit'))
    expect(text.toString()).toBe('First page\n--- Page ---\nSecond')
  })

  it('maps cancellation to a standard AbortError', () => {
    const controller = new AbortController()
    controller.abort()
    expect(() => throwIfOcrAborted(controller.signal)).toThrow(expect.objectContaining({ name: 'AbortError' }))
  })
})
