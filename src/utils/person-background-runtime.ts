import { PERSON_BACKGROUND_MODEL_EDGE, createPersonBackgroundPlan, hasLocalWebGlSupport } from './person-background'

const GENERAL_MODEL_URL = '/vendor/person-background/general-a5d7ce9e/model.json'
const GENERAL_MODEL_SHARD_URL = '/vendor/person-background/general-a5d7ce9e/group1-shard1of1.bin'
const GENERAL_MODEL_INPUT_SHAPE = [-1, 256, 256, 3]
const MODEL_LOAD_TIMEOUT_MS = 30_000
const MASK_READBACK_TIMEOUT_MS = 30_000
const FIXED_MODEL_ASSETS = new Map([
  [GENERAL_MODEL_URL, { bytes: 119_532, sha256: '5e565b8b98f68cbab0a2647dee1141a9f6d6c2216800888bda1ff84e8e29bcc6' }],
  [GENERAL_MODEL_SHARD_URL, { bytes: 212_900, sha256: 'a20335f8a7fc4aa51d4911252611344c4c240dfd10a3ea2a99e1285e27b338cb' }],
])

export interface LocalPersonSegmenter {
  segment(source: HTMLCanvasElement, signal?: AbortSignal): Promise<LocalPersonMask>
  dispose(): void
}

export interface LocalPersonMask {
  width: number
  height: number
  probabilities: Float32Array
}

/**
 * A deliberately small, attributed adaptation of the Apache-2.0 TFJS Selfie
 * Segmentation path. It has no MediaPipe JS/WASM runtime: the only runtime is
 * TFJS's WebGL backend, and model fetches use fixed same-origin URLs.
 */
export async function loadLocalPersonSegmenter(
  signal?: AbortSignal,
  onContextLost?: () => void,
): Promise<LocalPersonSegmenter> {
  assertNotAborted(signal)
  if (!hasLocalWebGlSupport()) throw new WebGlUnavailableError()

  const [tf, converter] = await Promise.all([
    import('@tensorflow/tfjs-core'),
    import('@tensorflow/tfjs-converter'),
    import('@tensorflow/tfjs-backend-webgl'),
  ]).then(([core, graph]) => [core, graph] as const)
  assertNotAborted(signal)
  // TFJS 4.22.0 WebGL honours this flag: disposed textures are deleted instead
  // of retained in the backend's recycle pool. It is set before backend use
  // and avoids a broad engine reset that could affect another local tool.
  tf.env().set('WEBGL_DELETE_TEXTURE_THRESHOLD', 0)
  if (tf.env().getNumber('WEBGL_DELETE_TEXTURE_THRESHOLD') !== 0) throw new WebGlUnavailableError()
  if (!(await tf.setBackend('webgl'))) throw new WebGlUnavailableError()
  await tf.ready()
  if (tf.getBackend() !== 'webgl') throw new WebGlUnavailableError()
  assertNotAborted(signal)
  const loading = new AbortController()
  const stopLoading = relayAbort(signal, loading)
  const modelPromise = converter.loadGraphModel(GENERAL_MODEL_URL, {
    strict: true,
    fetchFunc: (input, init) => fetchFixedLocalModelAsset(input, init, loading.signal),
  })
  // A loader that completes after a watchdog/cancel must not leave GPU model
  // resources behind. The promise is still observed, avoiding an unhandled
  // rejection when fetch was aborted.
  void modelPromise.then((lateModel) => { if (loading.signal.aborted) lateModel.dispose() }, () => undefined)
  let model: Awaited<typeof modelPromise>
  try {
    model = await watchdog(modelPromise, loading, MODEL_LOAD_TIMEOUT_MS, 'Local person model loading timed out.')
  } finally {
    stopLoading()
  }
  if (signal?.aborted) {
    model.dispose()
    assertNotAborted(signal)
  }
  if (!hasExpectedInputSignature(model)) {
    model.dispose()
    throw new Error('The fixed local person model does not have the reviewed signature.')
  }
  const contextCanvas = webGlCanvasFor(tf)
  if (!contextCanvas) {
    model.dispose()
    throw new WebGlUnavailableError()
  }
  const contextLost = (event: Event) => {
    event.preventDefault()
    onContextLost?.()
  }
  contextCanvas.addEventListener('webglcontextlost', contextLost)
  let disposed = false

  return {
    async segment(source, operationSignal) {
      assertNotAborted(operationSignal)
      createPersonBackgroundPlan(source.width, source.height)
      let mask: import('@tensorflow/tfjs-core').Tensor | undefined
      const modelCanvas = createReviewedModelCanvas(source)
      try {
        mask = tf.tidy(() => {
          const modelInput = toReviewedGeneralModelInput(tf, modelCanvas)
          const prediction = model.predict(modelInput)
          const tensor = Array.isArray(prediction) ? prediction[0] : prediction
          if (!tensor || !('shape' in tensor)) throw new Error('The person model did not return its reviewed tensor output.')
          if (!sameShape((tensor as import('@tensorflow/tfjs-core').Tensor).shape, [1, PERSON_BACKGROUND_MODEL_EDGE, PERSON_BACKGROUND_MODEL_EDGE, 2])) {
            throw new Error('The fixed local person model did not return the reviewed 256² two-channel mask.')
          }
          // Keep the reviewed 256² channel-1 probability plane. The UI scales
          // its tiny alpha canvas on-GPU/inside Canvas2D; it never creates a
          // full-resolution Float32Array mask in JavaScript.
          const foreground = tf.slice(tensor as import('@tensorflow/tfjs-core').Tensor4D, [0, 0, 0, 1], [-1, -1, -1, 1]) as import('@tensorflow/tfjs-core').Tensor4D
          return tf.squeeze(foreground, [0, 3])
        })
        // WebGL readback cannot be interrupted by AbortSignal. The signal is
        // checked immediately after it completes, before values can become a
        // result, and this finally block always releases the readback tensor.
        const values = await readBoundedMaskData(mask.data(), operationSignal, MASK_READBACK_TIMEOUT_MS)
        assertNotAborted(operationSignal)
        return {
          width: PERSON_BACKGROUND_MODEL_EDGE,
          height: PERSON_BACKGROUND_MODEL_EDGE,
          probabilities: values,
        }
      } finally {
        modelCanvas.width = 0
        modelCanvas.height = 0
        mask?.dispose()
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      contextCanvas.removeEventListener('webglcontextlost', contextLost)
      model.dispose()
    },
  }
}

/** True only for the two immutable, same-origin bytes named in PROVENANCE.txt. */
export function isFixedLocalModelUrl(value: string | URL, base = window.location.origin): boolean {
  try {
    const url = new URL(value, base)
    const origin = new URL(base).origin
    return url.origin === origin && (url.pathname === GENERAL_MODEL_URL || url.pathname === GENERAL_MODEL_SHARD_URL) && !url.search && !url.hash
  } catch {
    return false
  }
}

async function fetchFixedLocalModelAsset(input: RequestInfo | URL, init: RequestInit | undefined, signal: AbortSignal): Promise<Response> {
  const value = typeof input === 'string' || input instanceof URL ? input : input.url
  if (!isFixedLocalModelUrl(value)) throw new Error('Only the fixed same-origin person model assets may be fetched.')
  const response = await fetch(input, { ...init, signal, credentials: 'same-origin', redirect: 'error' })
  if (!isTrustedFixedModelResponse(response)) {
    throw new Error('The fixed person model response was redirected, cross-origin, or unsuccessful.')
  }
  // These two assets are small enough to verify before GraphModel consumes its
  // original body. Reading a clone leaves that original response intact.
  const expected = fixedModelAsset(response.url)
  const declaredLength = response.headers.get('content-length')
  if (declaredLength !== null && Number(declaredLength) !== expected.bytes) throw new Error('The fixed local person model asset has an unexpected declared byte length.')
  await verifyFixedLocalModelBytes(response.url, await readBoundedModelBytes(response.clone(), expected.bytes, signal), signal)
  return response
}

/**
 * Reject an altered cache/server response before TFJS sees it. This is runtime
 * integrity checking (not merely a build-time sync assertion) for the two
 * reviewed local model bytes.
 */
export async function verifyFixedLocalModelBytes(value: string | URL, bytes: ArrayBuffer, signal?: AbortSignal, base = window.location.origin): Promise<void> {
  assertNotAborted(signal)
  const url = new URL(value, base)
  const expected = fixedModelAsset(url, base)
  if (bytes.byteLength !== expected.bytes) throw new Error('The fixed local person model asset has an unexpected byte length.')
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  assertNotAborted(signal)
  const actual = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  if (actual !== expected.sha256) throw new Error('The fixed local person model asset hash does not match PROVENANCE.txt.')
}

function fixedModelAsset(value: string | URL, base = window.location.origin): { bytes: number, sha256: string } {
  const url = new URL(value, base)
  const expected = url.origin === new URL(base).origin ? FIXED_MODEL_ASSETS.get(url.pathname) : undefined
  if (!expected || url.search || url.hash) throw new Error('Only fixed local model bytes may be verified.')
  return expected
}

async function readBoundedModelBytes(response: Response, maximum: number, signal: AbortSignal): Promise<ArrayBuffer> {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('The fixed person model response has no readable body.')
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    while (true) {
      assertNotAborted(signal)
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > maximum) throw new Error('The fixed local person model asset exceeds its exact byte envelope.')
      chunks.push(value)
    }
    if (length !== maximum) throw new Error('The fixed local person model asset has an unexpected byte length.')
    const output = new Uint8Array(length)
    let offset = 0
    for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.byteLength }
    return output.buffer
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

function relayAbort(source: AbortSignal | undefined, destination: AbortController): () => void {
  if (!source) return () => undefined
  const abort = () => destination.abort()
  if (source.aborted) abort()
  else source.addEventListener('abort', abort, { once: true })
  return () => source.removeEventListener('abort', abort)
}

function watchdog<T>(promise: Promise<T>, controller: AbortController | undefined, timeoutMs: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      controller?.abort()
      reject(new LocalPersonTimeoutError(message))
    }, timeoutMs)
    void promise.then(
      (value) => { window.clearTimeout(timer); resolve(value) },
      (error: unknown) => { window.clearTimeout(timer); reject(error) },
    )
  })
}

/**
 * A readback cannot be interrupted by WebGL. If it wins the race after cancel
 * or timeout, observe and zero its TypedArray so no user-derived mask remains
 * retained by this operation. Successful values are copied before the WebGL
 * buffer is cleared.
 */
export function readBoundedMaskData(
  readback: Promise<import('@tensorflow/tfjs-core').TypedArray>,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    let settled = false
    const scheduler = typeof window === 'undefined' ? globalThis : window
    let timer: ReturnType<typeof scheduler.setTimeout> | undefined
    const finish = (callback: () => void): void => {
      if (settled) return
      settled = true
      if (timer !== undefined) scheduler.clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      callback()
    }
    const abort = () => finish(() => reject(new DOMException('Local person segmentation was cancelled.', 'AbortError')))
    timer = scheduler.setTimeout(() => finish(() => reject(new LocalPersonTimeoutError('Local person mask readback timed out.'))), timeoutMs)
    if (signal?.aborted) {
      abort()
    } else {
      signal?.addEventListener('abort', abort, { once: true })
    }
    void readback.then(
      (values) => {
        if (settled) {
          values.fill(0)
          return
        }
        const copy = Float32Array.from(values)
        values.fill(0)
        finish(() => resolve(copy))
      },
      (error: unknown) => finish(() => reject(error)),
    )
  })
}

export function isTrustedFixedModelResponse(response: Pick<Response, 'ok' | 'type' | 'url'>, base = window.location.origin): boolean {
  return response.ok && response.type === 'basic' && isFixedLocalModelUrl(response.url, base)
}

function hasExpectedInputSignature(model: { inputs: Array<{ shape?: number[] }> }): boolean {
  // GraphModel exposes the graph output as an Identity node with an undefined
  // static shape. The immutable model.json is hash-verified and signature-checked
  // in the source audit; segment() checks the actual [1,256,256,2] tensor.
  return sameShape(model.inputs[0]?.shape, GENERAL_MODEL_INPUT_SHAPE)
}

function sameShape(actual: number[] | undefined, expected: number[]): boolean {
  return actual?.length === expected.length && actual.every((value, index) => value === expected[index])
}

/**
 * Bounded general-model adaptation from pinned tfjs-models dd5f6ac: full-image,
 * no-aspect-ratio distortion to 256 square, then [0,255] -> [0,1]. Canvas2D
 * performs the downscale before TFJS allocation, keeping every tensor 256².
 * Its pixel-center interpolation can differ slightly from upstream's
 * tf.image.transform, an intentional memory/edge-quality tradeoff.
 */
function toReviewedGeneralModelInput(tf: typeof import('@tensorflow/tfjs-core'), modelCanvas: HTMLCanvasElement) {
  return tf.div(tf.expandDims(tf.cast(tf.browser.fromPixels(modelCanvas, 3), 'float32')), 255)
}

function createReviewedModelCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = PERSON_BACKGROUND_MODEL_EDGE
  canvas.height = PERSON_BACKGROUND_MODEL_EDGE
  const context = canvas.getContext('2d')
  if (!context) throw new Error('The bounded model canvas is unavailable.')
  context.imageSmoothingEnabled = true
  context.drawImage(source, 0, 0, PERSON_BACKGROUND_MODEL_EDGE, PERSON_BACKGROUND_MODEL_EDGE)
  return canvas
}

function webGlCanvasFor(tf: typeof import('@tensorflow/tfjs-core')): HTMLCanvasElement | OffscreenCanvas | null {
  const backend = tf.backend() as unknown as { gpgpu?: { gl?: { canvas?: unknown } } }
  const canvas = backend.gpgpu?.gl?.canvas
  if (canvas instanceof HTMLCanvasElement) return canvas
  // TFJS intentionally creates an OffscreenCanvas for WebGL2 in non-Safari
  // browsers. It is still an EventTarget and exposes the same context-loss
  // event used to abort this bounded operation.
  if (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas) return canvas
  return null
}

export class WebGlUnavailableError extends Error {
  constructor() {
    super('The bounded local WebGL path is unavailable.')
    this.name = 'WebGlUnavailableError'
  }
}

export class LocalPersonTimeoutError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LocalPersonTimeoutError'
  }
}

function assertNotAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new DOMException('Local person segmentation was cancelled.', 'AbortError')
}
