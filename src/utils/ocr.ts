export const OCR_MAX_PDF_PAGES = 100
export const OCR_MAX_OUTPUT_CHARACTERS = 2_000_000

export type OcrInputKind = 'image' | 'pdf'
export type OcrLimitErrorCode = 'empty-input' | 'input-too-large' | 'page-limit' | 'text-limit' | 'unsupported-input'

export class OcrLimitError extends Error {
  readonly code: OcrLimitErrorCode

  constructor(code: OcrLimitErrorCode) {
    super(code)
    this.name = 'OcrLimitError'
    this.code = code
  }
}

export function validateOcrInput(file: Pick<File, 'name' | 'size' | 'type'>, maxInputBytes: number): OcrInputKind {
  if (!Number.isSafeInteger(file.size) || file.size < 1) throw new OcrLimitError('empty-input')
  if (!Number.isSafeInteger(maxInputBytes) || maxInputBytes < 1 || file.size > maxInputBytes) {
    throw new OcrLimitError('input-too-large')
  }
  const kind = classifyOcrInput(file)
  if (!kind) throw new OcrLimitError('unsupported-input')
  return kind
}

export function classifyOcrInput(file: Pick<File, 'name' | 'type'>): OcrInputKind | null {
  const type = file.type.toLowerCase().split(';', 1)[0].trim()
  const name = file.name.toLowerCase()
  if (type === 'application/pdf') return 'pdf'
  if (/^image\/(?:avif|bmp|gif|hei[cf]|jpeg|png|webp)$/.test(type)) return 'image'
  if (name.endsWith('.pdf')) return 'pdf'
  if (/\.(?:avif|bmp|gif|hei[cf]|jpe?g|png|webp)$/.test(name)) return 'image'
  return null
}

export function validateOcrPageCount(pageCount: number): void {
  if (!Number.isSafeInteger(pageCount) || pageCount < 1 || pageCount > OCR_MAX_PDF_PAGES) {
    throw new OcrLimitError('page-limit')
  }
}

export class OcrTextAccumulator {
  private readonly parts: string[] = []
  private characterCount = 0
  private readonly separator: string
  private readonly maxCharacters: number

  constructor(separator: string, maxCharacters = OCR_MAX_OUTPUT_CHARACTERS) {
    if (!Number.isSafeInteger(maxCharacters) || maxCharacters < 1) throw new RangeError('Invalid OCR text limit.')
    this.separator = separator
    this.maxCharacters = maxCharacters
  }

  append(value: string): void {
    const text = value.trim()
    if (!text) return
    const prefix = this.parts.length ? this.separator : ''
    const additionalCharacters = prefix.length + text.length
    if (
      !Number.isSafeInteger(additionalCharacters)
      || additionalCharacters > this.maxCharacters - this.characterCount
    ) {
      throw new OcrLimitError('text-limit')
    }
    if (prefix) this.parts.push(prefix)
    this.parts.push(text)
    this.characterCount += additionalCharacters
  }

  toString(): string {
    return this.parts.join('')
  }
}

export function throwIfOcrAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException('Local OCR was cancelled.', 'AbortError')
}
