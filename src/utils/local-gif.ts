import {
  LOCAL_GIF_MAX_DURATION_SECONDS,
  LOCAL_GIF_MAX_EDGE,
  LOCAL_GIF_MAX_FRAMES,
  LOCAL_GIF_MAX_OUTPUT_BYTES,
  LOCAL_GIF_MAX_PIXELS,
  assertGifPlan,
  assertLocalVideoMetadata,
  assertStableLocalVideoGeometry,
  fitGifOutput,
  type LocalVideoGeometry,
} from './local-media-policy'
import { quantizeFrame, padPalette256 } from './media-ui-quantize'
import { LocalMediaCapabilityError, assertGifOutputBytes, awaitLocalMediaAction, cloneLocalVideoForProcessing } from './local-media'
import { decodeVideoFrames, isLikelyMp4, webCodecsVideoSupported } from './webcodecs-media'

export interface LocalGifOptions {
  start: number
  duration: number
  fps: number
  width: number
  file?: File
  dither?: boolean
  signal?: AbortSignal
  onProgress?: (progress: number, frames: number) => void
}

export interface LocalGifResult {
  blob: Blob
  width: number
  height: number
  frames: number
  duration: number
  engine?: 'webcodecs' | 'seek'
}

export interface VerifyGifOptions {
  width: number
  height: number
  frames: number
  /** GIF delays have centisecond precision; use the encoded duration. */
  duration: number
}

type GifVideoElement = HTMLVideoElement

const GIF_CAPTURE_TIMEOUT_MS = 10_000

interface BrowserImageDecoder {
  readonly tracks: { ready: Promise<void>, selectedTrack?: { frameCount?: number } | null }
  decode(options: { frameIndex: number }): Promise<{ image: { codedWidth: number, codedHeight: number, close?: () => void } }>
  close?: () => void
}

interface BrowserImageDecoderConstructor {
  new(options: { type: string, data: ArrayBuffer }): BrowserImageDecoder
}

export function localGifCapabilities(): { supported: boolean, reason?: string } {
  const canvas = document.createElement('canvas')
  if (!canvas.getContext('2d')) return { supported: false, reason: 'Local GIF canvas rendering is not available in this browser.' }
  if (webCodecsVideoSupported()) return { supported: true }
  const video = document.createElement('video')
  if (!video.requestVideoFrameCallback) return { supported: false, reason: 'Decoded video-frame callbacks are not available in this browser.' }
  return { supported: true }
}

/**
 * Prefers WebCodecs `decodeVideoFrames` (faster-than-real-time, no seeking or
 * captureStream) for MP4/MOV sources, falling back to single-frame seeking.
 * Uses a per-frame median-cut quantizer (≤256 colours) with optional
 * Floyd–Steinberg dithering.
 */
export async function renderLocalGif(video: HTMLVideoElement, options: LocalGifOptions): Promise<LocalGifResult> {
  const sourceGeometry: LocalVideoGeometry = { width: video.videoWidth, height: video.videoHeight }
  let decodedGeometry: LocalVideoGeometry | undefined
  assertLocalVideoMetadata({ duration: video.duration, ...sourceGeometry })
  if (![options.start, options.duration, options.fps, options.width].every(Number.isFinite)
    || options.start < 0
    || options.duration <= 0
    || !Number.isInteger(options.fps)
    || options.fps < 1
    || !Number.isInteger(options.width)
    || options.width < 1
    || options.start + options.duration > video.duration + .001) {
    throw new RangeError('Invalid local GIF settings.')
  }
  const frames = Math.ceil(options.duration * options.fps)
  assertGifPlan(options.start, options.duration, frames)
  if (frames > LOCAL_GIF_MAX_FRAMES) throw new RangeError('GIF frame count exceeds the local limit.')
  const delays = planGifFrameDelays(options.duration, frames)
  const encodedDuration = sumGifDelays(delays) / 100
  if (Math.abs(encodedDuration - options.duration) > .005 + Number.EPSILON) {
    throw new RangeError('The requested GIF duration cannot be represented within centisecond timing.')
  }
  // When ImageDecoder is present (Chromium), verify animated GIF decoding up front;
  // browsers without ImageDecoder (Safari, Firefox) fall back to strict structural
  // GIF89a binary verification in verifyLocalGifResult().
  if (imageDecoderConstructor()) await assertAnimatedGifDecoderCapability(options.signal)
  const size = fitGifOutput(video.videoWidth, video.videoHeight, options.width)

  if (options.file && webCodecsVideoSupported() && isLikelyMp4(options.file)) {
    const fast = await renderGifWithWebCodecs(options.file, size, options).catch((error: unknown) => {
      if (error instanceof DOMException && error.name === 'AbortError') throw error
      console.warn('[local-gif] WebCodecs decode failed; falling back to seek path.', error)
      return null
    })
    if (fast) return fast
  }

  const original = video as GifVideoElement
  if (!original.requestVideoFrameCallback) throw new LocalMediaCapabilityError('Decoded video-frame callbacks are not available in this browser.')
  const processing = await cloneLocalVideoForProcessing(video, options.signal)
  const source = processing.element as GifVideoElement
  let canvas: HTMLCanvasElement | undefined
  try {
    if (!source.requestVideoFrameCallback) throw new Error('Decoded video-frame callbacks are not available in this browser.')
    assertLocalVideoMetadata({ duration: source.duration, width: source.videoWidth, height: source.videoHeight })
    assertStableLocalVideoGeometry(sourceGeometry, { width: source.videoWidth, height: source.videoHeight })
    canvas = document.createElement('canvas')
    canvas.width = size.width
    canvas.height = size.height
    const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
    if (!context) throw new Error('The browser could not create a local GIF canvas.')
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    const writer = new GifWriter(size.width, size.height, delays[0])
    for (let index = 0; index < frames; index += 1) {
      throwIfAborted(options.signal)
      const requestedTime = Math.min(options.start + index / options.fps, options.start + options.duration - .0001)
      const decoded = await seekAndAwaitDecodedFrame(source, requestedTime, options.signal)
      assertStableLocalVideoGeometry(sourceGeometry, { width: source.videoWidth, height: source.videoHeight })
      const currentDecodedGeometry = { width: decoded.width, height: decoded.height }
      assertStableLocalVideoGeometry(decodedGeometry ?? currentDecodedGeometry, currentDecodedGeometry)
      decodedGeometry ??= currentDecodedGeometry
      // A keyframe can be farther away than the interactive UI suggests. A
      // wildly different decoded timestamp would make an inaccurate GIF, so
      // fail closed rather than silently accepting it.
      if (Math.abs(decoded.mediaTime - requestedTime) > Math.max(.2, 1 / options.fps * 1.5)) {
        throw new Error('The browser could not seek this local video accurately enough for GIF export.')
      }
      context.drawImage(source, 0, 0, size.width, size.height)
      writer.addRgba(context.getImageData(0, 0, size.width, size.height).data, delays[index], { dither: options.dither })
      options.onProgress?.((index + 1) / frames, index + 1)
    }
    const bytes = writer.finish()
    return { blob: finishGifBlob(bytes), width: size.width, height: size.height, frames, duration: encodedDuration, engine: 'seek' }
  } finally {
    source.pause()
    if (canvas) {
      canvas.width = 0
      canvas.height = 0
    }
    processing.dispose()
  }
}

async function renderGifWithWebCodecs(
  file: File,
  size: { width: number, height: number },
  options: LocalGifOptions,
): Promise<LocalGifResult | null> {
  const maxDurationCs = Math.min(LOCAL_GIF_MAX_DURATION_SECONDS * 100, Math.max(1, Math.round(options.duration * 100)))
  const defaultDelayCs = Math.max(1, Math.round(100 / options.fps))
  const writer = new GifWriter(size.width, size.height, defaultDelayCs)
  let pending: { image: ImageData, time: number } | null = null
  let written = 0
  let totalCs = 0

  const flushPending = (nextTime: number | null): void => {
    if (!pending || written >= LOCAL_GIF_MAX_FRAMES) return
    const targetCs = nextTime === null
      ? maxDurationCs
      : Math.min(maxDurationCs, Math.round(nextTime * 100))
    const remainingBudget = maxDurationCs - totalCs
    if (remainingBudget <= 0) {
      pending = null
      return
    }
    const delayCs = Math.max(1, Math.min(remainingBudget, targetCs - totalCs || defaultDelayCs))
    writer.addRgba(pending.image.data, delayCs, { dither: options.dither })
    totalCs += delayCs
    written += 1
    pending = null
  }

  const decoded = await decodeVideoFrames(
    file,
    {
      start: options.start,
      end: options.start + options.duration,
      fps: options.fps,
      width: size.width,
      height: size.height,
      signal: options.signal,
      onProgress: options.onProgress,
    },
    ({ image, time }) => {
      if (written >= LOCAL_GIF_MAX_FRAMES) return
      if (pending) flushPending(time)
      if (written < LOCAL_GIF_MAX_FRAMES) pending = { image, time }
    },
  )
  if (!decoded) return null
  flushPending(null)
  if (!written) return null
  const bytes = writer.finish()
  return {
    blob: finishGifBlob(bytes),
    width: size.width,
    height: size.height,
    frames: written,
    duration: totalCs / 100,
    engine: 'webcodecs',
  }
}

/**
 * Makes the requested GIF duration truthful at GIF's 1/100-second precision.
 * The remainder is distributed over frames rather than rounding every frame
 * to the same delay (which would noticeably shorten or lengthen 8/12/15 fps).
 */
export function planGifFrameDelays(duration: number, frames: number): number[] {
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isSafeInteger(frames) || frames < 1) {
    throw new RangeError('Invalid GIF timing.')
  }
  const total = Math.round(duration * 100)
  if (!Number.isSafeInteger(total) || total < frames || total > frames * 65_535) {
    throw new RangeError('The requested GIF timing cannot be represented safely.')
  }
  const base = Math.floor(total / frames)
  const remainder = total % frames
  const delays: number[] = []
  let carried = 0
  for (let index = 0; index < frames; index += 1) {
    carried += remainder
    const extra = carried >= frames ? 1 : 0
    if (extra) carried -= frames
    delays.push(base + extra)
  }
  return delays
}

/** Parses bounded GIF structural metadata before independent browser decode. */
export function inspectGif(bytes: Uint8Array): { width: number, height: number, frames: number, looped: boolean, delaysCentiseconds: number[], duration: number } {
  if (bytes.length < 13 || ascii(bytes, 0, 6) !== 'GIF89a') throw new RangeError('GIF header is invalid.')
  const width = bytes[6] | bytes[7] << 8
  const height = bytes[8] | bytes[9] << 8
  if (!width || !height || (bytes[10] & 0x80) === 0) throw new RangeError('GIF screen descriptor is invalid.')
  const tableBytes = 3 * (1 << ((bytes[10] & 7) + 1))
  let index = 13 + tableBytes
  let frames = 0
  let looped = false
  let pendingDelay = 0
  const delaysCentiseconds: number[] = []
  while (index < bytes.length) {
    const marker = bytes[index]
    if (marker === 0x3b) {
      if (index !== bytes.length - 1) throw new RangeError('GIF has unexpected trailing bytes.')
      return { width, height, frames, looped, delaysCentiseconds, duration: sumGifDelays(delaysCentiseconds) / 100 }
    }
    if (marker === 0x21) {
      const extension = readGifExtension(bytes, index)
      if (extension.label === 0xf9) pendingDelay = extension.delayCentiseconds
      if (extension.looped) looped = true
      index = extension.next
      continue
    }
    if (marker === 0x2c) {
      if (index + 10 > bytes.length) throw new RangeError('GIF image descriptor is truncated.')
      frames += 1
      delaysCentiseconds.push(pendingDelay)
      pendingDelay = 0
      index += 10
      if (bytes[index - 1] & 0x80) index += 3 * (1 << ((bytes[index - 1] & 7) + 1))
      if (index >= bytes.length) throw new RangeError('GIF image LZW code size is truncated.')
      index += 1 // LZW code-size byte
      index = skipSubBlocks(bytes, index)
      continue
    }
    throw new RangeError('GIF block is invalid.')
  }
  throw new RangeError('GIF trailer is missing.')
}

/**
 * Parses the bounded structural metadata, then asks the browser's independent
 * GIF decoder to load the produced bytes. This avoids trusting our writer or
 * a filename when publishing a local result.
 */
export async function verifyLocalGifResult(blob: Blob, options: VerifyGifOptions, signal?: AbortSignal): Promise<{ width: number, height: number, frames: number }> {
  assertLocalGifBlobEnvelope(blob)
  assertLocalGifVerificationOptions(options)
  const bytes = await blob.arrayBuffer()
  try {
    const parsed = inspectGif(new Uint8Array(bytes))
    if (parsed.width !== options.width
      || parsed.height !== options.height
      || parsed.frames !== options.frames
      || !parsed.looped
      || Math.abs(parsed.duration - options.duration) > .005) {
      throw new Error('The local GIF structure does not match the requested output.')
    }
    if (imageDecoderConstructor()) {
      await decodeGifBytesIndependently(bytes, options, signal)
    }
    return { width: parsed.width, height: parsed.height, frames: parsed.frames }
  } finally {
    new Uint8Array(bytes).fill(0)
  }
}

/**
 * ImageDecoder is a browser decoder independent from our LZW writer. It is
 * deliberately required at result verification time: a browser that cannot
 * decode every animation frame locally is not allowed to publish a GIF.
 */
export async function decodeGifFramesIndependently(blob: Blob, options: Pick<VerifyGifOptions, 'width' | 'height' | 'frames'>, signal?: AbortSignal): Promise<void> {
  assertLocalGifBlobEnvelope(blob)
  assertLocalGifVerificationOptions(options)
  const bytes = await blob.arrayBuffer()
  try {
    await decodeGifBytesIndependently(bytes, options, signal)
  } finally {
    new Uint8Array(bytes).fill(0)
  }
}

/** Checks the exported verification boundary before any whole-Blob allocation. */
export function assertLocalGifBlobEnvelope(blob: Pick<Blob, 'size' | 'type'>): void {
  if (blob.type !== 'image/gif' || !Number.isSafeInteger(blob.size) || blob.size < 14 || blob.size > LOCAL_GIF_MAX_OUTPUT_BYTES) {
    throw new RangeError('The local GIF result is invalid or exceeds its safe size limit.')
  }
}

/** Guards every verifier entry before whole-Blob allocation or ImageDecoder. */
export function assertLocalGifVerificationOptions(options: Pick<VerifyGifOptions, 'width' | 'height' | 'frames'> & { duration?: number }): void {
  if (![options.width, options.height, options.frames].every(Number.isSafeInteger)
    || options.width < 1 || options.width > LOCAL_GIF_MAX_EDGE
    || options.height < 1 || options.height > LOCAL_GIF_MAX_EDGE
    || options.width * options.height > LOCAL_GIF_MAX_PIXELS
    || options.frames < 1 || options.frames > LOCAL_GIF_MAX_FRAMES
    || (options.duration !== undefined && (!Number.isFinite(options.duration) || options.duration <= 0 || options.duration > LOCAL_GIF_MAX_DURATION_SECONDS))) {
    throw new RangeError('Invalid local GIF verification settings or decoded envelope.')
  }
}

async function decodeGifBytesIndependently(bytes: ArrayBuffer, options: Pick<VerifyGifOptions, 'width' | 'height' | 'frames'>, signal?: AbortSignal): Promise<void> {
  const Constructor = imageDecoderConstructor()
  if (!Constructor) throw new LocalMediaCapabilityError('This browser cannot independently verify every local GIF frame.')
  let decoder: BrowserImageDecoder | undefined
  try {
    decoder = new Constructor({ type: 'image/gif', data: bytes })
    await awaitLocalMediaAction(() => decoder!.tracks.ready, signal)
    const frameCount = decoder.tracks.selectedTrack?.frameCount
    if (frameCount !== undefined && frameCount !== options.frames) {
      throw new Error('The browser decoded an unexpected local GIF frame count.')
    }
    for (let frameIndex = 0; frameIndex < options.frames; frameIndex += 1) {
      const frame = await awaitLocalMediaAction(() => decoder!.decode({ frameIndex }), signal)
      try {
        if (frame.image.codedWidth !== options.width || frame.image.codedHeight !== options.height) {
          throw new Error('The browser could not decode the local GIF frame dimensions.')
        }
      } finally {
        frame.image.close?.()
      }
    }
  } finally {
    decoder?.close?.()
  }
}

/**
 * A two-frame static probe makes animated GIF decoding an explicit runtime
 * prerequisite. It processes no selected file and runs only after the user
 * starts GIF export; its bytes are wiped after the decoder is closed.
 */
export async function assertAnimatedGifDecoderCapability(signal?: AbortSignal): Promise<void> {
  const Constructor = imageDecoderConstructor()
  if (!Constructor) throw new LocalMediaCapabilityError('This browser cannot independently verify animated local GIF output.')
  const writer = new GifWriter(1, 1, 1)
  writer.addRgba(new Uint8ClampedArray([0, 0, 0, 255]), 1)
  writer.addRgba(new Uint8ClampedArray([255, 255, 255, 255]), 1)
  const bytes = writer.finish()
  let decoder: BrowserImageDecoder | undefined
  try {
    decoder = new Constructor({ type: 'image/gif', data: bytes.buffer })
    await awaitLocalMediaAction(() => decoder!.tracks.ready, signal)
    if (decoder.tracks.selectedTrack?.frameCount !== 2) {
      throw new LocalMediaCapabilityError('This browser cannot independently decode every animated local GIF frame.')
    }
    for (let frameIndex = 0; frameIndex < 2; frameIndex += 1) {
      const frame = await awaitLocalMediaAction(() => decoder!.decode({ frameIndex }), signal)
      try {
        if (frame.image.codedWidth !== 1 || frame.image.codedHeight !== 1) {
          throw new LocalMediaCapabilityError('This browser cannot independently decode animated local GIF dimensions.')
        }
      } finally {
        frame.image.close?.()
      }
    }
  } finally {
    decoder?.close?.()
    bytes.fill(0)
  }
}

export class GifWriter {
  private readonly chunks: Uint8Array[] = []
  private readonly width: number
  private readonly height: number
  private readonly delayCentiseconds: number
  private byteLength = 0
  private frames = 0
  private finished = false

  constructor(width: number, height: number, delayCentiseconds: number) {
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width > 640 || height > 640) throw new RangeError('Invalid GIF canvas size.')
    if (!Number.isSafeInteger(delayCentiseconds) || delayCentiseconds < 1 || delayCentiseconds > 65_535) throw new RangeError('Invalid GIF frame delay.')
    this.width = width
    this.height = height
    this.delayCentiseconds = delayCentiseconds
    const header = [...encodeAscii('GIF89a'), ...littleEndian16(width), ...littleEndian16(height), 0xf7, 0, 0]
    for (let red = 0; red < 8; red += 1) {
      for (let green = 0; green < 8; green += 1) {
        for (let blue = 0; blue < 4; blue += 1) header.push(red * 255 / 7, green * 255 / 7, blue * 255 / 3)
      }
    }
    // Loop forever. It is a binary application extension, not a remote asset.
    header.push(0x21, 0xff, 0x0b, ...encodeAscii('NETSCAPE2.0'), 0x03, 0x01, 0, 0, 0)
    this.append(Uint8Array.from(header))
  }

  /** Median-cut quantises the frame (≤256 colours, local table) with optional dithering. */
  addRgba(data: Uint8ClampedArray, delayCentiseconds = this.delayCentiseconds, options: { dither?: boolean } = {}): void {
    if (this.finished) throw new Error('GIF writing has already completed.')
    if (data.length !== this.width * this.height * 4) throw new RangeError('GIF source pixels do not match the canvas.')
    const { indices, palette } = quantizeFrame(data, this.width, this.height, { dither: options.dither })
    this.addIndexed(indices, palette, delayCentiseconds)
  }

  /** Writes a pre-quantised frame with its own (≤256 colour) local colour table. */
  addIndexed(indices: Uint8Array, palette: Uint8Array, delayCentiseconds = this.delayCentiseconds): void {
    if (this.finished) throw new Error('GIF writing has already completed.')
    if (indices.length !== this.width * this.height) throw new RangeError('GIF source pixels do not match the canvas.')
    if (this.frames >= LOCAL_GIF_MAX_FRAMES) throw new RangeError('GIF frame count exceeds the local limit.')
    if (!Number.isSafeInteger(delayCentiseconds) || delayCentiseconds < 1 || delayCentiseconds > 65_535) throw new RangeError('Invalid GIF frame delay.')
    const encoded = gifLzw(indices)
    const blocks = toGifSubBlocks(encoded)
    const frame = new Uint8Array(8 + 10 + 768 + 1 + blocks.length)
    frame.set([0x21, 0xf9, 0x04, 0, ...littleEndian16(delayCentiseconds), 0, 0], 0)
    frame.set([0x2c, 0, 0, 0, 0, ...littleEndian16(this.width), ...littleEndian16(this.height), 0x87], 8)
    frame.set(padPalette256(palette), 18)
    frame[786] = 8
    frame.set(blocks, 787)
    this.append(frame)
    this.frames += 1
  }

  finish(): Uint8Array<ArrayBuffer> {
    if (this.finished) throw new Error('GIF writing has already completed.')
    if (!this.frames) throw new RangeError('GIF has no frames.')
    assertGifOutputBytes(this.byteLength, 1)
    const output = new Uint8Array(this.byteLength + 1)
    let offset = 0
    for (const chunk of this.chunks) {
      output.set(chunk, offset)
      offset += chunk.byteLength
      chunk.fill(0)
    }
    output[offset] = 0x3b
    this.chunks.splice(0)
    this.byteLength = 0
    this.finished = true
    return output
  }

  private append(chunk: Uint8Array): void {
    assertGifOutputBytes(this.byteLength, chunk.byteLength)
    this.chunks.push(chunk)
    this.byteLength += chunk.byteLength
  }
}

async function seekAndAwaitDecodedFrame(video: GifVideoElement, time: number, signal?: AbortSignal): Promise<{ mediaTime: number, width: number, height: number }> {
  throwIfAborted(signal)
  if (Math.abs(video.currentTime - time) > .0005) {
    await event(video, 'seeked', signal, () => { video.currentTime = time })
  }
  let cancelDecoded: (() => void) | undefined
  const decoded = new Promise<{ mediaTime: number, width: number, height: number }>((resolve, reject) => {
    let handle: number | undefined
    const timer = setTimeout(() => { cleanup(); reject(new Error('Timed out while decoding a local GIF frame.')) }, GIF_CAPTURE_TIMEOUT_MS)
    const abort = (): void => { cleanup(); reject(abortError()) }
    const cleanup = (): void => {
      if (handle !== undefined) video.cancelVideoFrameCallback?.(handle)
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    }
    handle = video.requestVideoFrameCallback?.((_now, metadata) => {
      cleanup()
      resolve({ mediaTime: metadata.mediaTime, width: metadata.width, height: metadata.height })
    })
    if (handle === undefined) {
      cleanup()
      reject(new Error('Decoded video-frame callbacks are not available in this browser.'))
      return
    }
    cancelDecoded = abort
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
  })
  void decoded.catch(() => undefined)
  // A paused seek alone does not reliably yield requestVideoFrameCallback in
  // Chromium. Register first, then briefly play the muted hidden element and
  // pause immediately after its first post-seek decoded frame.
  try {
    await awaitLocalMediaAction(() => video.play(), signal)
    return await decoded
  } catch (error) {
    cancelDecoded?.()
    throw error
  } finally {
    video.pause()
  }
}

function event(media: HTMLMediaElement, name: 'seeked', signal?: AbortSignal, begin?: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error(`Timed out while waiting for local media ${name}.`)) }, GIF_CAPTURE_TIMEOUT_MS)
    const complete = (): void => { cleanup(); resolve() }
    const fail = (): void => { cleanup(); reject(new Error('The browser could not seek the local video.')) }
    const abort = (): void => { cleanup(); reject(abortError()) }
    const cleanup = (): void => {
      clearTimeout(timer)
      media.removeEventListener('seeked', complete)
      media.removeEventListener('error', fail)
      signal?.removeEventListener('abort', abort)
    }
    media.addEventListener('seeked', complete, { once: true })
    media.addEventListener('error', fail, { once: true })
    signal?.addEventListener('abort', abort, { once: true })
    try {
      begin?.()
    } catch (error) {
      cleanup()
      reject(error)
      return
    }
    if (signal?.aborted) abort()
  })
}

function gifLzw(indices: Uint8Array): Uint8Array {
  const clear = 256
  const end = 257
  let codeSize = 9
  let nextCode = 258
  const dictionary = new Map<string, number>()
  const output: number[] = []
  let accumulator = 0
  let bits = 0
  const write = (code: number): void => {
    accumulator |= code << bits
    bits += codeSize
    while (bits >= 8) {
      output.push(accumulator & 0xff)
      accumulator >>>= 8
      bits -= 8
    }
  }
  const reset = (): void => {
    dictionary.clear()
    codeSize = 9
    nextCode = 258
  }
  write(clear)
  let phrase = String.fromCharCode(indices[0])
  for (let index = 1; index < indices.length; index += 1) {
    const character = String.fromCharCode(indices[index])
    const combined = phrase + character
    const known = dictionary.get(combined)
    if (known !== undefined) {
      phrase = combined
      continue
    }
    write(phrase.length === 1 ? phrase.charCodeAt(0) : dictionary.get(phrase) ?? 0)
    if (nextCode < 4096) {
      dictionary.set(combined, nextCode)
      nextCode += 1
      // The encoder adds a phrase immediately after emitting its predecessor,
      // while a GIF decoder adds that phrase only after it reads the *next*
      // code. Advance the width one emitted code later than the raw table
      // threshold; doing it at `=== 1 << codeSize` corrupts dense frames.
      if (nextCode === (1 << codeSize) + 1 && codeSize < 12) codeSize += 1
    } else {
      write(clear)
      reset()
    }
    phrase = character
  }
  write(phrase.length === 1 ? phrase.charCodeAt(0) : dictionary.get(phrase) ?? 0)
  write(end)
  if (bits > 0) output.push(accumulator & 0xff)
  return Uint8Array.from(output)
}

function toGifSubBlocks(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const blocks = Math.ceil(bytes.length / 255)
  const result = new Uint8Array(bytes.length + blocks + 1)
  let source = 0
  let target = 0
  while (source < bytes.length) {
    const length = Math.min(255, bytes.length - source)
    result[target] = length
    target += 1
    result.set(bytes.subarray(source, source + length), target)
    source += length
    target += length
  }
  result[target] = 0
  return result
}

/** Blob copies its parts, so the temporary finished byte buffer is wiped immediately. */
export function finishGifBlob(bytes: Uint8Array<ArrayBuffer>): Blob {
  try {
    return new Blob([bytes.buffer], { type: 'image/gif' })
  } finally {
    bytes.fill(0)
  }
}

function readGifExtension(bytes: Uint8Array, index: number): { label: number, delayCentiseconds: number, looped: boolean, next: number } {
  if (index + 2 > bytes.length || bytes[index] !== 0x21) throw new RangeError('GIF extension is truncated.')
  const label = bytes[index + 1]
  let cursor = index + 2
  let delayCentiseconds = 0
  let looped = false
  if (label === 0xf9) {
    if (cursor + 6 > bytes.length || bytes[cursor] !== 4 || bytes[cursor + 5] !== 0) throw new RangeError('GIF graphic control extension is invalid.')
    delayCentiseconds = bytes[cursor + 2] | bytes[cursor + 3] << 8
    return { label, delayCentiseconds, looped, next: cursor + 6 }
  }
  if (label === 0xff) {
    const applicationLength = bytes[cursor]
    if (cursor + 1 + applicationLength > bytes.length) throw new RangeError('GIF application extension is truncated.')
    looped = applicationLength === 11 && ascii(bytes, cursor + 1, 11) === 'NETSCAPE2.0'
    cursor += 1 + applicationLength
  }
  return { label, delayCentiseconds, looped, next: skipSubBlocks(bytes, cursor) }
}

function skipSubBlocks(bytes: Uint8Array, index: number): number {
  if (index >= bytes.length) throw new RangeError('GIF data is truncated.')
  while (index < bytes.length) {
    const length = bytes[index]
    index += 1
    if (length === 0) return index
    if (index + length > bytes.length) throw new RangeError('GIF data is truncated.')
    index += length
  }
  throw new RangeError('GIF data is truncated.')
}

function sumGifDelays(delays: readonly number[]): number {
  let total = 0
  for (const delay of delays) {
    if (!Number.isSafeInteger(delay) || delay < 0 || !Number.isSafeInteger(total + delay)) throw new RangeError('GIF timing is invalid.')
    total += delay
  }
  return total
}

function imageDecoderConstructor(): BrowserImageDecoderConstructor | undefined {
  return (globalThis as unknown as { ImageDecoder?: BrowserImageDecoderConstructor }).ImageDecoder
}

function littleEndian16(value: number): [number, number] {
  return [value & 0xff, value >>> 8 & 0xff]
}

function encodeAscii(value: string): number[] {
  return Array.from(value, (character) => character.charCodeAt(0))
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length))
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw abortError()
}

function abortError(): DOMException {
  return new DOMException('Local processing was cancelled.', 'AbortError')
}
