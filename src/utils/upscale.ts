import {
  MAX_UPSCALE_OUTPUT_EDGE,
  MAX_UPSCALE_OUTPUT_PIXELS,
  isUpscaleOutputSafe,
  type UpscaleDetailBoost,
  type UpscaleScale,
} from './upscale-worker-protocol'

export type { UpscaleDetailBoost, UpscaleScale }

/**
 * AMD SESR is exported with one fixed NCHW input/output pair. Keeping that
 * contract explicit prevents a future dynamic-shape model from quietly
 * increasing peak memory in the browser.
 */
export const UPSCALE_MODEL_SCALE = 2
export const UPSCALE_SUPPORTED_SCALES: readonly UpscaleScale[] = [2, 4]
export const SESR_INPUT_EDGE = 256
export const SESR_OUTPUT_EDGE = 512
export const UPSCALE_TILE_PAD = 8
export const UPSCALE_TILE_CORE = SESR_INPUT_EDGE - UPSCALE_TILE_PAD * 2

export interface UpscaleTile {
  x: number
  y: number
  width: number
  height: number
  inputWidth: typeof SESR_INPUT_EDGE
  inputHeight: typeof SESR_INPUT_EDGE
}

export interface UpscaleDimensions {
  width: number
  height: number
  pixels: number
}

export interface RgbaTile {
  data: Uint8ClampedArray
  width: number
  height: number
}

export interface SourceRegion {
  x: number
  y: number
  width: number
  height: number
  imageWidth: number
  imageHeight: number
}

export interface WorkingSizeFit {
  width: number
  height: number
  wasFitted: boolean
}

export function upscaleDimensions(width: number, height: number, scale: number = UPSCALE_MODEL_SCALE): UpscaleDimensions {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error('Invalid source dimensions.')
  }
  if (scale !== 2 && scale !== 4) throw new Error('Unsupported scale.')
  const outputWidth = width * scale
  const outputHeight = height * scale
  return { width: outputWidth, height: outputHeight, pixels: outputWidth * outputHeight }
}

/**
 * Bounds a source image so its upscaled output stays within the safe edge
 * (8192 px) and pixel (64 MP) limits for both 2× (up to 4096 px input) and
 * 4× (up to 2048 px input).
 */
export function fitUpscaleWorkingSize(width: number, height: number, scale: UpscaleScale): WorkingSizeFit {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error('Invalid source dimensions.')
  }
  if (isUpscaleOutputSafe(width, height, scale)) {
    return { width, height, wasFitted: false }
  }
  const maxInputEdge = Math.floor(MAX_UPSCALE_OUTPUT_EDGE / scale)
  const maxInputPixels = Math.floor(MAX_UPSCALE_OUTPUT_PIXELS / (scale * scale))
  const edgeRatio = Math.min(maxInputEdge / width, maxInputEdge / height, 1)
  const pixelRatio = Math.min(Math.sqrt(maxInputPixels / (width * height)), 1)
  const ratio = Math.min(edgeRatio, pixelRatio)
  let fittedW = Math.max(1, Math.floor(width * ratio))
  let fittedH = Math.max(1, Math.floor(height * ratio))
  while (!isUpscaleOutputSafe(fittedW, fittedH, scale) && (fittedW > 1 || fittedH > 1)) {
    if (fittedW >= fittedH && fittedW > 1) fittedW -= 1
    else if (fittedH > 1) fittedH -= 1
  }
  return { width: fittedW, height: fittedH, wasFitted: true }
}

/**
 * Every inference gets a 256×256 image. The 8-pixel reflected border is
 * discarded from the 512×512 model result, so neighbouring 240px cores meet
 * without introducing a transparent or zero-padded edge.
 */
export function createUpscaleTilePlan(width: number, height: number): UpscaleTile[] {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error('Invalid source dimensions.')
  }
  const tiles: UpscaleTile[] = []
  for (let y = 0; y < height; y += UPSCALE_TILE_CORE) {
    for (let x = 0; x < width; x += UPSCALE_TILE_CORE) {
      tiles.push({
        x,
        y,
        width: Math.min(UPSCALE_TILE_CORE, width - x),
        height: Math.min(UPSCALE_TILE_CORE, height - y),
        inputWidth: SESR_INPUT_EDGE,
        inputHeight: SESR_INPUT_EDGE,
      })
    }
  }
  return tiles
}

export function tileSourceRegion(
  tile: UpscaleTile,
  imageWidth: number,
  imageHeight: number,
  pad = UPSCALE_TILE_PAD,
): SourceRegion {
  const horizontal = Array.from({ length: tile.inputWidth }, (_value, index) => reflectIndex(tile.x + index - pad, imageWidth))
  const vertical = Array.from({ length: tile.inputHeight }, (_value, index) => reflectIndex(tile.y + index - pad, imageHeight))
  const x = Math.min(...horizontal)
  const y = Math.min(...vertical)
  return {
    x,
    y,
    width: Math.max(...horizontal) - x + 1,
    height: Math.max(...vertical) - y + 1,
    imageWidth,
    imageHeight,
  }
}

/**
 * SESR consumes float32 RGB NCHW in the literal byte range 0…255. Transparent
 * source pixels are composited on white for the three model channels; the
 * original alpha is restored after super-resolution for PNG output.
 */
export function imageDataToNchw(
  source: Uint8ClampedArray,
  region: SourceRegion,
  tile: UpscaleTile,
  pad = UPSCALE_TILE_PAD,
): Float32Array {
  if (source.length !== region.width * region.height * 4) throw new Error('Invalid RGBA source.')
  if (tile.inputWidth !== SESR_INPUT_EDGE || tile.inputHeight !== SESR_INPUT_EDGE) throw new Error('Unexpected SESR input dimensions.')
  const plane = SESR_INPUT_EDGE * SESR_INPUT_EDGE
  const tensor = new Float32Array(plane * 3)
  for (let inputY = 0; inputY < SESR_INPUT_EDGE; inputY += 1) {
    const sourceY = reflectIndex(tile.y + inputY - pad, region.imageHeight)
    for (let inputX = 0; inputX < SESR_INPUT_EDGE; inputX += 1) {
      const sourceX = reflectIndex(tile.x + inputX - pad, region.imageWidth)
      const sourceOffset = ((sourceY - region.y) * region.width + sourceX - region.x) * 4
      const targetOffset = inputY * SESR_INPUT_EDGE + inputX
      const alpha = source[sourceOffset + 3] / 255
      tensor[targetOffset] = compositeWhite(source[sourceOffset], alpha)
      tensor[plane + targetOffset] = compositeWhite(source[sourceOffset + 1], alpha)
      tensor[plane * 2 + targetOffset] = compositeWhite(source[sourceOffset + 2], alpha)
    }
  }
  return tensor
}

/** Crop the reflected 8px input border from the fixed 512px SESR result. */
export function tensorToRgbaCore(
  tensor: Float32Array,
  tensorWidth: number,
  tensorHeight: number,
  sourceCore: Uint8ClampedArray,
  tile: UpscaleTile,
): RgbaTile {
  if (tensorWidth !== SESR_OUTPUT_EDGE || tensorHeight !== SESR_OUTPUT_EDGE || tensor.length !== SESR_OUTPUT_EDGE * SESR_OUTPUT_EDGE * 3) {
    throw new Error('Unexpected SESR output dimensions.')
  }
  if (sourceCore.length !== tile.width * tile.height * 4) throw new Error('Invalid RGBA core.')
  const width = tile.width * UPSCALE_MODEL_SCALE
  const height = tile.height * UPSCALE_MODEL_SCALE
  const start = UPSCALE_TILE_PAD * UPSCALE_MODEL_SCALE
  const plane = SESR_OUTPUT_EDGE * SESR_OUTPUT_EDGE
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    const tensorY = start + y
    const sourceY = Math.min(tile.height - 1, Math.floor(y / UPSCALE_MODEL_SCALE))
    for (let x = 0; x < width; x += 1) {
      const tensorX = start + x
      const tensorOffset = tensorY * SESR_OUTPUT_EDGE + tensorX
      const targetOffset = (y * width + x) * 4
      const sourceX = Math.min(tile.width - 1, Math.floor(x / UPSCALE_MODEL_SCALE))
      const sourceOffset = (sourceY * tile.width + sourceX) * 4
      data[targetOffset] = byte(tensor[tensorOffset])
      data[targetOffset + 1] = byte(tensor[plane + tensorOffset])
      data[targetOffset + 2] = byte(tensor[plane * 2 + tensorOffset])
      data[targetOffset + 3] = sourceCore[sourceOffset + 3]
    }
  }
  return { data, width, height }
}

/**
 * Edge-preserving unsharp luminance refinement pass.
 * Sharpens fine detail on upscaled output while clamping per-pixel delta
 * to avoid haloing around high-contrast edges and thresholding flat noise.
 */
export function applyDetailBoost(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  boost: UpscaleDetailBoost,
): Uint8ClampedArray {
  if (boost === 'none' || width < 3 || height < 3) return data
  if (data.length !== width * height * 4) throw new Error('Invalid RGBA buffer.')

  const amount = boost === 'strong' ? 0.72 : 0.38
  const threshold = boost === 'strong' ? 3 : 5
  const clampDelta = boost === 'strong' ? 42 : 28

  const pixels = width * height
  const luma = new Float32Array(pixels)
  for (let i = 0; i < pixels; i += 1) {
    const o = i * 4
    luma[i] = 0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2]
  }

  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width
    const prevRow = row - width
    const nextRow = row + width
    for (let x = 1; x < width - 1; x += 1) {
      const idx = row + x
      const center = luma[idx]
      const blur = (
        luma[prevRow + x - 1] + 2 * luma[prevRow + x] + luma[prevRow + x + 1] +
        2 * luma[idx - 1] + 4 * center + 2 * luma[idx + 1] +
        luma[nextRow + x - 1] + 2 * luma[nextRow + x] + luma[nextRow + x + 1]
      ) * 0.0625
      const diff = center - blur
      if (Math.abs(diff) <= threshold) continue
      const delta = clamp(diff * amount, -clampDelta, clampDelta)
      const o = idx * 4
      data[o] = byte(data[o] + delta)
      data[o + 1] = byte(data[o + 1] + delta)
      data[o + 2] = byte(data[o + 2] + delta)
    }
  }
  return data
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value))
}

export function reflectIndex(value: number, size: number): number {
  if (!Number.isInteger(value) || !Number.isInteger(size) || size < 1) throw new Error('Invalid reflection bounds.')
  if (size === 1) return 0
  const period = (size - 1) * 2
  const position = ((value % period) + period) % period
  return position < size ? position : period - position
}

function byte(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.round(clamp(value, 0, 255))
}

function compositeWhite(channel: number, alpha: number): number {
  return channel * alpha + 255 * (1 - alpha)
}
