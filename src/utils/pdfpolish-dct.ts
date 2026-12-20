import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, PDFRef } from 'pdf-lib'
import type { PDFDocument, PDFObject } from 'pdf-lib'

export interface DctImage {
  /** 1-based page number, or 0 when the image was not found in a page resource. */
  page: number
  width: number
  height: number
  bytes: Uint8Array
  /** Normalized PDF indirect object reference (e.g. "12R" or "12R1"), matching PDF.js refs. */
  ref?: string
}

function normalizePdfRef(ref: PDFRef): string {
  return ref.generationNumber > 0 ? `${ref.objectNumber}R${ref.generationNumber}` : `${ref.objectNumber}R`
}

function isDct(filter: PDFObject | undefined): boolean {
  if (filter instanceof PDFName) return filter.decodeText() === 'DCTDecode' || filter.decodeText() === 'DCT'
  if (filter instanceof PDFArray && filter.size() === 1) return isDct(filter.lookup(0))
  return false
}

function rawJpegOf(object: PDFObject | undefined): { width: number; height: number; bytes: Uint8Array } | null {
  if (!(object instanceof PDFRawStream)) return null
  const dict = object.dict
  const subtype = dict.get(PDFName.of('Subtype'))
  if (!(subtype instanceof PDFName) || subtype.decodeText() !== 'Image') return null
  if (!isDct(dict.get(PDFName.of('Filter')))) return null
  const width = dict.get(PDFName.of('Width'))
  const height = dict.get(PDFName.of('Height'))
  if (!(width instanceof PDFNumber) || !(height instanceof PDFNumber)) return null
  const bytes = object.getContents()
  // A JPEG always starts with the SOI marker FF D8.
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  return { width: width.asNumber(), height: height.asNumber(), bytes }
}

/**
 * Finds JPEG (/DCTDecode) image streams and returns their raw bytes unchanged,
 * so they can be saved as .jpg without re-encoding. Images are assigned to
 * the first page whose XObject resources reference them.
 */
export function extractDctImages(document: PDFDocument): DctImage[] {
  const context = document.context
  const found: DctImage[] = []
  const seen = new Set<string>()
  const pages = document.getPages()
  for (let index = 0; index < pages.length; index += 1) {
    const resources = pages[index].node.Resources()
    const xObjects = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict)
    if (!xObjects) continue
    for (const [, value] of xObjects.entries()) {
      if (!(value instanceof PDFRef)) continue
      const key = value.toString()
      if (seen.has(key)) continue
      const image = rawJpegOf(context.lookup(value))
      if (!image) continue
      seen.add(key)
      found.push({ page: index + 1, ...image, ref: normalizePdfRef(value) })
    }
  }
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    const key = ref.toString()
    if (seen.has(key)) continue
    const image = rawJpegOf(object)
    if (!image) continue
    seen.add(key)
    found.push({ page: 0, ...image, ref: normalizePdfRef(ref) })
  }
  return found
}

export function dctImageFilename(page: number, imageNumber: number): string {
  const number = String(Math.max(1, imageNumber)).padStart(3, '0')
  return page > 0 ? `seite-${String(page).padStart(4, '0')}-bild-${number}.jpg` : `bild-${number}.jpg`
}
