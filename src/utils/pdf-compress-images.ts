import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef } from 'pdf-lib'

export interface PdfImageLevel {
  quality: number
  maxDimension: number
}

/** Mildest to strongest. Index 0 of the plan is the lossless qpdf pass. */
export const PDF_IMAGE_LEVELS: PdfImageLevel[] = [
  { quality: 0.85, maxDimension: 4000 },
  { quality: 0.75, maxDimension: 2400 },
  { quality: 0.65, maxDimension: 1800 },
  { quality: 0.5, maxDimension: 1400 },
  { quality: 0.4, maxDimension: 1000 },
]

export type PdfImageSource =
  | { kind: 'jpeg'; data: Uint8Array; width: number; height: number }
  | { kind: 'raw'; data: Uint8Array; width: number; height: number; channels: 1 | 3 }

export type PdfImageEncoder = (
  source: PdfImageSource,
  level: PdfImageLevel,
) => Promise<{ jpeg: Uint8Array; width: number; height: number } | null>

const MIN_IMAGE_BYTES = 4 * 1024
const MAX_RAW_BYTES = 256 * 1024 * 1024
const N = PDFName.of

/**
 * Re-encodes every eligible embedded image XObject (all indirect objects, so
 * images inside Form XObjects are included) as JPEG. Text, vectors and links
 * are untouched. Only strictly smaller results are written back.
 */
export async function reencodePdfImages(
  input: Uint8Array,
  level: PdfImageLevel,
  encode: PdfImageEncoder,
): Promise<{ bytes: Uint8Array; replaced: number }> {
  const doc = await PDFDocument.load(input, { updateMetadata: false })
  const maskRefs = new Set<string>()
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream) || !isImage(object.dict)) continue
    for (const key of ['SMask', 'Mask']) {
      const value = object.dict.get(N(key))
      if (value instanceof PDFRef) maskRefs.add(value.toString())
    }
  }
  let replaced = 0
  for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream) || !isImage(object.dict)) continue
    if (maskRefs.has(ref.toString())) continue // never re-encode SMask/Mask as DeviceRGB
    const info = describeImage(object.dict)
    const original = object.getContents()
    if (!info || info.channels !== 3 || original.byteLength < MIN_IMAGE_BYTES) continue
    let source: PdfImageSource | null = null
    try {
      if (info.filter === 'DCTDecode') {
        source = { kind: 'jpeg', data: original, width: info.width, height: info.height }
      } else {
        const raw = await inflate(original)
        const row = info.width * info.channels
        const data = info.predictor >= 10 ? unpredictPng(raw, row, info.channels, info.height) : raw
        if (!data || data.byteLength < row * info.height) continue
        source = { kind: 'raw', data: data.subarray(0, row * info.height), width: info.width, height: info.height, channels: info.channels }
      }
      const out = await encode(source, level)
      if (!out || out.jpeg.byteLength >= original.byteLength * 0.98) continue
      writeJpeg(doc, ref, object.dict, out)
      replaced += 1
    } catch {
      continue // one undecodable image must not abort the whole file
    }
  }
  if (replaced === 0) return { bytes: input, replaced }
  return { bytes: await doc.save({ useObjectStreams: false }), replaced }
}

function isImage(dict: PDFDict): boolean {
  return dict.get(N('Subtype')) === N('Image')
}

interface ImageInfo { width: number; height: number; channels: 1 | 3; filter: 'DCTDecode' | 'FlateDecode'; predictor: number }

function describeImage(dict: PDFDict): ImageInfo | null {
  const width = num(dict.get(N('Width')))
  const height = num(dict.get(N('Height')))
  if (!width || !height || width * height > 200_000_000) return null
  if (dict.has(N('Mask')) || dict.has(N('Decode'))) return null
  const imageMask = dict.get(N('ImageMask'))
  if (imageMask && String(imageMask) === 'true') return null
  const cs = dict.get(N('ColorSpace'))
  const channels = cs === N('DeviceRGB') ? 3 : cs === N('DeviceGray') ? 1 : 0
  if (!channels) return null
  const bpc = num(dict.get(N('BitsPerComponent')))
  let filterObject = dict.get(N('Filter'))
  if (filterObject instanceof PDFArray) filterObject = filterObject.size() === 1 ? filterObject.get(0) : undefined
  const filter = filterObject === N('DCTDecode') ? 'DCTDecode' : filterObject === N('FlateDecode') ? 'FlateDecode' : null
  if (!filter) return null
  let predictor = 1
  if (filter === 'FlateDecode') {
    if (bpc !== 8) return null
    let parms = dict.get(N('DecodeParms'))
    if (parms instanceof PDFArray) parms = parms.size() === 1 ? parms.get(0) : undefined
    if (parms instanceof PDFDict) {
      predictor = num(parms.get(N('Predictor'))) ?? 1
      const columns = num(parms.get(N('Columns'))) ?? 1
      const colors = num(parms.get(N('Colors'))) ?? 1
      if (predictor !== 1 && (predictor < 10 || columns !== width || colors !== channels)) return null
    } else if (parms !== undefined) return null
  }
  return { width, height, channels, filter, predictor }
}

function num(value: unknown): number | undefined {
  return value instanceof PDFNumber ? value.asNumber() : undefined
}

function writeJpeg(doc: PDFDocument, ref: PDFRef, old: PDFDict, out: { jpeg: Uint8Array; width: number; height: number }): void {
  const dict = doc.context.obj({
    Type: 'XObject',
    Subtype: 'Image',
    Width: out.width,
    Height: out.height,
    ColorSpace: 'DeviceRGB',
    BitsPerComponent: 8,
    Filter: 'DCTDecode',
    Length: out.jpeg.byteLength,
  })
  for (const key of ['SMask', 'Intent', 'Metadata', 'OC']) {
    const value = old.get(N(key))
    if (value) dict.set(N(key), value)
  }
  doc.context.assign(ref, PDFRawStream.of(dict, out.jpeg))
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'))
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > MAX_RAW_BYTES) { await reader.cancel(); throw new Error('image too large') }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength }
  return out
}

/** Reverses PNG row filters (PDF Predictor 10-15). Returns null on malformed data. */
export function unpredictPng(data: Uint8Array, rowBytes: number, bpp: number, rows: number): Uint8Array | null {
  const stride = rowBytes + 1
  if (data.byteLength < stride * rows) return null
  const out = new Uint8Array(rowBytes * rows)
  for (let y = 0; y < rows; y += 1) {
    const type = data[y * stride]
    const src = y * stride + 1
    const dst = y * rowBytes
    for (let x = 0; x < rowBytes; x += 1) {
      const a = x >= bpp ? out[dst + x - bpp] : 0
      const b = y > 0 ? out[dst - rowBytes + x] : 0
      const c = y > 0 && x >= bpp ? out[dst - rowBytes + x - bpp] : 0
      let add: number
      switch (type) {
        case 0: add = 0; break
        case 1: add = a; break
        case 2: add = b; break
        case 3: add = (a + b) >> 1; break
        case 4: {
          const p = a + b - c
          const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
          add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
          break
        }
        default: return null
      }
      out[dst + x] = (data[src + x] + add) & 255
    }
  }
  return out
}
