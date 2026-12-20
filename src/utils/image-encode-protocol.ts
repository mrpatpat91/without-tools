export type WasmImageEncodeType = 'image/webp' | 'image/avif'

export const MAX_WASM_ENCODE_PIXELS = 16_000_000

export interface ImageEncodeWorkerRequest {
  pixels: ArrayBuffer
  width: number
  height: number
  type: WasmImageEncodeType
  /** 0..1 */
  quality: number
  lossless?: boolean
}

export type ImageEncodeWorkerResponse =
  | { ok: true; bytes: ArrayBuffer; type: WasmImageEncodeType }
  | { ok: false; message: string }

export function isImageEncodeRequest(value: unknown): value is ImageEncodeWorkerRequest {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  if (!(record.pixels instanceof ArrayBuffer)) return false
  if (record.type !== 'image/webp' && record.type !== 'image/avif') return false
  const { width, height, quality } = record
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)) return false
  if ((width as number) < 1 || (height as number) < 1) return false
  if ((width as number) * (height as number) > MAX_WASM_ENCODE_PIXELS) return false
  if (record.pixels.byteLength !== (width as number) * (height as number) * 4) return false
  if (typeof quality !== 'number' || !Number.isFinite(quality) || quality < 0 || quality > 1) return false
  return record.lossless === undefined || typeof record.lossless === 'boolean'
}
