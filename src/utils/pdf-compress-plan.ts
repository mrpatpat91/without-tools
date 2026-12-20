import { PDF_IMAGE_LEVELS, type PdfImageLevel } from './pdf-compress-images'

export interface StructureDeps {
  /** Lossless qpdf rewrite. May throw (e.g. encrypted input). */
  qpdf(bytes: Uint8Array): Promise<Uint8Array>
  /** Lossy image re-encode of the ORIGINAL bytes. May throw. */
  images(bytes: Uint8Array, level: PdfImageLevel): Promise<{ bytes: Uint8Array; replaced: number }>
}

export interface StructureResult {
  bytes: Uint8Array
  /** -1 = lossless only / original, otherwise index into PDF_IMAGE_LEVELS. */
  level: number
  replaced: number
  reached: boolean
  savedBytes: number
}

/**
 * Picks the mildest option that meets the target; otherwise returns the
 * smallest result found. Never throws: worst case is the original file.
 */
export async function planStructureCompression(
  source: Uint8Array,
  targetBytes: number,
  deps: StructureDeps,
  onStep?: (step: number, total: number) => void,
  isCancelled?: () => boolean,
): Promise<StructureResult> {
  const total = PDF_IMAGE_LEVELS.length + 1
  let best = { bytes: source, level: -1, replaced: 0 }
  const consider = (bytes: Uint8Array, level: number, replaced: number): void => {
    if (bytes.byteLength < best.bytes.byteLength) best = { bytes, level, replaced }
  }
  const finish = (): StructureResult => ({
    ...best,
    reached: best.bytes.byteLength <= targetBytes,
    savedBytes: source.byteLength - best.bytes.byteLength,
  })

  onStep?.(1, total)
  try { consider(await deps.qpdf(source), -1, 0) } catch { /* keep original */ }
  if (best.bytes.byteLength <= targetBytes) return finish()

  for (let i = 0; i < PDF_IMAGE_LEVELS.length; i += 1) {
    if (isCancelled?.()) break
    onStep?.(i + 2, total)
    let img: { bytes: Uint8Array; replaced: number }
    try { img = await deps.images(source, PDF_IMAGE_LEVELS[i]) } catch { continue }
    if (img.replaced === 0) break // nothing re-encodable; stronger levels will not help
    let out = img.bytes
    try { out = await deps.qpdf(img.bytes) } catch { /* use pdf-lib output */ }
    if (out.byteLength > img.bytes.byteLength) out = img.bytes
    consider(out, i, img.replaced)
    if (best.bytes.byteLength <= targetBytes) break
  }
  return finish()
}
