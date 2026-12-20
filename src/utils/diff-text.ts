export type DiffFileKind = 'text' | 'docx' | 'pdf'
export type DiffTextErrorCode =
  | 'unsupported'
  | 'invalid-file'
  | 'binary-text'
  | 'unsafe-archive'

export interface ExtractedDiffText {
  kind: DiffFileKind
  text: string
  warnings: string[]
}

export interface PdfTextItemLike {
  str: string
  hasEOL?: boolean
  dir?: string
  width?: number
  height?: number
  transform?: readonly number[]
}

type PlainTextEncoding = 'utf-8' | 'utf-16le' | 'utf-16be'

interface PdfTextRun {
  item: PdfTextItemLike
  text: string
}

interface PdfTextGeometry {
  x: number
  y: number
  unitX: number
  unitY: number
  width: number
  height: number
}

interface DiffParseWorkerRequest {
  kind: 'text' | 'docx'
  bytes: ArrayBuffer
}

type DiffParseWorkerResponse =
  | { ok: true; text: string }
  | { ok: false; code: 'invalid-file' | 'binary-text' | 'parse-failed' }

const MAX_DOCX_ENTRIES = 2_048
const MAX_DOCX_ENTRY_BYTES = 64 * 1024 * 1024
const MAX_DOCX_TOTAL_BYTES = 128 * 1024 * 1024
const MAX_DOCX_COMPRESSION_RATIO = 200

export class DiffTextError extends Error {
  readonly code: DiffTextErrorCode

  constructor(code: DiffTextErrorCode, message: string) {
    super(message)
    this.name = 'DiffTextError'
    this.code = code
  }
}

export function detectDiffFileKind(file: Pick<File, 'name' | 'type'>): DiffFileKind | null {
  const type = file.type.toLowerCase().split(';', 1)[0].trim()
  const name = file.name.toLowerCase()
  if (type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf'
  if (type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || name.endsWith('.docx')) return 'docx'
  if (type.startsWith('text/') || /\.(?:txt|text|md|markdown|csv|tsv|log|json|xml|html?|css|m?js|ts)$/i.test(name)) return 'text'
  return null
}

export function pdfTextItemsToString(items: readonly unknown[]): string {
  let output = ''
  let previous: PdfTextRun | null = null

  for (const item of items) {
    if (!isPdfTextItem(item)) continue
    const text = normalizePdfTextItem(item.str)
    if (previous && text) output += pdfTextSeparator(previous, { item, text })
    output += text

    if (item.hasEOL) {
      output += '\n'
      previous = null
    } else if (text) {
      previous = { item, text }
    }
  }

  return normalizeExtractedPdfText(output)
}

export async function extractDiffText(file: File, signal?: AbortSignal): Promise<ExtractedDiffText> {
  throwIfDiffAborted(signal)
  const kind = detectDiffFileKind(file)
  if (!kind) throw new DiffTextError('unsupported', 'Unsupported file type.')

  if (kind === 'text') {
    const bytes = await file.arrayBuffer()
    throwIfDiffAborted(signal)
    const text = await parseDiffFileInWorker('text', bytes, signal)
    return { kind, text, warnings: [] }
  }
  if (kind === 'docx') return extractDocxText(file, signal)
  return extractPdfText(file, signal)
}

async function extractDocxText(file: File, signal?: AbortSignal): Promise<ExtractedDiffText> {
  const arrayBuffer = await file.arrayBuffer()
  throwIfDiffAborted(signal)
  validateDocxArchive(new Uint8Array(arrayBuffer))
  const text = await parseDiffFileInWorker('docx', arrayBuffer, signal)
  throwIfDiffAborted(signal)
  return {
    kind: 'docx',
    text,
    warnings: [],
  }
}

function parseDiffFileInWorker(
  kind: 'text' | 'docx',
  bytes: ArrayBuffer,
  signal?: AbortSignal,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../workers/diff-parse.worker.ts', import.meta.url), {
      type: 'module',
      name: 'without-diff-parser',
    })
    let settled = false
    let timeout: ReturnType<typeof setTimeout> | undefined
    const finish = (callback: () => void): void => {
      if (settled) return
      settled = true
      if (timeout !== undefined) globalThis.clearTimeout(timeout)
      signal?.removeEventListener('abort', abort)
      worker.terminate()
      callback()
    }
    timeout = globalThis.setTimeout(() => {
      finish(() => reject(new Error('Parser worker timed out.')))
    }, 60_000)
    const abort = (): void => finish(() => reject(abortError()))
    worker.addEventListener('message', ({ data }: MessageEvent<DiffParseWorkerResponse>) => {
      if (!data || typeof data !== 'object' || typeof data.ok !== 'boolean') {
        finish(() => reject(new Error('Parser worker returned invalid data.')))
        return
      }
      if (data.ok && typeof data.text === 'string') {
        finish(() => resolve(data.text))
        return
      }
      const code = data.ok ? 'invalid-file' : data.code
      finish(() => reject(new DiffTextError(
        code === 'binary-text' ? 'binary-text' : 'invalid-file',
        'The selected file could not be read.',
      )))
    }, { once: true })
    worker.addEventListener('error', (event) => {
      event.preventDefault()
      finish(() => reject(new Error('Parser worker failed.')))
    }, { once: true })
    worker.addEventListener('messageerror', () => {
      finish(() => reject(new Error('Parser worker failed.')))
    }, { once: true })
    signal?.addEventListener('abort', abort, { once: true })
    try {
      worker.postMessage({ kind, bytes } satisfies DiffParseWorkerRequest, [bytes])
    } catch {
      finish(() => reject(new Error('Parser worker could not start.')))
    }
  })
}

async function extractPdfText(file: File, signal?: AbortSignal): Promise<ExtractedDiffText> {
  const header = new Uint8Array(await file.slice(0, 1_024).arrayBuffer())
  throwIfDiffAborted(signal)
  if (!containsAscii(header, '%PDF-')) {
    throw new DiffTextError('invalid-file', 'PDF header is missing.')
  }
  const { loadPdf } = await import('./pdfjs')
  const pdf = await loadPdf(await file.arrayBuffer())
  const pages: string[] = []

  try {
    if (!Number.isInteger(pdf.numPages) || pdf.numPages < 0) {
      throw new DiffTextError('invalid-file', 'PDF page count is invalid.')
    }
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      throwIfDiffAborted(signal)
      const page = await pdf.getPage(pageNumber)
      try {
        const content = await page.getTextContent()
        throwIfDiffAborted(signal)
        const pageText = pdfTextItemsToString(content.items)
        pages.push(pageText)
      } finally {
        page.cleanup()
      }
    }
    const text = pages.join('\n\n')
    return { kind: 'pdf', text, warnings: [] }
  } finally {
    await pdf.destroy()
  }
}

function throwIfDiffAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return
  const error = new Error('Local text extraction was cancelled.')
  error.name = 'AbortError'
  throw error
}

function isPdfTextItem(value: unknown): value is PdfTextItemLike {
  return typeof value === 'object' && value !== null && 'str' in value && typeof value.str === 'string'
}

export function isLikelyBinaryText(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false
  const encoding = detectUtf16Encoding(bytes)
  if (encoding) {
    try {
      const completeLength = bytes.length - (bytes.length % 2)
      const decoded = new TextDecoder(encoding).decode(bytes.subarray(0, completeLength))
      return isLikelyBinaryDecodedText(decoded)
    } catch {
      return true
    }
  }

  let controls = 0
  for (const byte of bytes) {
    if (byte === 0) return true
    if (byte < 32 && byte !== 9 && byte !== 10 && byte !== 12 && byte !== 13) controls += 1
  }
  return controls > 8 && controls / bytes.length > 0.02
}

function detectUtf16Encoding(bytes: Uint8Array): Exclude<PlainTextEncoding, 'utf-8'> | null {
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le'
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be'
  }

  const pairCount = Math.min(Math.floor(bytes.length / 2), 2_048)
  if (pairCount < 2) return null
  let zeroEven = 0
  let zeroOdd = 0
  for (let pair = 0; pair < pairCount; pair += 1) {
    if (bytes[pair * 2] === 0) zeroEven += 1
    if (bytes[pair * 2 + 1] === 0) zeroOdd += 1
  }

  const evenRatio = zeroEven / pairCount
  const oddRatio = zeroOdd / pairCount
  const candidate = oddRatio >= 0.6 && evenRatio <= 0.2
    ? 'utf-16le'
    : evenRatio >= 0.6 && oddRatio <= 0.2
      ? 'utf-16be'
      : null
  if (!candidate) return null

  const decoded = new TextDecoder(candidate).decode(bytes.subarray(0, pairCount * 2))
  return isLikelyBinaryDecodedText(decoded) ? null : candidate
}

function isLikelyBinaryDecodedText(text: string): boolean {
  if (!text) return false
  let controls = 0
  for (const character of text) {
    const codePoint = character.codePointAt(0) ?? 0
    if (codePoint === 0) return true
    if (
      (codePoint < 32 || (codePoint >= 0x7f && codePoint <= 0x9f))
      && codePoint !== 9
      && codePoint !== 10
      && codePoint !== 12
      && codePoint !== 13
    ) {
      controls += 1
    }
  }
  return controls > 8 && controls / text.length > 0.02
}

function normalizePdfTextItem(text: string): string {
  return text
    .replace(/\r\n?/gu, '\n')
    .replace(/[\u00a0\u2007\u202f]/gu, ' ')
    .replace(/[^\S\n\r]+/gu, ' ')
}

function normalizeExtractedPdfText(text: string): string {
  return normalizePdfTextItem(text)
    .replace(/ *\n */gu, '\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim()
}

function pdfTextSeparator(left: PdfTextRun, right: PdfTextRun): string {
  if (/\s$/u.test(left.text) || /^\s/u.test(right.text)) return ''

  const geometrySeparator = separatorFromPdfGeometry(left, right)
  if (geometrySeparator !== null) return geometrySeparator

  if (/^[,.;:!?%\u2026)\]}\u00bb\u201d\u2019]/u.test(right.text)) return ''
  if (/[([{\u00ab\u201e\u201c\u2018\-\u2010\u2011\u2012\u2013\u2014/]$/u.test(left.text)) return ''
  return ' '
}

function separatorFromPdfGeometry(left: PdfTextRun, right: PdfTextRun): string | null {
  if (left.item.dir === 'rtl' || right.item.dir === 'rtl' || left.item.dir === 'ttb' || right.item.dir === 'ttb') {
    return null
  }
  const leftGeometry = getPdfTextGeometry(left.item)
  const rightGeometry = getPdfTextGeometry(right.item)
  if (!leftGeometry || !rightGeometry) return null

  const directionDot = leftGeometry.unitX * rightGeometry.unitX + leftGeometry.unitY * rightGeometry.unitY
  if (directionDot < 0.98) return null

  const deltaX = rightGeometry.x - leftGeometry.x
  const deltaY = rightGeometry.y - leftGeometry.y
  const perpendicularDistance = Math.abs(deltaX * -leftGeometry.unitY + deltaY * leftGeometry.unitX)
  const lineTolerance = Math.max(leftGeometry.height, rightGeometry.height) * 0.75
  if (perpendicularDistance > lineTolerance) return '\n'

  const projectedDistance = deltaX * leftGeometry.unitX + deltaY * leftGeometry.unitY
  const gap = projectedDistance - leftGeometry.width
  const averageWidths = [
    averagePdfCharacterWidth(leftGeometry.width, left.text),
    averagePdfCharacterWidth(rightGeometry.width, right.text),
  ].filter((value): value is number => value !== null)
  const averageWidth = averageWidths.length > 0 ? Math.min(...averageWidths) : Math.max(leftGeometry.height, rightGeometry.height) * 0.5
  const wordGapThreshold = Math.max(0.01, averageWidth * 0.25)

  if (gap > wordGapThreshold) return ' '
  if (gap < -Math.max(leftGeometry.height, rightGeometry.height)) return ' '
  return ''
}

function getPdfTextGeometry(item: PdfTextItemLike): PdfTextGeometry | null {
  const transform = item.transform
  if (!transform || transform.length < 6 || !transform.slice(0, 6).every(Number.isFinite)) return null
  if (typeof item.width !== 'number' || !Number.isFinite(item.width) || item.width < 0) return null

  const baselineLength = Math.hypot(transform[0], transform[1])
  if (baselineLength === 0) return null
  const fallbackHeight = Math.hypot(transform[2], transform[3]) || baselineLength
  const height = typeof item.height === 'number' && Number.isFinite(item.height) && item.height > 0
    ? Math.abs(item.height)
    : fallbackHeight
  return {
    x: transform[4],
    y: transform[5],
    unitX: transform[0] / baselineLength,
    unitY: transform[1] / baselineLength,
    width: Math.abs(item.width),
    height,
  }
}

function averagePdfCharacterWidth(width: number, text: string): number | null {
  const characterCount = Array.from(text.replace(/\s/gu, '')).length
  return characterCount > 0 && width > 0 ? width / characterCount : null
}

export function validateDocxArchive(bytes: Uint8Array): void {
  if (bytes.length < 22 || readUint32(bytes, 0) !== 0x04034b50) {
    throw new DiffTextError('invalid-file', 'DOCX ZIP header is missing.')
  }

  const eocdOffset = findEndOfCentralDirectory(bytes)
  if (eocdOffset < 0) throw new DiffTextError('invalid-file', 'DOCX central directory is missing.')

  const diskNumber = readUint16(bytes, eocdOffset + 4)
  const directoryDisk = readUint16(bytes, eocdOffset + 6)
  const entriesOnDisk = readUint16(bytes, eocdOffset + 8)
  const entries = readUint16(bytes, eocdOffset + 10)
  const directorySize = readUint32(bytes, eocdOffset + 12)
  const directoryOffset = readUint32(bytes, eocdOffset + 16)
  if (
    diskNumber !== 0
    || directoryDisk !== 0
    || entriesOnDisk !== entries
    || entries === 0xffff
    || directorySize === 0xffffffff
    || directoryOffset === 0xffffffff
  ) {
    throw new DiffTextError('unsafe-archive', 'Multi-volume and ZIP64 DOCX files are not supported.')
  }
  if (entries === 0) throw new DiffTextError('invalid-file', 'DOCX ZIP directory is empty.')
  if (entries > MAX_DOCX_ENTRIES) throw new DiffTextError('unsafe-archive', 'DOCX ZIP contains too many entries.')

  const directoryEnd = directoryOffset + directorySize
  if (directoryOffset >= eocdOffset || directoryEnd !== eocdOffset || directoryEnd > bytes.length) {
    throw new DiffTextError('invalid-file', 'DOCX central directory is invalid.')
  }

  let cursor = directoryOffset
  let hasContentTypes = false
  let hasDocument = false
  const localRanges: Array<{ start: number; end: number }> = []
  const decoder = new TextDecoder()
  let totalUncompressedSize = 0

  for (let entry = 0; entry < entries; entry += 1) {
    if (cursor + 46 > directoryEnd || readUint32(bytes, cursor) !== 0x02014b50) {
      throw new DiffTextError('invalid-file', 'DOCX ZIP entry is invalid.')
    }
    const flags = readUint16(bytes, cursor + 8)
    const compressionMethod = readUint16(bytes, cursor + 10)
    const compressedSize = readUint32(bytes, cursor + 20)
    const uncompressedSize = readUint32(bytes, cursor + 24)
    const nameLength = readUint16(bytes, cursor + 28)
    const extraLength = readUint16(bytes, cursor + 30)
    const commentLength = readUint16(bytes, cursor + 32)
    const localHeaderOffset = readUint32(bytes, cursor + 42)
    if (
      (flags & 1) !== 0
      || (compressionMethod !== 0 && compressionMethod !== 8)
      || compressedSize === 0xffffffff
      || uncompressedSize === 0xffffffff
    ) {
      throw new DiffTextError('unsafe-archive', 'DOCX ZIP entry uses an unsupported feature.')
    }
    totalUncompressedSize += uncompressedSize
    const compressionRatio = compressedSize === 0
      ? (uncompressedSize === 0 ? 1 : Number.POSITIVE_INFINITY)
      : uncompressedSize / compressedSize
    if (
      uncompressedSize > MAX_DOCX_ENTRY_BYTES
      || totalUncompressedSize > MAX_DOCX_TOTAL_BYTES
      || compressionRatio > MAX_DOCX_COMPRESSION_RATIO
    ) {
      throw new DiffTextError('unsafe-archive', 'DOCX ZIP expands beyond the safe processing limit.')
    }

    const next = cursor + 46 + nameLength + extraLength + commentLength
    if (next > directoryEnd || localHeaderOffset + 30 > directoryOffset || readUint32(bytes, localHeaderOffset) !== 0x04034b50) {
      throw new DiffTextError('invalid-file', 'DOCX ZIP entry points outside the archive.')
    }
    const localNameLength = readUint16(bytes, localHeaderOffset + 26)
    const localExtraLength = readUint16(bytes, localHeaderOffset + 28)
    const dataOffset = localHeaderOffset + 30 + localNameLength + localExtraLength
    const dataEnd = dataOffset + compressedSize
    if (dataOffset > directoryOffset || dataEnd > directoryOffset) {
      throw new DiffTextError('invalid-file', 'DOCX ZIP data exceeds the archive bounds.')
    }
    localRanges.push({ start: localHeaderOffset, end: dataEnd })
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength))
    const lowerName = name.toLowerCase()
    hasContentTypes ||= lowerName === '[content_types].xml'
    hasDocument ||= lowerName === 'word/document.xml'
    cursor = next
  }

  if (cursor !== directoryEnd || !hasContentTypes || !hasDocument) {
    throw new DiffTextError('invalid-file', 'ZIP archive is not a DOCX document.')
  }
  localRanges.sort((left, right) => left.start - right.start)
  for (let index = 1; index < localRanges.length; index += 1) {
    if (localRanges[index].start < localRanges[index - 1].end) {
      throw new DiffTextError('invalid-file', 'DOCX ZIP entries overlap.')
    }
  }
}

function abortError(): Error {
  const error = new Error('Local text extraction was cancelled.')
  error.name = 'AbortError'
  return error
}

function findEndOfCentralDirectory(bytes: Uint8Array): number {
  const minimum = Math.max(0, bytes.length - 22 - 0xffff)
  for (let offset = bytes.length - 22; offset >= minimum; offset -= 1) {
    if (readUint32(bytes, offset) !== 0x06054b50) continue
    const commentLength = readUint16(bytes, offset + 20)
    if (offset + 22 + commentLength === bytes.length) return offset
  }
  return -1
}

function containsAscii(bytes: Uint8Array, expected: string): boolean {
  outer: for (let offset = 0; offset <= bytes.length - expected.length; offset += 1) {
    for (let index = 0; index < expected.length; index += 1) {
      if (bytes[offset + index] !== expected.charCodeAt(index)) continue outer
    }
    return true
  }
  return false
}

function readUint16(bytes: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 2 > bytes.length) return -1
  return bytes[offset] | (bytes[offset + 1] << 8)
}

function readUint32(bytes: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 4 > bytes.length) return -1
  return (
    bytes[offset]
    + bytes[offset + 1] * 0x100
    + bytes[offset + 2] * 0x10000
    + bytes[offset + 3] * 0x1000000
  )
}
