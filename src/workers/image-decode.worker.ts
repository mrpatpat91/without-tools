import decodeAvif from '@jsquash/avif/decode'
import { probeImageHeaderDimensions } from '../utils/image-header'
import {
  MAX_IMAGE_INPUT_BYTES,
  boundedImageDecodePlan,
  canAttemptBrowserHeicDecode,
  hasSafeImageDimensions,
  hasSafeImageSourceDimensions,
  type ImageDecodePlan,
  type ImageDecodeWorkerRequest,
  type ImageDecodeWorkerResponse,
} from '../utils/image-protocol'

interface ImageDecodeWorkerScope {
  postMessage(message: ImageDecodeWorkerResponse, transfer?: Transferable[]): void
  addEventListener(type: 'message', listener: (event: MessageEvent<unknown>) => void): void
  addEventListener(type: 'messageerror', listener: () => void): void
}

const workerScope = globalThis as unknown as ImageDecodeWorkerScope

workerScope.addEventListener('message', ({ data }) => {
  void decodeRequest(data)
})

workerScope.addEventListener('messageerror', () => {
  workerScope.postMessage({ ok: false, code: 'invalid-input' })
})

async function decodeRequest(value: unknown): Promise<void> {
  if (!isImageDecodeRequest(value)) {
    workerScope.postMessage({ ok: false, code: 'invalid-input' })
    return
  }

  let bitmap: ImageBitmap | null = null
  try {
    const dimensions = probeImageHeaderDimensions(new Uint8Array(value.bytes), value.mimeType, value.format)
    if (!dimensions && value.oversizePolicy === 'downscale') {
      // Large-photo tools require a trusted pre-decode geometry probe. Never
      // decode an unbounded/unknown source merely because its compressed bytes are small.
      workerScope.postMessage({ ok: false, code: 'decode-failed' })
      return
    }
    if (dimensions && !hasSafeImageSourceDimensions(dimensions.width, dimensions.height)) {
      workerScope.postMessage({ ok: false, code: 'source-dimensions' })
      return
    }
    const plan = dimensions
      ? boundedImageDecodePlan(dimensions.width, dimensions.height, value.oversizePolicy)
      : null
    if (dimensions && !plan) {
      workerScope.postMessage({ ok: false, code: 'working-dimensions' })
      return
    }
    bitmap = await decodeBitmap(value, plan)
    if (!hasSafeImageDimensions(bitmap.width, bitmap.height)) {
      bitmap.close()
      bitmap = null
      workerScope.postMessage({ ok: false, code: 'working-dimensions' })
      return
    }
    workerScope.postMessage(
      {
        ok: true,
        bitmap,
        width: bitmap.width,
        height: bitmap.height,
        originalWidth: dimensions?.width ?? bitmap.width,
        originalHeight: dimensions?.height ?? bitmap.height,
      },
      [bitmap],
    )
    bitmap = null
  } catch (error) {
    bitmap?.close()
    console.error('[image-decode] Local image decoding failed.', error)
    workerScope.postMessage({
      ok: false,
      code: error instanceof UnsafeAvifDimensionsError
        ? 'working-dimensions'
        : value.format === 'heic'
          ? 'unsupported-codec'
          : 'decode-failed',
    })
  }
}

async function decodeBitmap(request: ImageDecodeWorkerRequest, plan: ImageDecodePlan | null): Promise<ImageBitmap> {
  if (request.format === 'heic' && !canAttemptBrowserHeicDecode()) return decodeHeicWasmBitmap(request, plan)
  const blob = new Blob([request.bytes], { type: request.mimeType })
  if (plan?.wasDownscaled) return decodeResizedBitmap(blob, plan)
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' })
  } catch {
    try {
      return await createImageBitmap(blob)
    } catch (nativeError) {
      if (request.format !== 'avif') throw nativeError
    }
  }

  const pixels = await decodeAvif(request.bytes, { bitDepth: 8 })
  if (!pixels || !hasSafeImageDimensions(pixels.width, pixels.height)) {
    throw new UnsafeAvifDimensionsError()
  }
  return createImageBitmap(pixels)
}

async function decodeResizedBitmap(blob: Blob, plan: ImageDecodePlan): Promise<ImageBitmap> {
  const resize: ImageBitmapOptions = {
    imageOrientation: 'from-image',
    resizeWidth: plan.width,
    resizeHeight: plan.height,
    resizeQuality: 'high',
  }
  // Use one bounded-result request. A failed large native decode is never
  // retried because a second attempt could repeat the browser codec's peak memory use.
  return createImageBitmap(blob, resize)
}

async function decodeHeicWasmBitmap(request: ImageDecodeWorkerRequest, plan: ImageDecodePlan | null): Promise<ImageBitmap> {
  // Chromium/Firefox have no HEIC codec. The vendored single-thread libheif
  // WASM decoder is loaded lazily only for this path; geometry was already
  // bounded by the trusted ispe header probe before decoding.
  if (!plan) throw new UnsafeAvifDimensionsError()
  const { decodeHeicToImageData } = await import('../utils/heic-wasm')
  const pixels = await decodeHeicToImageData(request.bytes)
  // libheif applies irot/imir/clap during decode, so recompute the bounded
  // resize plan from the actual decoded orientation/aspect ratio.
  const decodedPlan = boundedImageDecodePlan(pixels.width, pixels.height, request.oversizePolicy)
  if (!decodedPlan) throw new UnsafeAvifDimensionsError()
  if (!decodedPlan.wasDownscaled) {
    if (!hasSafeImageDimensions(pixels.width, pixels.height)) throw new UnsafeAvifDimensionsError()
    return createImageBitmap(pixels)
  }
  return createImageBitmap(pixels, {
    resizeWidth: decodedPlan.width,
    resizeHeight: decodedPlan.height,
    resizeQuality: 'high',
  })
}

function isImageDecodeRequest(value: unknown): value is ImageDecodeWorkerRequest {
  if (typeof value !== 'object' || value === null) return false
  if (!('bytes' in value) || !(value.bytes instanceof ArrayBuffer)) return false
  if (value.bytes.byteLength < 1 || value.bytes.byteLength > MAX_IMAGE_INPUT_BYTES) return false
  if (!('mimeType' in value) || typeof value.mimeType !== 'string' || !isSafeMimeType(value.mimeType)) return false
  if (!('format' in value)) return false
  if (value.format !== 'raster' && value.format !== 'avif' && value.format !== 'heic') return false
  return 'oversizePolicy' in value && (value.oversizePolicy === 'reject' || value.oversizePolicy === 'downscale')
}

function isSafeMimeType(value: string): boolean {
  return /^(?:application\/octet-stream|image\/(?:avif|bmp|gif|heic|heif|jpeg|png|webp))$/.test(value)
}

class UnsafeAvifDimensionsError extends Error {
  constructor() {
    super('AVIF dimensions exceed the local safety limit.')
    this.name = 'UnsafeAvifDimensionsError'
  }
}
