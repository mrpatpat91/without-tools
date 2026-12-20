/**
 * Off-main-thread WASM image encoders (single-thread, no SharedArrayBuffer).
 * - WebP: pinned Apache-2.0 @jsquash/webp 1.5.0 (Safari has no canvas WebP encoder).
 * - AVIF: already shipped Apache-2.0/BSD @jsquash/avif 2.1.1 single-thread encoder.
 */
import type { ImageEncodeWorkerRequest, ImageEncodeWorkerResponse } from '../utils/image-encode-protocol'
import { isImageEncodeRequest } from '../utils/image-encode-protocol'

interface EncodeWorkerScope {
  postMessage(message: ImageEncodeWorkerResponse, transfer?: Transferable[]): void
  addEventListener(type: 'message', listener: (event: MessageEvent<unknown>) => void): void
}

type WebpEncoder = Awaited<ReturnType<(typeof import('@jsquash/webp/codec/enc/webp_enc.js'))['default']>>
type AvifEncoder = Awaited<ReturnType<(typeof import('@jsquash/avif/codec/enc/avif_enc.js'))['default']>>

const workerScope = globalThis as unknown as EncodeWorkerScope
let webpEncoderPromise: Promise<WebpEncoder> | undefined
let avifEncoderPromise: Promise<AvifEncoder> | undefined

workerScope.addEventListener('message', ({ data }) => {
  void encodeRequest(data)
})

function getWebpEncoder(): Promise<WebpEncoder> {
  webpEncoderPromise ??= import('@jsquash/webp/codec/enc/webp_enc_simd.js')
    .then(({ default: create }) => create({ noInitialRun: true }))
    .catch(() => import('@jsquash/webp/codec/enc/webp_enc.js').then(({ default: create }) => create({ noInitialRun: true })))
  return webpEncoderPromise
}

function getAvifEncoder(): Promise<AvifEncoder> {
  avifEncoderPromise ??= import('@jsquash/avif/codec/enc/avif_enc.js')
    .then(({ default: create }) => create({ noInitialRun: true }))
  return avifEncoderPromise
}

async function encodeRequest(value: unknown): Promise<void> {
  if (!isImageEncodeRequest(value)) {
    workerScope.postMessage({ ok: false, message: 'invalid-input' })
    return
  }
  const request: ImageEncodeWorkerRequest = value
  try {
    const pixels = new Uint8Array(request.pixels)
    let encoded: Uint8Array | null | undefined
    if (request.type === 'image/webp') {
      const [{ defaultOptions }, encoder] = await Promise.all([import('@jsquash/webp/meta.js'), getWebpEncoder()])
      encoded = encoder.encode(pixels, request.width, request.height, {
        ...defaultOptions,
        quality: Math.round(request.quality * 100),
        lossless: request.lossless ? 1 : 0,
        exact: request.lossless ? 1 : 0,
      })
    } else {
      const [{ defaultOptions }, encoder] = await Promise.all([import('@jsquash/avif/meta.js'), getAvifEncoder()])
      encoded = encoder.encode(pixels, request.width, request.height, {
        ...defaultOptions,
        quality: Math.round(request.quality * 100),
        speed: 7,
        bitDepth: 8,
      })
    }
    if (!encoded?.byteLength) throw new Error('empty-output')
    const bytes = Uint8Array.from(encoded)
    workerScope.postMessage({ ok: true, bytes: bytes.buffer, type: request.type }, [bytes.buffer])
  } catch (error) {
    workerScope.postMessage({ ok: false, message: error instanceof Error ? error.message : 'encode-failed' })
  }
}
