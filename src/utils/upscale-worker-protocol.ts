export const UPSCALE_MODEL_URL = '/vendor/upscale/sesr_nchw_fp32.onnx'
export const UPSCALE_ORT_RUNTIME_BASE = '/vendor/onnxruntime/v1.21.0-jsep-single-thread/'
export const MAX_UPSCALE_INPUT_BYTES = 50 * 1024 * 1024
export const MAX_UPSCALE_MODEL_BYTES = 512 * 1024
export const MAX_UPSCALE_OUTPUT_EDGE = 8192
export const MAX_UPSCALE_OUTPUT_PIXELS = 64_000_000

export type UpscaleExecutionProvider = 'webgpu' | 'wasm'
export type UpscaleScale = 2 | 4
export type UpscaleDetailBoost = 'none' | 'crisp' | 'strong'

export type UpscaleWorkerRequest =
  | { kind: 'init'; preferWebGpu: boolean }
  | { kind: 'tile'; id: number; input: ArrayBuffer; inputWidth: number; inputHeight: number }

export type UpscaleWorkerResponse =
  | { ok: true; kind: 'init'; provider: UpscaleExecutionProvider }
  | { ok: true; kind: 'tile'; id: number; output: ArrayBuffer; width: number; height: number }
  | { ok: false; kind: 'init' | 'tile'; id?: number; message: string }

export async function readBoundedResponse(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error('Local model exceeds the safe size limit.')
  }
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength === 0 || bytes.byteLength > maxBytes) {
      throw new Error('Local model exceeds the safe size limit.')
    }
    return bytes
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value || value.byteLength === 0) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel()
        throw new Error('Local model exceeds the safe size limit.')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  if (total === 0) throw new Error('Local model is empty.')
  const combined = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    combined.set(chunk, offset)
    offset += chunk.byteLength
  }
  return combined
}

export function isUpscaleOutputSafe(width: number, height: number, scale: UpscaleScale = 2): boolean {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) return false
  if (scale !== 2 && scale !== 4) return false
  const outWidth = width * scale
  const outHeight = height * scale
  return outWidth <= MAX_UPSCALE_OUTPUT_EDGE
    && outHeight <= MAX_UPSCALE_OUTPUT_EDGE
    && outWidth * outHeight <= MAX_UPSCALE_OUTPUT_PIXELS
}
