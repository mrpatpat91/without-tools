export const MAX_PERSON_BACKGROUND_INPUT_BYTES = 50 * 1024 * 1024
export const MAX_PERSON_BACKGROUND_OUTPUT_BYTES = 64 * 1024 * 1024
export const PERSON_BACKGROUND_MODEL_EDGE = 256
export const PERSON_BACKGROUND_ALPHA_THRESHOLD = 0.45
const PERSON_BACKGROUND_OPAQUE_THRESHOLD = 0.75
const MODEL_MASK_BYTES = PERSON_BACKGROUND_MODEL_EDGE * PERSON_BACKGROUND_MODEL_EDGE * 4
const MODEL_TENSOR_HEADROOM_BYTES = 16 * 1024 * 1024
const PNG_OUTPUT_HEADROOM_BYTES = MAX_PERSON_BACKGROUND_OUTPUT_BYTES
export const MAX_PERSON_BACKGROUND_WORKING_BYTES = 224 * 1024 * 1024
let detectedWebGlSupport: boolean | undefined

export interface PersonBackgroundPlan {
  width: number
  height: number
  pixels: number
  estimatedWorkingBytes: number
}

/**
 * The decoder already proves the 8,192 px / 50 MP source envelope and creates
 * a 4,096 px / 16 MP-or-smaller orientation-normalized canvas. This additional
 * plan bounds the application's retained buffers: source/output RGBA canvases,
 * the 256² mask and output Blob. The decoded ImageBitmap is disposed before
 * inference/export. It never reads a full-resolution float mask or ImageData
 * back into JavaScript. Browser PNG-encoder scratch memory remains browser
 * owned, so it is not represented as a hard JavaScript memory guarantee.
 */
export function createPersonBackgroundPlan(width: number, height: number): PersonBackgroundPlan {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    throw new RangeError('Invalid local image dimensions.')
  }
  const pixels = width * height
  if (!Number.isSafeInteger(pixels) || width > 4096 || height > 4096 || pixels > 16_000_000) {
    throw new RangeError('The image exceeds the bounded local working envelope.')
  }
  // Source/output RGBA canvases, bounded PNG Blob, tiny alpha mask and
  // conservative TFJS WebGL model/tensor headroom. The decoded ImageBitmap is
  // released immediately after source canvas creation.
  const estimatedWorkingBytes = pixels * 8 + PNG_OUTPUT_HEADROOM_BYTES + MODEL_MASK_BYTES + MODEL_TENSOR_HEADROOM_BYTES
  if (!Number.isSafeInteger(estimatedWorkingBytes) || estimatedWorkingBytes > MAX_PERSON_BACKGROUND_WORKING_BYTES) {
    throw new RangeError('The local memory envelope would be exceeded.')
  }
  return { width, height, pixels, estimatedWorkingBytes }
}

export function hasLocalWebGlSupport(documentRef: Document = document): boolean {
  const canCache = documentRef === document
  if (canCache && detectedWebGlSupport !== undefined) return detectedWebGlSupport
  try {
    const canvas = documentRef.createElement('canvas')
    const context = canvas.getContext('webgl2') ?? canvas.getContext('webgl')
    const supported = context !== null
    canvas.width = 0
    canvas.height = 0
    if (canCache) detectedWebGlSupport = supported
    return supported
  } catch {
    if (canCache) detectedWebGlSupport = false
    return false
  }
}

/** Converts only the fixed 256² model probability plane into canvas alpha. */
export function createPersonAlphaMask(
  probabilities: Float32Array,
  width = PERSON_BACKGROUND_MODEL_EDGE,
  height = PERSON_BACKGROUND_MODEL_EDGE,
  threshold = PERSON_BACKGROUND_ALPHA_THRESHOLD,
): ImageData {
  if (!Number.isFinite(threshold) || threshold <= 0 || threshold >= 1) throw new RangeError('Invalid alpha threshold.')
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) throw new RangeError('Invalid model mask dimensions.')
  const pixels = width * height
  if (!Number.isSafeInteger(pixels) || probabilities.length !== pixels) throw new RangeError('The person mask does not match the model mask dimensions.')
  const output = new Uint8ClampedArray(pixels * 4)
  let foreground = 0
  for (let index = 0; index < pixels; index += 1) {
    const probability = probabilities[index]
    if (!Number.isFinite(probability)) throw new RangeError('The person mask contains a non-finite probability.')
    const alpha = personMaskAlpha(probability, threshold)
    const offset = index * 4
    output[offset] = 255
    output[offset + 1] = 255
    output[offset + 2] = 255
    output[offset + 3] = alpha
    if (alpha > 0) foreground += 1
  }
  // A sub-1% model mask is not a prominent person; rejecting it avoids a tiny
  // distant artifact being enlarged into a misleading transparent export.
  if (foreground < Math.ceil(pixels * 0.01)) throw new NoProminentPersonError()
  return new ImageData(output, width, height)
}

export function personMaskAlpha(probability: number, threshold = PERSON_BACKGROUND_ALPHA_THRESHOLD): number {
  if (!Number.isFinite(probability)) throw new RangeError('Invalid person-mask probability.')
  const bounded = Math.min(1, Math.max(0, probability))
  if (bounded <= threshold) return 0
  // Keep an opaque person core while retaining a short, bounded feather. A
  // linear 0.45→1 ramp left ordinary foreground visibly translucent.
  const progress = Math.min(1, (bounded - threshold) / (PERSON_BACKGROUND_OPAQUE_THRESHOLD - threshold))
  return Math.round(progress * progress * (3 - 2 * progress) * 255)
}

/** Canvas destination-in uses this alpha multiplication, retaining source alpha. */
export function multiplySourceAlpha(sourceAlpha: number, maskAlpha: number): number {
  return Math.round((Math.min(255, Math.max(0, sourceAlpha)) * Math.min(255, Math.max(0, maskAlpha))) / 255)
}

/** Full-frame, aspect-distorting Canvas2D sampling used before TFJS allocation. */
export function modelCanvasSourceCoordinate(
  outputX: number,
  outputY: number,
  sourceWidth: number,
  sourceHeight: number,
): { x: number, y: number } {
  if (![outputX, outputY, sourceWidth, sourceHeight].every(Number.isFinite) || sourceWidth < 1 || sourceHeight < 1) {
    throw new RangeError('Invalid model canvas coordinate.')
  }
  return {
    x: (outputX * sourceWidth) / PERSON_BACKGROUND_MODEL_EDGE,
    y: (outputY * sourceHeight) / PERSON_BACKGROUND_MODEL_EDGE,
  }
}

export class NoProminentPersonError extends Error {
  constructor() {
    super('No prominent person was found in this image.')
    this.name = 'NoProminentPersonError'
  }
}
