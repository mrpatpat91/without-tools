import {
  JpegEmbedder,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFStream,
} from 'pdf-lib'

export interface DirectPdfImageResource {
  ref: PDFRef
  refKey: string
  width: number
  height: number
  encodedBytes: number
}

export interface PdfRasterCandidate<T = unknown> {
  value: T
  width: number
  height: number
}

export interface PdfImageMatch<T = unknown> {
  resource: DirectPdfImageResource
  candidate: PdfRasterCandidate<T>
}

const SUBTYPE = PDFName.of('Subtype')
const IMAGE = PDFName.of('Image')
const WIDTH = PDFName.of('Width')
const HEIGHT = PDFName.of('Height')
const MASK = PDFName.of('Mask')
const SOFT_MASK = PDFName.of('SMask')
const IMAGE_MASK = PDFName.of('ImageMask')

/**
 * Lists directly referenced, opaque page images that can safely be replaced
 * without changing the page content stream. Images inside Form XObjects and
 * masked images deliberately remain untouched.
 */
export function listDirectPdfImages(document: PDFDocument, pageIndex: number): DirectPdfImageResource[] {
  const page = document.getPages()[pageIndex]
  if (!page) return []
  const resources = page.node.Resources()
  const xObjects = resources?.lookupMaybe(PDFName.XObject, PDFDict)
  if (!xObjects) return []

  const result: DirectPdfImageResource[] = []
  const seen = new Set<string>()
  for (const [, object] of xObjects.entries()) {
    if (!(object instanceof PDFRef) || seen.has(object.tag)) continue
    const stream = document.context.lookupMaybe(object, PDFStream)
    if (!stream || stream.dict.lookupMaybe(SUBTYPE, PDFName) !== IMAGE) continue
    const imageMask = stream.dict.lookupMaybe(IMAGE_MASK, PDFBool)?.asBoolean() ?? false
    if (stream.dict.has(MASK) || stream.dict.has(SOFT_MASK) || imageMask) continue
    const width = stream.dict.lookupMaybe(WIDTH, PDFNumber)?.asNumber()
    const height = stream.dict.lookupMaybe(HEIGHT, PDFNumber)?.asNumber()
    if (!isPositiveInteger(width) || !isPositiveInteger(height)) continue
    seen.add(object.tag)
    result.push({
      ref: object,
      refKey: object.tag,
      width,
      height,
      encodedBytes: stream.getContentsSize(),
    })
  }
  return result
}

/**
 * PDF.js uses private image-object names, while pdf-lib exposes PDF resource
 * references. A unique width/height pair is the only stable bridge between
 * both public APIs. Ambiguous pairs are skipped instead of risking that two
 * equally sized images are swapped.
 */
export function matchPdfImages<T>(
  resources: DirectPdfImageResource[],
  candidates: PdfRasterCandidate<T>[],
): PdfImageMatch<T>[] {
  const resourcesBySize = groupBySize(resources)
  const candidatesBySize = groupBySize(candidates)
  const matches: PdfImageMatch<T>[] = []
  for (const [size, groupedResources] of resourcesBySize) {
    const groupedCandidates = candidatesBySize.get(size)
    if (groupedResources.length !== 1 || groupedCandidates?.length !== 1) continue
    matches.push({ resource: groupedResources[0], candidate: groupedCandidates[0] })
  }
  return matches
}

/** Reuses the original indirect reference, so every occurrence is replaced. */
export async function replacePdfImageWithJpeg(
  document: PDFDocument,
  resource: DirectPdfImageResource,
  jpeg: Uint8Array,
): Promise<void> {
  if (jpeg.byteLength < 4) throw new Error('JPEG-Daten sind leer.')
  const embedder = await JpegEmbedder.for(jpeg)
  if (embedder.width < 1 || embedder.height < 1) throw new Error('JPEG-Abmessungen sind ungültig.')
  await embedder.embedIntoContext(document.context, resource.ref)
}

export function rasterCandidate<T extends { width?: unknown; height?: unknown }>(value: T): PdfRasterCandidate<T> | null {
  const width = Number(value.width)
  const height = Number(value.height)
  if (!isPositiveInteger(width) || !isPositiveInteger(height)) return null
  return { value, width, height }
}

function groupBySize<T extends { width: number; height: number }>(items: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const key = `${item.width}x${item.height}`
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return groups
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}
