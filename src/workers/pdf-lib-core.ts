import {
  EncryptedPDFError,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRef,
  StandardFonts,
  degrees,
  rgb,
} from 'pdf-lib'
import {
  computeNormalizedPlacement,
  resolveMergeTargetSize,
  visualPageDimensions,
  type PageDimensions,
} from '../utils/pdf-merge-normalize'
import { normalizePdfPageRotation, validatePdfPagePlan } from '../utils/pdf-page-plan'
import {
  calculatePdfPageNumberPlacement,
  formatPdfPageNumber,
  normalisePageNumberStart,
} from '../utils/pdf-numbers'
import { PdfRangeError, parsePdfPageRanges, pdfPageIndicesInSourceOrder } from '../utils/pdf-ranges'
import { calculatePdfWatermarkLayout, normalizePageRotation, visualPointToPdf } from '../utils/pdf-watermark'
import type {
  PdfExtractRequest,
  PdfExtractResult,
  PdfMergeRequest,
  PdfMergeResult,
  PdfMetadataReadRequest,
  PdfMetadataReadResult,
  PdfMetadataWriteRequest,
  PdfMetadataWriteResult,
  PdfNumberPagesRequest,
  PdfNumberPagesResult,
  PdfSplitRequest,
  PdfSplitResult,
  PdfWatermarkRequest,
  PdfWatermarkResult,
  PdfWorkerErrorCode,
  PdfWorkerErrorDetails,
  PdfWorkerProgress,
  PdfWorkerRequest,
  PdfWorkerResult,
  PdfWritePagesRequest,
  PdfWritePagesResult,
} from './pdf-lib-protocol'

const PAGE_NUMBER_FONT_SIZE = 9
const PAGE_NUMBER_COLOR = rgb(115 / 255, 115 / 255, 115 / 255)
const MAX_METADATA_VALUE_LENGTH = 2048
const MAX_METADATA_KEYWORDS = 100
const MAX_RANGE_LENGTH = 10_000
const MAX_WATERMARK_LENGTH = 500
const MAX_MERGE_INPUTS = 100
const MAX_PDF_INPUT_BYTES = 150 * 1024 * 1024
const MAX_MERGE_INPUT_BYTES = 500 * 1024 * 1024
const MAX_PDF_OUTPUT_BYTES = 512 * 1024 * 1024
const MAX_PDF_PAGE_COUNT = 10_000
const MAX_SPLIT_OUTPUTS = 1_000

export class PdfCoreFailure extends Error {
  readonly code: PdfWorkerErrorCode
  readonly details?: PdfWorkerErrorDetails

  constructor(code: PdfWorkerErrorCode, details?: PdfWorkerErrorDetails) {
    super(code)
    this.name = 'PdfCoreFailure'
    this.code = code
    this.details = details
  }
}

export async function executePdfOperation(
  request: PdfWorkerRequest,
  onProgress?: (progress: PdfWorkerProgress) => void,
): Promise<PdfWorkerResult> {
  try {
    if (request.operation === 'merge') return await mergePdfs(request, onProgress)
    if (request.operation === 'split') return await splitPdf(request, onProgress)
    if (request.operation === 'extract') return await extractPdfPages(request)
    if (request.operation === 'metadata-read') return await readPdfMetadata(request)
    if (request.operation === 'metadata-write') return await writePdfMetadata(request)
    if (request.operation === 'number-pages') return await numberPdfPages(request, onProgress)
    if (request.operation === 'watermark') return await watermarkPdf(request, onProgress)
    return await writePdfPagesCore(request, onProgress)
  } catch (error) {
    if (error instanceof PdfCoreFailure) throw error
    if (error instanceof EncryptedPDFError || (error instanceof Error && /encrypted/i.test(error.message))) {
      throw new PdfCoreFailure('encrypted-pdf')
    }
    throw new PdfCoreFailure('operation-failed')
  }
}

async function mergePdfs(
  request: PdfMergeRequest,
  onProgress?: (progress: PdfWorkerProgress) => void,
): Promise<PdfMergeResult> {
  if (!Array.isArray(request.inputs) || request.inputs.length < 2 || request.inputs.length > MAX_MERGE_INPUTS) {
    throw new PdfCoreFailure('invalid-options')
  }
  if (request.inputs.reduce((total, input) => total + input.byteLength, 0) > MAX_MERGE_INPUT_BYTES) {
    throw new PdfCoreFailure('limits-exceeded')
  }
  const mode = request.options?.pageSize ?? 'match-first'
  const output = await PDFDocument.create()
  let mergedPageCount = 0
  let normalizedCount = 0
  let targetSize: PageDimensions | null = mode === 'a4' || mode === 'letter'
    ? resolveMergeTargetSize(mode, null)
    : null

  for (let index = 0; index < request.inputs.length; index += 1) {
    const source = await loadPdf(request.inputs[index])
    const sourcePageIndices = source.getPageIndices()
    mergedPageCount += sourcePageIndices.length
    if (mergedPageCount > MAX_PDF_PAGE_COUNT) throw new PdfCoreFailure('limits-exceeded')

    if (mode === 'match-first' && !targetSize && sourcePageIndices.length > 0) {
      const firstPage = source.getPage(sourcePageIndices[0])
      const { width, height } = firstPage.getCropBox()
      const visualFirst = visualPageDimensions(width, height, firstPage.getRotation().angle)
      targetSize = resolveMergeTargetSize(mode, visualFirst)
    }

    if (!targetSize) {
      const pages = await output.copyPages(source, sourcePageIndices)
      pages.forEach((page) => output.addPage(page))
    } else {
      for (const pageIdx of sourcePageIndices) {
        const srcPage = source.getPage(pageIdx)
        const crop = srcPage.getCropBox()
        const { width, height } = crop
        const rotAngle = srcPage.getRotation().angle
        const placement = computeNormalizedPlacement(width, height, rotAngle, targetSize)
        if (placement.alreadyMatches) {
          const [copied] = await output.copyPages(source, [pageIdx])
          output.addPage(copied)
        } else if (!srcPage.node.Contents()) {
          // Blank pages without /Contents cannot be passed to embedPage() without
          // crashing later inside output.save(). Emit an explicit blank target page.
          output.addPage([placement.targetWidth, placement.targetHeight])
          normalizedCount += 1
        } else {
          try {
            const embedded = await output.embedPage(srcPage, {
              left: crop.x,
              bottom: crop.y,
              right: crop.x + crop.width,
              top: crop.y + crop.height,
            })
            const outPage = output.addPage([placement.targetWidth, placement.targetHeight])
            outPage.drawPage(embedded, {
              x: placement.x,
              y: placement.y,
              width: placement.drawWidth,
              height: placement.drawHeight,
              ...(placement.rotateDegrees !== 0 ? { rotate: degrees(placement.rotateDegrees) } : {}),
            })
            normalizedCount += 1
          } catch {
            // Fallback gracefully if a PDF page has no embeddable content stream
            const [copied] = await output.copyPages(source, [pageIdx])
            output.addPage(copied)
          }
        }
      }
    }
    onProgress?.({ completed: index + 1, total: request.inputs.length })
  }
  return {
    operation: 'merge',
    data: ownedBuffer(await output.save()),
    pageCount: output.getPageCount(),
    ...(normalizedCount > 0 ? { normalizedCount } : {}),
  }
}

async function splitPdf(
  request: PdfSplitRequest,
  onProgress?: (progress: PdfWorkerProgress) => void,
): Promise<PdfSplitResult> {
  if (request.options.mode !== 'each' && request.options.mode !== 'ranges' && request.options.mode !== 'chunk100') {
    throw new PdfCoreFailure('invalid-options')
  }
  const source = await loadPdf(request.input)
  const pageCount = requirePages(source)
  const groups = request.options.mode === 'each'
    ? Array.from({ length: pageCount }, (_, index) => ({ first: index + 1, last: index + 1, pageIndices: [index] }))
    : request.options.mode === 'chunk100'
      ? Array.from({ length: Math.ceil(pageCount / 100) }, (_, chunkIdx) => {
          const start = chunkIdx * 100
          const end = Math.min(pageCount, start + 100)
          return {
            first: start + 1,
            last: end,
            pageIndices: Array.from({ length: end - start }, (_, offset) => start + offset),
          }
        })
      : parseRanges(request.options.range, pageCount)
  if (groups.length > MAX_SPLIT_OUTPUTS) throw new PdfCoreFailure('limits-exceeded')
  const outputs: PdfSplitResult['outputs'] = []
  let totalOutputBytes = 0

  for (let index = 0; index < groups.length; index += 1) {
    const group = groups[index]
    const output = await PDFDocument.create()
    const pages = await output.copyPages(source, group.pageIndices)
    pages.forEach((page) => output.addPage(page))
    const data = ownedBuffer(await output.save())
    totalOutputBytes += data.byteLength
    if (totalOutputBytes > MAX_PDF_OUTPUT_BYTES) throw new PdfCoreFailure('limits-exceeded')
    outputs.push({
      data,
      first: group.first,
      last: group.last,
      pageCount: group.pageIndices.length,
    })
    onProgress?.({ completed: index + 1, total: groups.length })
  }

  return { operation: 'split', outputs, sourcePageCount: pageCount }
}

async function extractPdfPages(request: PdfExtractRequest): Promise<PdfExtractResult> {
  const source = await loadPdf(request.input)
  const pageCount = requirePages(source)
  const indices = pdfPageIndicesInSourceOrder(parseRanges(request.options.range, pageCount))
  const output = await PDFDocument.create()
  const pages = await output.copyPages(source, indices)
  pages.forEach((page) => output.addPage(page))
  return {
    operation: 'extract',
    data: ownedBuffer(await output.save()),
    pageCount: indices.length,
  }
}

async function readPdfMetadata(request: PdfMetadataReadRequest): Promise<PdfMetadataReadResult> {
  const document = await loadPdf(request.input, false)
  return {
    operation: 'metadata-read',
    fields: {
      title: limitedMetadataValue(document.getTitle()),
      author: limitedMetadataValue(document.getAuthor()),
      subject: limitedMetadataValue(document.getSubject()),
      keywords: limitedMetadataValue(document.getKeywords()),
    },
  }
}

async function writePdfMetadata(request: PdfMetadataWriteRequest): Promise<PdfMetadataWriteResult> {
  validateMetadataOptions(request)
  const document = await loadPdf(request.input, false)
  if (request.options.removeAll) removeAllDocumentMetadata(document)
  else updateDocumentMetadata(document, request.options.fields)
  return {
    operation: 'metadata-write',
    data: ownedBuffer(await document.save()),
    pageCount: document.getPageCount(),
  }
}

async function numberPdfPages(
  request: PdfNumberPagesRequest,
  onProgress?: (progress: PdfWorkerProgress) => void,
): Promise<PdfNumberPagesResult> {
  const { locale, position, startNumber, style } = request.options
  if (
    (locale !== 'de' && locale !== 'en')
    || (position !== 'bottom-center' && position !== 'bottom-right')
    || (style !== 'plain' && style !== 'page-of-total')
    || !Number.isSafeInteger(startNumber)
    || startNumber < 1
  ) throw new PdfCoreFailure('invalid-options')

  const document = await loadPdf(request.input)
  const pages = document.getPages()
  requirePageCount(pages.length)
  const font = await document.embedFont(StandardFonts.Helvetica)
  const firstNumber = normalisePageNumberStart(startNumber)

  for (let pageIndex = 0; pageIndex < pages.length; pageIndex += 1) {
    const page = pages[pageIndex]
    const label = formatPdfPageNumber(pageIndex, pages.length, firstNumber, style, locale)
    const textWidth = font.widthOfTextAtSize(label, PAGE_NUMBER_FONT_SIZE)
    const crop = page.getCropBox()
    const rotation = normalizePageRotation(page.getRotation().angle)
    const rotated = rotation === 90 || rotation === 270
    const visualWidth = rotated ? crop.height : crop.width
    const visualHeight = rotated ? crop.width : crop.height
    const placement = calculatePdfPageNumberPlacement(
      visualWidth,
      visualHeight,
      textWidth,
      PAGE_NUMBER_FONT_SIZE,
      position,
    )
    const point = visualPointToPdf(placement.x, placement.y, crop.width, crop.height, rotation)
    page.drawText(label, {
      x: crop.x + point.x,
      y: crop.y + point.y,
      size: PAGE_NUMBER_FONT_SIZE,
      font,
      color: PAGE_NUMBER_COLOR,
      rotate: degrees(rotation),
    })
    onProgress?.({ completed: pageIndex + 1, total: pages.length })
  }

  return {
    operation: 'number-pages',
    data: ownedBuffer(await document.save({ useObjectStreams: true })),
    pageCount: pages.length,
  }
}

async function watermarkPdf(
  request: PdfWatermarkRequest,
  onProgress?: (progress: PdfWorkerProgress) => void,
): Promise<PdfWatermarkResult> {
  const { opacity, position, text } = request.options
  if (
    typeof text !== 'string'
    || !text.trim()
    || text.length > MAX_WATERMARK_LENGTH
    || (position !== 'diagonal' && position !== 'bottom-right')
    || !Number.isFinite(opacity)
    || opacity < 0
    || opacity > 1
  ) throw new PdfCoreFailure('invalid-options')

  try {
    const document = await loadPdf(request.input)
    const font = await document.embedFont(StandardFonts.HelveticaBold)
    const textWidthAtUnitSize = font.widthOfTextAtSize(text, 1)
    const textHeightAtUnitSize = font.heightAtSize(1)
    const pages = document.getPages()
    requirePageCount(pages.length)

    for (let index = 0; index < pages.length; index += 1) {
      const page = pages[index]
      const crop = page.getCropBox()
      const layout = calculatePdfWatermarkLayout(
        crop.width,
        crop.height,
        textWidthAtUnitSize,
        textHeightAtUnitSize,
        position,
        page.getRotation().angle,
      )
      page.drawText(text, {
        x: crop.x + layout.x,
        y: crop.y + layout.y,
        size: layout.fontSize,
        font,
        color: rgb(0, 0, 0),
        opacity,
        rotate: degrees(layout.rotation),
      })
      onProgress?.({ completed: index + 1, total: pages.length })
    }

    return {
      operation: 'watermark',
      data: ownedBuffer(await document.save()),
      pageCount: pages.length,
    }
  } catch (error) {
    if (isFontEncodingError(error)) throw new PdfCoreFailure('unsupported-text')
    throw error
  }
}

export async function writePdfPagesCore(
  request: PdfWritePagesRequest,
  onProgress?: (progress: PdfWorkerProgress) => void,
): Promise<PdfWritePagesResult> {
  if (!Array.isArray(request.options.plan)) throw new PdfCoreFailure('invalid-options')
  const source = await loadPdf(request.input)
  requirePageCount(source.getPageCount())
  if (request.options.plan.length > MAX_PDF_PAGE_COUNT) throw new PdfCoreFailure('limits-exceeded')
  const validatedPlan = validatePdfPagePlan(request.options.plan, source.getPageCount())
  const output = await PDFDocument.create()

  for (let index = 0; index < validatedPlan.length; index += 1) {
    const edit = validatedPlan[index]
    const [page] = await output.copyPages(source, [edit.originalIndex])
    page.setRotation(degrees(normalizePdfPageRotation(page.getRotation().angle + edit.rotation)))
    output.addPage(page)
    onProgress?.({ completed: index + 1, total: validatedPlan.length })
  }

  return {
    operation: 'write-pages',
    data: ownedBuffer(await output.save({ useObjectStreams: true })),
    pageCount: validatedPlan.length,
  }
}

function parseRanges(value: string, pageCount: number): ReturnType<typeof parsePdfPageRanges> {
  if (typeof value !== 'string' || value.length > MAX_RANGE_LENGTH) throw new PdfCoreFailure('invalid-options')
  try {
    return parsePdfPageRanges(value, pageCount)
  } catch (error) {
    if (!(error instanceof PdfRangeError)) throw error
    if (error.code === 'empty') throw new PdfCoreFailure('range-empty')
    if (error.code === 'invalid-format') throw new PdfCoreFailure('range-invalid-format')
    if (error.code === 'invalid-page') throw new PdfCoreFailure('range-invalid-page')
    if (error.code === 'reversed-range') throw new PdfCoreFailure('range-reversed')
    if (error.code === 'out-of-bounds') throw new PdfCoreFailure('range-out-of-bounds', { pageCount })
    if (error.code === 'invalid-page-count') throw new PdfCoreFailure('empty-pdf')
    throw new PdfCoreFailure('operation-failed')
  }
}

function validateMetadataOptions(request: PdfMetadataWriteRequest): void {
  if (typeof request.options.removeAll !== 'boolean') throw new PdfCoreFailure('invalid-options')
  if (request.options.removeAll) return
  const { fields } = request.options
  if (!fields || typeof fields !== 'object' || !Array.isArray(fields.keywords)) throw new PdfCoreFailure('invalid-options')
  const values = [fields.title, fields.author, fields.subject, ...fields.keywords]
  if (
    fields.keywords.length > MAX_METADATA_KEYWORDS
    || values.some((value) => typeof value !== 'string' || value.length > MAX_METADATA_VALUE_LENGTH)
  ) throw new PdfCoreFailure('invalid-options')
}

function updateDocumentMetadata(
  document: PDFDocument,
  fields: PdfMetadataWriteRequest['options']['fields'],
): void {
  setOrRemoveInfoValue(document, 'Title', fields.title, (value) => document.setTitle(value))
  setOrRemoveInfoValue(document, 'Author', fields.author, (value) => document.setAuthor(value))
  setOrRemoveInfoValue(document, 'Subject', fields.subject, (value) => document.setSubject(value))
  if (fields.keywords.length) document.setKeywords(fields.keywords)
  else removeInfoValue(document, 'Keywords')
  removeXmpMetadata(document)
}

function setOrRemoveInfoValue(
  document: PDFDocument,
  key: string,
  value: string,
  set: (value: string) => void,
): void {
  if (value) set(value)
  else removeInfoValue(document, key)
}

function removeInfoValue(document: PDFDocument, key: string): void {
  const info = document.context.lookup(document.context.trailerInfo.Info)
  if (info instanceof PDFDict) info.delete(PDFName.of(key))
}

function removeAllDocumentMetadata(document: PDFDocument): void {
  const info = document.context.trailerInfo.Info
  document.context.trailerInfo.Info = undefined
  document.context.trailerInfo.ID = undefined
  if (info instanceof PDFRef) document.context.delete(info)
  removeXmpMetadata(document)
}

function removeXmpMetadata(document: PDFDocument): void {
  const key = PDFName.of('Metadata')
  const metadata = document.catalog.get(key)
  document.catalog.delete(key)
  if (metadata instanceof PDFRef) document.context.delete(metadata)
}

async function loadPdf(input: ArrayBuffer, updateMetadata = true): Promise<PDFDocument> {
  if (!(input instanceof ArrayBuffer) || input.byteLength < 1) throw new PdfCoreFailure('invalid-options')
  if (input.byteLength > MAX_PDF_INPUT_BYTES) throw new PdfCoreFailure('limits-exceeded')
  const document = await PDFDocument.load(new Uint8Array(input), { updateMetadata })
  if (document.getPageCount() > MAX_PDF_PAGE_COUNT) throw new PdfCoreFailure('limits-exceeded')
  return document
}

function requirePages(document: PDFDocument): number {
  const count = document.getPageCount()
  requirePageCount(count)
  return count
}

function ownedBuffer(bytes: Uint8Array): ArrayBuffer {
  if (bytes.byteLength > MAX_PDF_OUTPUT_BYTES) throw new PdfCoreFailure('limits-exceeded')
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

function requirePageCount(count: number): void {
  if (count < 1) throw new PdfCoreFailure('empty-pdf')
  if (count > MAX_PDF_PAGE_COUNT) throw new PdfCoreFailure('limits-exceeded')
}

function limitedMetadataValue(value: string | undefined): string {
  return (value ?? '').slice(0, MAX_METADATA_VALUE_LENGTH)
}

function isFontEncodingError(error: unknown): boolean {
  return error instanceof Error && /(?:encode|WinAnsi)/i.test(error.message)
}
