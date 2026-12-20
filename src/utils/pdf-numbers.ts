export type PdfPageNumberPosition = 'bottom-center' | 'bottom-right' | 'bottom-left' | 'top-center' | 'top-right' | 'top-left'
export type PdfPageNumberStyle = 'plain' | 'page-of-total' | 'slash-total'
export type PdfPageNumberLocale = 'de' | 'en'

export interface PdfPageNumberPlacement {
  x: number
  y: number
}

export function normalisePageNumberStart(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.min(Number.MAX_SAFE_INTEGER, Math.max(1, Math.floor(value)))
}

export function formatPdfPageNumber(
  pageIndex: number,
  totalPages: number,
  startNumber: number,
  style: PdfPageNumberStyle,
  locale: PdfPageNumberLocale,
): string {
  if (!Number.isInteger(pageIndex) || !Number.isInteger(totalPages) || pageIndex < 0 || totalPages < 1 || pageIndex >= totalPages) {
    throw new RangeError('Invalid PDF page index.')
  }
  const first = normalisePageNumberStart(startNumber)
  const current = first + pageIndex
  const last = first + totalPages - 1
  if (!Number.isSafeInteger(current) || !Number.isSafeInteger(last)) throw new RangeError('PDF page number is too large.')
  if (style === 'plain') return String(current)
  if (style === 'slash-total') return `${current} / ${last}`
  return locale === 'en' ? `Page ${current} of ${last}` : `Seite ${current} von ${last}`
}

export function calculatePdfPageNumberPlacement(
  pageWidth: number,
  pageHeight: number,
  textWidth: number,
  fontSize: number,
  position: PdfPageNumberPosition,
  horizontalMargin = 28,
  bottomMargin = 18,
): PdfPageNumberPlacement {
  assertPositiveFinite(pageWidth, 'pageWidth')
  assertPositiveFinite(pageHeight, 'pageHeight')
  assertNonNegativeFinite(textWidth, 'textWidth')
  assertPositiveFinite(fontSize, 'fontSize')
  assertNonNegativeFinite(horizontalMargin, 'horizontalMargin')
  assertNonNegativeFinite(bottomMargin, 'bottomMargin')

  const maximumX = Math.max(0, pageWidth - textWidth)
  const requestedX = position.endsWith('right')
    ? pageWidth - horizontalMargin - textWidth
    : position.endsWith('left') ? horizontalMargin : (pageWidth - textWidth) / 2
  const requestedY = position.startsWith('top') ? pageHeight - bottomMargin - fontSize : bottomMargin
  return {
    x: clamp(requestedX, 0, maximumX),
    y: clamp(requestedY, 0, Math.max(0, pageHeight - fontSize)),
  }
}

/** Whether a page (0-based index) receives a number. */
export function pageGetsNumber(pageIndex: number, skipFirst: boolean): boolean {
  return !(skipFirst && pageIndex === 0)
}

function assertPositiveFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be positive.`)
}

function assertNonNegativeFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) throw new RangeError(`${name} must not be negative.`)
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value))
}
