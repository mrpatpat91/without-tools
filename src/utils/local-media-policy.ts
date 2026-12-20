/**
 * Deliberately small, browser-only media envelopes.
 *
 * These are not input-byte limits. The catalog owns those limits and keeps
 * them at 512 MiB for video and 256 MiB for audio. These limits describe the
 * decoded work a browser is allowed to do after an explicit action. Keeping
 * the two concepts separate prevents a small, maliciously-described input
 * from allocating an unbounded canvas, frame queue, PCM buffer or result.
 */

export const LOCAL_VIDEO_MAX_DURATION_SECONDS = 600
/** Raw compressed input caps mirror the canonical catalog. */
export const LOCAL_VIDEO_MAX_INPUT_BYTES = 512 * 1024 * 1024
/** Exact DCI 4K (4096 × 2160), not an assumed width × height product. */
export const LOCAL_VIDEO_MAX_INPUT_PIXELS = 8_847_360
export const LOCAL_VIDEO_MAX_INPUT_EDGE = 4_096
export const LOCAL_VIDEO_MAX_OUTPUT_PIXELS = 2_073_600 // 1920 × 1080 / 1080 × 1920
export const LOCAL_VIDEO_MAX_OUTPUT_EDGE = 1_920
/** 10 minutes × 60 fps; a 120-fps source reaches this bounded real-time budget at five minutes. */
export const LOCAL_VIDEO_MAX_FRAMES = 36_000
export const LOCAL_VIDEO_MAX_OUTPUT_BYTES = 256 * 1024 * 1024
export const LOCAL_VIDEO_TIMESLICE_MS = 1_000

export const LOCAL_GIF_MAX_DURATION_SECONDS = 30
export const LOCAL_GIF_MAX_FRAMES = 450
export const LOCAL_GIF_MAX_EDGE = 640
export const LOCAL_GIF_MAX_PIXELS = LOCAL_GIF_MAX_EDGE * LOCAL_GIF_MAX_EDGE
export const LOCAL_GIF_MAX_OUTPUT_BYTES = 64 * 1024 * 1024

export const LOCAL_AUDIO_MAX_DURATION_SECONDS = 300
/** Raw compressed input cap mirrors the canonical catalog. */
export const LOCAL_AUDIO_MAX_INPUT_BYTES = 256 * 1024 * 1024
export const LOCAL_AUDIO_MAX_CHANNELS = 2
export const LOCAL_AUDIO_MAX_SAMPLE_RATE = 48_000
export const LOCAL_AUDIO_MAX_DECODED_BYTES = 115 * 1024 * 1024
export const LOCAL_AUDIO_MAX_OUTPUT_BYTES = 128 * 1024 * 1024

export interface LocalVideoMetadata {
  duration: number
  width: number
  height: number
}

export type LocalVideoGeometry = Pick<LocalVideoMetadata, 'width' | 'height'>

export interface LocalAudioMetadata {
  duration: number
  channels: number
  sampleRate: number
  decodedBytes: number
}

export interface RecorderFormat {
  mime: string
  extension: '.mp4' | '.webm'
  audio: boolean
}

const VIDEO_WITH_AUDIO_FORMATS: readonly RecorderFormat[] = [
  { mime: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', extension: '.mp4', audio: true },
  { mime: 'video/mp4', extension: '.mp4', audio: true },
  { mime: 'video/webm;codecs=vp8,opus', extension: '.webm', audio: true },
  { mime: 'video/webm;codecs=vp9,opus', extension: '.webm', audio: true },
  { mime: 'video/webm', extension: '.webm', audio: true },
]

const VIDEO_SILENT_FORMATS: readonly RecorderFormat[] = [
  { mime: 'video/mp4;codecs=avc1.42E01E', extension: '.mp4', audio: false },
  { mime: 'video/mp4', extension: '.mp4', audio: false },
  { mime: 'video/webm;codecs=vp8', extension: '.webm', audio: false },
  { mime: 'video/webm;codecs=vp9', extension: '.webm', audio: false },
  { mime: 'video/webm', extension: '.webm', audio: false },
]

export function assertLocalVideoMetadata(metadata: LocalVideoMetadata): void {
  const { duration, width, height } = metadata
  if (![duration, width, height].every(Number.isFinite)
    || duration <= 0
    || width <= 0
    || height <= 0
    || !Number.isSafeInteger(width)
    || !Number.isSafeInteger(height)) {
    throw new RangeError('The browser did not provide safe video metadata.')
  }
  if (duration > LOCAL_VIDEO_MAX_DURATION_SECONDS) {
    throw new RangeError(`Video duration exceeds the local ${LOCAL_VIDEO_MAX_DURATION_SECONDS}-second limit.`)
  }
  const pixels = safeProduct(width, height, 'video pixel count')
  if (width > LOCAL_VIDEO_MAX_INPUT_EDGE || height > LOCAL_VIDEO_MAX_INPUT_EDGE) {
    throw new RangeError('Video dimensions exceed the local decoded-edge limit.')
  }
  if (pixels > LOCAL_VIDEO_MAX_INPUT_PIXELS) {
    throw new RangeError('Video dimensions exceed the local decoded-pixel limit.')
  }
}

/**
 * A container may switch coded dimensions after loadedmetadata. Every decoded
 * frame must remain inside the published input envelope and match the geometry
 * established for its stream; otherwise a small header could hide a later
 * allocation spike or the fixed output transform could silently distort it.
 */
export function assertStableLocalVideoGeometry(expected: LocalVideoGeometry, actual: LocalVideoGeometry): void {
  assertLocalVideoMetadata({ duration: 1, width: expected.width, height: expected.height })
  assertLocalVideoMetadata({ duration: 1, width: actual.width, height: actual.height })
  if (actual.width !== expected.width || actual.height !== expected.height) {
    throw new RangeError('Video dimensions changed during local decoding.')
  }
}

export function assertLocalAudioMetadata(metadata: LocalAudioMetadata): void {
  const { duration, channels, sampleRate, decodedBytes } = metadata
  if (![duration, channels, sampleRate, decodedBytes].every(Number.isFinite)
    || duration <= 0
    || !Number.isSafeInteger(channels)
    || !Number.isSafeInteger(sampleRate)
    || !Number.isSafeInteger(decodedBytes)) {
    throw new RangeError('The browser did not provide safe audio metadata.')
  }
  if (duration > LOCAL_AUDIO_MAX_DURATION_SECONDS) throw new RangeError('Audio duration exceeds the local limit.')
  if (channels < 1 || channels > LOCAL_AUDIO_MAX_CHANNELS) throw new RangeError('Audio channel count exceeds the local limit.')
  if (sampleRate < 1 || sampleRate > LOCAL_AUDIO_MAX_SAMPLE_RATE) throw new RangeError('Audio sample rate exceeds the local limit.')
  if (decodedBytes < 1 || decodedBytes > LOCAL_AUDIO_MAX_DECODED_BYTES) throw new RangeError('Decoded audio exceeds the local memory limit.')
}

/** Returns a stable, encoder-friendly (even) output size inside the pixel envelope. */
export function fitVideoOutput(width: number, height: number, maximumPixels = LOCAL_VIDEO_MAX_OUTPUT_PIXELS): { width: number, height: number } {
  if (![width, height, maximumPixels].every(Number.isFinite)
    || !Number.isSafeInteger(width)
    || !Number.isSafeInteger(height)
    || !Number.isSafeInteger(maximumPixels)
    || width <= 0
    || height <= 0
    || maximumPixels < 4) {
    throw new RangeError('Invalid video output dimensions.')
  }
  const sourcePixels = safeProduct(width, height, 'video output pixel count')
  const scale = Math.min(
    1,
    Math.sqrt(maximumPixels / sourcePixels),
    LOCAL_VIDEO_MAX_OUTPUT_EDGE / width,
    LOCAL_VIDEO_MAX_OUTPUT_EDGE / height,
  )
  const fittedWidth = evenFloor(Math.floor(width * scale))
  const fittedHeight = evenFloor(Math.floor(height * scale))
  // Canvas/MediaRecorder profiles need at least a 2 × 2 even frame. Do not
  // turn a valid-but-extreme source (for example 1 × 4096) into 2 × 1920:
  // that is a material aspect-ratio stretch, not a proportional fit.
  if (fittedWidth < 2 || fittedHeight < 2) {
    throw new RangeError('Video aspect ratio cannot be represented safely by the local encoder.')
  }
  assertLocalVideoOutputSize(fittedWidth, fittedHeight)
  if (safeProduct(fittedWidth, fittedHeight, 'fitted video pixel count') > maximumPixels) throw new RangeError('Video output exceeds the local pixel limit.')
  return { width: fittedWidth, height: fittedHeight }
}

export function assertLocalVideoOutputSize(width: number, height: number): void {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 2 || height < 2) {
    throw new RangeError('Invalid video output dimensions.')
  }
  const pixels = safeProduct(width, height, 'video output pixel count')
  if (width > LOCAL_VIDEO_MAX_OUTPUT_EDGE || height > LOCAL_VIDEO_MAX_OUTPUT_EDGE) {
    throw new RangeError('Video output exceeds the local decoded-edge limit.')
  }
  if (pixels > LOCAL_VIDEO_MAX_OUTPUT_PIXELS) {
    throw new RangeError('Video output exceeds the local pixel limit.')
  }
}

export function fitGifOutput(width: number, height: number, requestedWidth: number): { width: number, height: number } {
  if (![width, height, requestedWidth].every(Number.isFinite)
    || !Number.isSafeInteger(width)
    || !Number.isSafeInteger(height)
    || !Number.isSafeInteger(requestedWidth)
    || width <= 0
    || height <= 0
    || requestedWidth <= 0) {
    throw new RangeError('Invalid GIF dimensions.')
  }
  const scale = Math.min(1, LOCAL_GIF_MAX_EDGE / width, LOCAL_GIF_MAX_EDGE / height, requestedWidth / width)
  const scaledWidth = width * scale
  const scaledHeight = height * scale
  if (scaledWidth < 1 || scaledHeight < 1) {
    throw new RangeError('GIF aspect ratio cannot be represented safely by the local encoder.')
  }
  const outputWidth = Math.floor(scaledWidth)
  const outputHeight = Math.floor(scaledHeight)
  if (safeProduct(outputWidth, outputHeight, 'GIF pixel count') > LOCAL_GIF_MAX_PIXELS) throw new RangeError('GIF dimensions exceed the local pixel limit.')
  return { width: outputWidth, height: outputHeight }
}

export function assertGifPlan(start: number, duration: number, frames: number): void {
  if (![start, duration, frames].every(Number.isFinite) || start < 0 || duration <= 0 || !Number.isSafeInteger(frames) || frames < 1) {
    throw new RangeError('Invalid GIF range.')
  }
  if (duration > LOCAL_GIF_MAX_DURATION_SECONDS) throw new RangeError('GIF duration exceeds the local limit.')
  if (frames > LOCAL_GIF_MAX_FRAMES) throw new RangeError('GIF frame count exceeds the local limit.')
}

/**
 * The callback counter is intentionally separate from a duration × assumed
 * FPS calculation. Browser decoders may deliver VFR, 120 fps or malformed
 * timestamps; each delivered frame has to consume this budget itself.
 */
export function nextObservedFrameCount(current: number, maximum = LOCAL_VIDEO_MAX_FRAMES): number {
  if (!Number.isSafeInteger(current) || current < 0 || !Number.isSafeInteger(maximum) || maximum < 1) {
    throw new RangeError('Invalid decoded-frame counter.')
  }
  if (current >= maximum) throw new RangeError('Video decoded-frame limit reached.')
  return current + 1
}

export function wouldExceedOutputBytes(current: number, nextChunk: number, maximum: number): boolean {
  if (![current, nextChunk, maximum].every(Number.isSafeInteger) || current < 0 || nextChunk < 0 || maximum < 1) {
    throw new RangeError('Invalid output-byte budget.')
  }
  return current > maximum - nextChunk
}

export function chooseVideoRecorderFormat(
  supports: (mime: string) => boolean,
  options: { audio: boolean, preferredExtension?: '.mp4' | '.webm' },
): RecorderFormat | undefined {
  const formats = options.audio ? VIDEO_WITH_AUDIO_FORMATS : VIDEO_SILENT_FORMATS
  const preferred = options.preferredExtension
  if (preferred) return formats.find((format) => format.extension === preferred && supports(format.mime))
  return formats.find((format) => supports(format.mime))
}

export function parseMediaTime(value: string): number | null {
  const normalized = value.trim().replace(',', '.')
  if (!normalized || normalized.length > 32) return null
  const parts = normalized.split(':')
  if (parts.length > 3 || parts.some((part) => !/^\d+(?:\.\d{1,3})?$/u.test(part))) return null
  const numbers = parts.map(Number)
  if (numbers.some((part) => !Number.isFinite(part) || part < 0)) return null
  if (parts.length > 1 && numbers.slice(1).some((part) => part >= 60)) return null
  const seconds = parts.length === 3
    ? numbers[0] * 3600 + numbers[1] * 60 + numbers[2]
    : parts.length === 2
      ? numbers[0] * 60 + numbers[1]
      : numbers[0]
  return Number.isFinite(seconds) ? seconds : null
}

export function estimateVideoBitrate(targetBytes: number, durationSeconds: number, hasAudio: boolean): number {
  if (![targetBytes, durationSeconds].every(Number.isFinite)
    || !Number.isSafeInteger(targetBytes)
    || targetBytes < 1
    || durationSeconds <= 0) {
    throw new RangeError('Invalid video target.')
  }
  // Keep headroom for container overhead and an optional 96 kbit/s audio track.
  const audioBits = hasAudio ? 96_000 : 0
  const bits = safeProduct(targetBytes, 8, 'video target bit count')
  const planned = Math.floor(bits * .88 / durationSeconds) - audioBits
  return Math.max(120_000, Math.min(8_000_000, planned))
}

function evenFloor(value: number): number {
  return value - value % 2
}

function safeProduct(left: number, right: number, label: string): number {
  const product = left * right
  if (!Number.isSafeInteger(product) || product < 0) throw new RangeError(`${label} cannot be represented safely.`)
  return product
}
