/**
 * Cross-browser, faster-than-real-time local video engine.
 *
 * MP4/MOV sources are demuxed with the pinned BSD-3-Clause mp4box.js, decoded
 * with WebCodecs `VideoDecoder`, optionally transformed on a canvas, encoded
 * with `VideoEncoder` and written with the pinned MIT `mp4-muxer` /
 * `webm-muxer`. Nothing is uploaded, no SharedArrayBuffer or dynamic code is
 * used, and the engine never plays the media in real time, so a five-minute
 * clip is processed as fast as the device's hardware codecs allow.
 *
 * Every entry point returns `null` when the source or browser cannot take the
 * WebCodecs path (e.g. a WebM source or a browser without WebCodecs). Callers
 * then fall back to the existing bounded real-time renderer.
 */
import type { Mp4BoxFile, Mp4BoxInfo, Mp4BoxSample, Mp4BoxTrackInfo } from 'mp4box'

export type WebCodecsContainer = '.mp4' | '.webm'

export interface DemuxedTrack {
  info: Mp4BoxTrackInfo
  samples: Mp4BoxSample[]
  description?: Uint8Array
}

export interface DemuxedMp4 {
  info: Mp4BoxInfo
  video?: DemuxedTrack
  audio?: DemuxedTrack
  /** Clockwise display rotation from the track header matrix. */
  rotation: 0 | 90 | 180 | 270
}

export interface DrawSourceContext {
  context: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D
  /** Display-oriented frame (rotation already applied). */
  source: CanvasImageSource
  sourceWidth: number
  sourceHeight: number
  width: number
  height: number
}

export interface WebCodecsTranscodeOptions {
  start: number
  end: number
  outputWidth: number
  outputHeight: number
  includeAudio: boolean
  preferredExtension?: WebCodecsContainer
  videoBitsPerSecond?: number
  audioBitsPerSecond?: number
  /** Maximum output frame rate; source frames above it are dropped evenly. */
  maxFrameRate?: number
  draw?: (input: DrawSourceContext) => void
  signal?: AbortSignal
  onProgress?: (progress: number, observedFrames: number) => void
}

export interface WebCodecsTranscodeResult {
  blob: Blob
  mime: string
  extension: WebCodecsContainer
  width: number
  height: number
  duration: number
  observedFrames: number
  sourceAudioPresent: boolean
  includesAudio: boolean
  engine: 'webcodecs'
}

export interface DecodedFrameCallbackInput {
  /** Display-oriented frame drawn at the requested output size. */
  image: ImageData
  /** Presentation time relative to `start`, in seconds. */
  time: number
  index: number
}

const DEMUX_CHUNK_BYTES = 8 * 1024 * 1024
const MAX_QUEUE = 12
const MICROSECONDS = 1_000_000

// ---------------------------------------------------------------- support

export function webCodecsVideoSupported(): boolean {
  return typeof globalThis.VideoDecoder === 'function'
    && typeof globalThis.VideoEncoder === 'function'
    && typeof globalThis.VideoFrame === 'function'
    && typeof globalThis.EncodedVideoChunk === 'function'
}

export function webCodecsAudioSupported(): boolean {
  return typeof globalThis.AudioDecoder === 'function'
    && typeof globalThis.AudioEncoder === 'function'
    && typeof globalThis.AudioData === 'function'
}

export function isLikelyMp4(file: Pick<File, 'name' | 'type'>): boolean {
  return /^video\/(?:mp4|quicktime|x-m4v)$/i.test(file.type) || /\.(?:mp4|m4v|mov)$/i.test(file.name)
}

// ------------------------------------------------------------------ demux

/** Clockwise rotation from an ISO-BMFF 3×3 16.16 fixed-point matrix. */
export function rotationFromMatrix(matrix: ArrayLike<number> | undefined): 0 | 90 | 180 | 270 {
  if (!matrix || matrix.length < 5) return 0
  const a = matrix[0] / 65536
  const b = matrix[1] / 65536
  const degrees = Math.round((Math.atan2(b, a) * 180) / Math.PI)
  const normalized = ((degrees % 360) + 360) % 360
  if (normalized === 90 || normalized === 180 || normalized === 270) return normalized
  return 0
}

export async function demuxMp4(file: Blob, signal?: AbortSignal): Promise<DemuxedMp4 | null> {
  const MP4Box = await import('mp4box')
  const mp4: Mp4BoxFile = MP4Box.createFile()
  let info: Mp4BoxInfo | null = null
  let failed = false
  const samples = new Map<number, Mp4BoxSample[]>()
  mp4.onError = () => {
    failed = true
  }
  mp4.onReady = (ready) => {
    info = ready
    const wanted = [ready.videoTracks[0], ready.audioTracks[0]].filter((track): track is Mp4BoxTrackInfo => Boolean(track))
    for (const track of wanted) {
      samples.set(track.id, [])
      mp4.setExtractionOptions(track.id, null, { nbSamples: 500 })
    }
    mp4.start()
  }
  const editOffsets = new Map<number, number>()
  mp4.onSamples = (trackId, _user, batch) => {
    const target = samples.get(trackId)
    if (!target) return
    let shift = editOffsets.get(trackId)
    if (shift === undefined) {
      shift = editListShift(mp4, trackId, info?.timescale ?? 1, batch[0]?.timescale ?? 1)
      editOffsets.set(trackId, shift)
    }
    for (const sample of batch) {
      // Copy into a detached sample record: mp4box nulls `data` on the
      // original object when the sample is released below.
      const raw = sample.data as unknown
      const data = ArrayBuffer.isView(raw)
        ? new Uint8Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer)
        : new Uint8Array(raw as ArrayBuffer)
      target.push({
        number: sample.number,
        track_id: sample.track_id,
        timescale: sample.timescale,
        data,
        size: sample.size,
        duration: sample.duration,
        cts: sample.cts - shift,
        dts: sample.dts - shift,
        is_sync: sample.is_sync,
      })
    }
    const last = batch[batch.length - 1]
    if (last) mp4.releaseUsedSamples(trackId, last.number)
  }

  let offset = 0
  while (offset < file.size) {
    if (signal?.aborted) throw abortError()
    if (failed) return null
    const chunk = await file.slice(offset, offset + DEMUX_CHUNK_BYTES).arrayBuffer() as ArrayBuffer & { fileStart: number }
    chunk.fileStart = offset
    offset += chunk.byteLength
    mp4.appendBuffer(chunk)
    // Not an ISO-BMFF file: mp4box never finds a moov/ftyp; stop early.
    if (offset >= 64 * 1024 * 1024 && !info) {
      const header = new Uint8Array(await file.slice(4, 8).arrayBuffer())
      if (String.fromCharCode(...header) !== 'ftyp') return null
    }
  }
  mp4.flush()
  if (failed || !info) return null
  const ready = info as Mp4BoxInfo
  const videoInfo = ready.videoTracks[0]
  const audioInfo = ready.audioTracks[0]
  const demuxed: DemuxedMp4 = {
    info: ready,
    rotation: rotationFromMatrix(videoInfo?.matrix),
  }
  if (videoInfo) {
    demuxed.video = {
      info: videoInfo,
      samples: samples.get(videoInfo.id) ?? [],
      description: codecDescription(mp4, videoInfo.id, MP4Box.DataStream),
    }
  }
  if (audioInfo) {
    demuxed.audio = {
      info: audioInfo,
      samples: samples.get(audioInfo.id) ?? [],
      description: audioSpecificConfig(mp4, audioInfo.id),
    }
  }
  return demuxed
}

type DataStreamConstructor = typeof import('mp4box').DataStream

interface BoxLike { write(stream: unknown): void }
interface SampleEntryLike {
  avcC?: BoxLike
  hvcC?: BoxLike
  vpcC?: BoxLike
  av1C?: BoxLike
  esds?: { esd?: DescriptorLike }
  dOps?: BoxLike
}
interface DescriptorLike { tag?: number, data?: Uint8Array, descs?: DescriptorLike[] }

function sampleEntries(mp4: Mp4BoxFile, trackId: number): SampleEntryLike[] {
  const trak = mp4.getTrackById(trackId) as { mdia?: { minf?: { stbl?: { stsd?: { entries?: SampleEntryLike[] } } } } } | undefined
  return trak?.mdia?.minf?.stbl?.stsd?.entries ?? []
}

/**
 * Edit-list (elst) shift in track timescale units so that sample `cts`
 * values match the presentation timeline used by <video>.currentTime:
 * subtract the first non-empty edit's media_time and add a leading empty
 * edit (delay) if present.
 */
export function editListShift(mp4: Mp4BoxFile, trackId: number, movieTimescale: number, trackTimescale: number): number {
  const trak = mp4.getTrackById(trackId) as { edts?: { elst?: { entries?: { segment_duration: number, media_time: number }[] } } } | undefined
  const entries = trak?.edts?.elst?.entries ?? []
  let delay = 0
  for (const entry of entries) {
    if (entry.media_time === -1) {
      delay += (entry.segment_duration / Math.max(1, movieTimescale)) * trackTimescale
      continue
    }
    return Math.round(entry.media_time - delay)
  }
  return 0
}

function codecDescription(mp4: Mp4BoxFile, trackId: number, DataStream: DataStreamConstructor): Uint8Array | undefined {
  for (const entry of sampleEntries(mp4, trackId)) {
    const box = entry.avcC ?? entry.hvcC ?? entry.vpcC ?? entry.av1C
    if (!box) continue
    const stream = new DataStream(undefined, 0, DataStream.BIG_ENDIAN)
    box.write(stream)
    // Skip the 8-byte box header (size + fourcc).
    return new Uint8Array(stream.buffer, 8)
  }
  return undefined
}

function audioSpecificConfig(mp4: Mp4BoxFile, trackId: number): Uint8Array | undefined {
  for (const entry of sampleEntries(mp4, trackId)) {
    const found = findDescriptor(entry.esds?.esd, 5)
    if (found?.data?.byteLength) return new Uint8Array(found.data)
  }
  return undefined
}

function findDescriptor(node: DescriptorLike | undefined, tag: number, depth = 0): DescriptorLike | undefined {
  if (!node || depth > 6) return undefined
  if (node.tag === tag && node.data) return node
  for (const child of node.descs ?? []) {
    const found = findDescriptor(child, tag, depth + 1)
    if (found) return found
  }
  return undefined
}

// ------------------------------------------------------- sample selection

export function sampleTime(sample: Pick<Mp4BoxSample, 'cts' | 'timescale'>): number {
  return sample.cts / sample.timescale
}

/**
 * Indices [from, to) of video samples (decode order) that must be decoded to
 * present every frame in [start, end): from the last sync sample at/before
 * `start` up to the first sync sample after `end` (B-frame safe).
 */
export function videoSampleWindow(samples: readonly Pick<Mp4BoxSample, 'cts' | 'timescale' | 'is_sync'>[], start: number, end: number): [number, number] {
  if (!samples.length) return [0, 0]
  let from = 0
  for (let index = 0; index < samples.length; index += 1) {
    if (samples[index].is_sync && sampleTime(samples[index]) <= start + 1e-6) from = index
  }
  let to = samples.length
  for (let index = from + 1; index < samples.length; index += 1) {
    if (samples[index].is_sync && sampleTime(samples[index]) >= end) {
      to = index
      break
    }
  }
  return [from, to]
}

/** Keyframe-aligned lossless cut: nearest sync sample at/before `start`. */
export function losslessCutWindow(samples: readonly Pick<Mp4BoxSample, 'cts' | 'timescale' | 'is_sync' | 'duration'>[], start: number, end: number): { from: number, to: number, actualStart: number, actualEnd: number } | null {
  if (!samples.length) return null
  let from = -1
  for (let index = 0; index < samples.length; index += 1) {
    if (samples[index].is_sync && sampleTime(samples[index]) <= start + 1e-6) from = index
  }
  if (from < 0) from = samples.findIndex((sample) => sample.is_sync)
  if (from < 0) return null
  let to = samples.length
  // Presentation order may differ (B-frames); stop only at a sync sample at/after `end`.
  for (let index = from + 1; index < samples.length; index += 1) {
    if (samples[index].is_sync && sampleTime(samples[index]) >= end) {
      to = index
      break
    }
  }
  while (to > from + 1 && sampleTime(samples[to - 1]) >= end) to -= 1
  // Presentation order may differ (B-frames); include every sample whose cts is < end.
  let maxEnd = 0
  for (let index = from; index < to; index += 1) {
    const sample = samples[index]
    maxEnd = Math.max(maxEnd, (sample.cts + sample.duration) / sample.timescale)
  }
  return { from, to, actualStart: sampleTime(samples[from]), actualEnd: Math.min(maxEnd, end) }
}

// ----------------------------------------------------------- codec choice

export interface VideoEncoderChoice {
  container: WebCodecsContainer
  config: VideoEncoderConfig
  muxerCodec: 'avc' | 'vp9' | 'av1' | 'V_VP8' | 'V_VP9' | 'V_AV1'
}

export function avcCodecString(width: number, height: number): string {
  const pixels = width * height
  // High profile; level 4.0 (≤1080p), 5.1 (≤4K), 5.2 above.
  if (pixels <= 2_228_224) return 'avc1.640028'
  if (pixels <= 8_912_896) return 'avc1.640033'
  return 'avc1.640034'
}

export async function chooseVideoEncoder(width: number, height: number, bitrate: number, framerate: number, preferred?: WebCodecsContainer): Promise<VideoEncoderChoice | null> {
  const base = { width, height, bitrate: Math.max(100_000, Math.round(bitrate)), framerate: Math.max(1, Math.min(120, framerate)) }
  const mp4: VideoEncoderChoice[] = [
    { container: '.mp4', muxerCodec: 'avc', config: { ...base, codec: avcCodecString(width, height), avc: { format: 'avc' } } as VideoEncoderConfig },
    { container: '.mp4', muxerCodec: 'avc', config: { ...base, codec: 'avc1.4d0028', avc: { format: 'avc' } } as VideoEncoderConfig },
    { container: '.mp4', muxerCodec: 'avc', config: { ...base, codec: 'avc1.42e028', avc: { format: 'avc' } } as VideoEncoderConfig },
    { container: '.mp4', muxerCodec: 'vp9', config: { ...base, codec: 'vp09.00.40.08' } },
  ]
  const webm: VideoEncoderChoice[] = [
    { container: '.webm', muxerCodec: 'V_VP9', config: { ...base, codec: 'vp09.00.40.08' } },
    { container: '.webm', muxerCodec: 'V_VP8', config: { ...base, codec: 'vp8' } },
  ]
  const order = preferred === '.webm' ? webm : preferred === '.mp4' ? mp4 : [...mp4, ...webm]
  for (const choice of order) {
    for (const acceleration of ['prefer-hardware', 'no-preference'] as const) {
      const config: VideoEncoderConfig = { ...choice.config, hardwareAcceleration: acceleration, latencyMode: 'quality' }
      try {
        const support = await VideoEncoder.isConfigSupported(config)
        if (support.supported) return { ...choice, config }
      } catch {
        // try the next candidate
      }
    }
  }
  return null
}

// --------------------------------------------------------------- drawing

function createSurface(width: number, height: number): { canvas: OffscreenCanvas | HTMLCanvasElement, context: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D } {
  if (typeof OffscreenCanvas === 'function') {
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d', { alpha: false, willReadFrequently: false })
    if (context) return { canvas, context }
  }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) throw new Error('Local canvas is not available.')
  return { canvas, context }
}

/** Default draw: scale the oriented source to cover the output exactly (aspect already planned). */
export function drawContain({ context, source, sourceWidth, sourceHeight, width, height }: DrawSourceContext): void {
  const scale = Math.min(width / sourceWidth, height / sourceHeight)
  const drawWidth = sourceWidth * scale
  const drawHeight = sourceHeight * scale
  context.fillStyle = '#000'
  context.fillRect(0, 0, width, height)
  context.drawImage(source, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight)
}

/** Social formats: fill (center-crop) or fit (letterbox). */
export function drawSocial(input: DrawSourceContext, mode: 'fill' | 'fit', focus?: { x: number, y: number }): void {
  if (mode === 'fit') {
    drawContain(input)
    return
  }
  const { context, source, sourceWidth, sourceHeight, width, height } = input
  const scale = Math.max(width / sourceWidth, height / sourceHeight)
  const cropWidth = width / scale
  const cropHeight = height / scale
  const fx = focus ? Math.min(1, Math.max(0, focus.x)) : 0.5
  const fy = focus ? Math.min(1, Math.max(0, focus.y)) : 0.5
  const sx = (sourceWidth - cropWidth) * fx
  const sy = (sourceHeight - cropHeight) * fy
  context.drawImage(source, sx, sy, cropWidth, cropHeight, 0, 0, width, height)
}

function orientedSize(frame: VideoFrame, rotation: number): { width: number, height: number } {
  const width = frame.displayWidth
  const height = frame.displayHeight
  return rotation === 90 || rotation === 270 ? { width: height, height: width } : { width, height }
}

class Orienter {
  private surface: ReturnType<typeof createSurface> | null = null
  private readonly rotation: 0 | 90 | 180 | 270

  constructor(rotation: 0 | 90 | 180 | 270) {
    this.rotation = rotation
  }

  orient(frame: VideoFrame): { source: CanvasImageSource, width: number, height: number } {
    const size = orientedSize(frame, this.rotation)
    if (this.rotation === 0) return { source: frame, width: size.width, height: size.height }
    if (!this.surface || this.surface.canvas.width !== size.width || this.surface.canvas.height !== size.height) {
      this.surface = createSurface(size.width, size.height)
    }
    const { context } = this.surface
    context.save()
    context.translate(size.width / 2, size.height / 2)
    context.rotate((this.rotation * Math.PI) / 180)
    context.drawImage(frame, -frame.displayWidth / 2, -frame.displayHeight / 2, frame.displayWidth, frame.displayHeight)
    context.restore()
    return { source: this.surface.canvas, width: size.width, height: size.height }
  }
}

// ------------------------------------------------------------ transcoding

interface PendingAudioChunk {
  data: Uint8Array
  type: 'key' | 'delta'
  timestamp: number
  duration: number
}

interface PreparedAudio {
  codec: 'aac' | 'opus'
  numberOfChannels: number
  sampleRate: number
  chunks: PendingAudioChunk[]
  meta: EncodedAudioChunkMetadata
}

/**
 * Re-encode an MP4/MOV source with WebCodecs. Returns null when this source or
 * browser cannot use the WebCodecs path (caller falls back).
 */
export async function transcodeVideoWithWebCodecs(file: File, options: WebCodecsTranscodeOptions): Promise<WebCodecsTranscodeResult | null> {
  if (!webCodecsVideoSupported() || !isLikelyMp4(file)) return null
  const { signal } = options
  const demuxed = await demuxMp4(file, signal).catch(() => null)
  if (!demuxed?.video?.samples.length) return null
  const video = demuxed.video
  const decoderConfig = videoDecoderConfig(video)
  if (!(await isDecoderSupported(decoderConfig))) return null

  const [from, to] = videoSampleWindow(video.samples, options.start, options.end)
  const selected = video.samples.slice(from, to)
  if (!selected.length) return null
  const durationSeconds = Math.max(0.001, options.end - options.start)
  const sourceFps = estimateFrameRate(video)
  const targetFps = Math.min(sourceFps, options.maxFrameRate ?? sourceFps)
  const bitrate = options.videoBitsPerSecond ?? defaultBitrate(options.outputWidth, options.outputHeight, targetFps)
  const encoderChoice = await chooseVideoEncoder(options.outputWidth, options.outputHeight, bitrate, targetFps, options.preferredExtension)
  if (!encoderChoice) return null

  const sourceAudioPresent = Boolean(demuxed.audio?.samples.length)
  const audio = options.includeAudio && demuxed.audio && sourceAudioPresent
    ? await prepareAudio(demuxed.audio, encoderChoice.container, options.start, options.end, options.audioBitsPerSecond, signal).catch(() => null)
    : null
  if (signal?.aborted) throw abortError()

  const muxer = await createMuxer(encoderChoice, options.outputWidth, options.outputHeight, targetFps, audio)
  let audioCursor = 0
  const flushAudioUntil = (timestampUs: number): void => {
    if (!audio) return
    while (audioCursor < audio.chunks.length && audio.chunks[audioCursor].timestamp <= timestampUs) {
      const chunk = audio.chunks[audioCursor]
      muxer.addAudioChunkRaw(chunk.data, chunk.type, chunk.timestamp, chunk.duration, audioCursor === 0 ? audio.meta : undefined)
      audioCursor += 1
    }
  }

  let failure: unknown = null
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      try {
        flushAudioUntil(chunk.timestamp)
        muxer.addVideoChunk(chunk, meta)
      } catch (error) {
        failure ??= error
      }
    },
    error: (error) => {
      failure ??= error
    },
  })
  encoder.configure(encoderChoice.config)

  const surface = createSurface(options.outputWidth, options.outputHeight)
  const orienter = new Orienter(demuxed.rotation)
  const draw = options.draw ?? drawContain
  const startUs = options.start * MICROSECONDS
  const endUs = options.end * MICROSECONDS
  const frameIntervalUs = MICROSECONDS / targetFps
  const keyInterval = Math.max(1, Math.round(targetFps * 2))
  let nextOutputUs = startUs
  let framesOut = 0

  const decoder = new VideoDecoder({
    output: (frame) => {
      try {
        const timestamp = frame.timestamp
        if (failure || timestamp < startUs - 500 || timestamp >= endUs || timestamp + 1 < nextOutputUs - frameIntervalUs / 2) return
        nextOutputUs = Math.max(nextOutputUs + frameIntervalUs, timestamp + frameIntervalUs * 0.5)
        const oriented = orienter.orient(frame)
        draw({
          context: surface.context,
          source: oriented.source,
          sourceWidth: oriented.width,
          sourceHeight: oriented.height,
          width: options.outputWidth,
          height: options.outputHeight,
        })
        const outputFrame = new VideoFrame(surface.canvas, {
          timestamp: Math.max(0, Math.round(timestamp - startUs)),
          duration: Math.round(frameIntervalUs),
        })
        encoder.encode(outputFrame, { keyFrame: framesOut % keyInterval === 0 })
        outputFrame.close()
        framesOut += 1
        options.onProgress?.(Math.min(0.99, (timestamp - startUs) / (endUs - startUs)), framesOut)
      } catch (error) {
        failure ??= error
      } finally {
        frame.close()
      }
    },
    error: (error) => {
      failure ??= error
    },
  })
  decoder.configure(decoderConfig)

  try {
    for (const sample of selected) {
      if (signal?.aborted) throw abortError()
      if (failure) throw failure
      while (decoder.decodeQueueSize > MAX_QUEUE || encoder.encodeQueueSize > MAX_QUEUE) {
        await nextTask()
        if (signal?.aborted) throw abortError()
        if (failure) throw failure
      }
      decoder.decode(new EncodedVideoChunk({
        type: sample.is_sync ? 'key' : 'delta',
        timestamp: Math.round((sample.cts * MICROSECONDS) / sample.timescale),
        duration: Math.round((sample.duration * MICROSECONDS) / sample.timescale),
        data: sample.data,
      }))
    }
    await decoder.flush()
    await encoder.flush()
    if (failure) throw failure
    if (!framesOut) return null
    flushAudioUntil(Number.POSITIVE_INFINITY)
    muxer.finalize()
  } finally {
    if (decoder.state !== 'closed') decoder.close()
    if (encoder.state !== 'closed') encoder.close()
  }

  const buffer = muxer.target.buffer
  const mime = encoderChoice.container === '.mp4' ? 'video/mp4' : 'video/webm'
  options.onProgress?.(1, framesOut)
  return {
    blob: new Blob([buffer], { type: mime }),
    mime,
    extension: encoderChoice.container,
    width: options.outputWidth,
    height: options.outputHeight,
    duration: durationSeconds,
    observedFrames: framesOut,
    sourceAudioPresent,
    includesAudio: Boolean(audio?.chunks.length),
    engine: 'webcodecs',
  }
}

/**
 * Decode frames in [start, end) at `fps` and hand display-oriented RGBA
 * pixels at `width`×`height` to `onFrame` (e.g. for GIF encoding).
 * Returns null when the WebCodecs path is unavailable.
 */
export async function decodeVideoFrames(
  file: File,
  options: { start: number, end: number, fps: number, width: number, height: number, signal?: AbortSignal, draw?: (input: DrawSourceContext) => void, onProgress?: (progress: number, frames: number) => void },
  onFrame: (input: DecodedFrameCallbackInput) => void | Promise<void>,
): Promise<{ frames: number } | null> {
  if (typeof globalThis.VideoDecoder !== 'function' || !isLikelyMp4(file)) return null
  const demuxed = await demuxMp4(file, options.signal).catch(() => null)
  if (!demuxed?.video?.samples.length) return null
  const video = demuxed.video
  const decoderConfig = videoDecoderConfig(video)
  if (!(await isDecoderSupported(decoderConfig))) return null
  const [from, to] = videoSampleWindow(video.samples, options.start, options.end)
  const selected = video.samples.slice(from, to)
  const surface = createSurface(options.width, options.height)
  const readable = surface.context as CanvasRenderingContext2D
  const orienter = new Orienter(demuxed.rotation)
  const draw = options.draw ?? drawContain
  const startUs = options.start * MICROSECONDS
  const endUs = options.end * MICROSECONDS
  const intervalUs = MICROSECONDS / Math.max(1, options.fps)
  let nextUs = startUs
  let index = 0
  let failure: unknown = null
  const pending: DecodedFrameCallbackInput[] = []
  const decoder = new VideoDecoder({
    output: (frame) => {
      try {
        const timestamp = frame.timestamp
        if (timestamp < startUs - 500 || timestamp >= endUs || timestamp + 1 < nextUs - intervalUs / 2) return
        nextUs += intervalUs
        while (nextUs <= timestamp) nextUs += intervalUs
        const oriented = orienter.orient(frame)
        draw({ context: surface.context, source: oriented.source, sourceWidth: oriented.width, sourceHeight: oriented.height, width: options.width, height: options.height })
        pending.push({ image: readable.getImageData(0, 0, options.width, options.height), time: (timestamp - startUs) / MICROSECONDS, index })
        index += 1
        options.onProgress?.(Math.min(0.99, (timestamp - startUs) / (endUs - startUs)), index)
      } catch (error) {
        failure ??= error
      } finally {
        frame.close()
      }
    },
    error: (error) => {
      failure ??= error
    },
  })
  decoder.configure(decoderConfig)
  const drain = async (): Promise<void> => {
    while (pending.length) {
      const next = pending.shift()
      if (next) await onFrame(next)
    }
  }
  try {
    for (const sample of selected) {
      if (options.signal?.aborted) throw abortError()
      if (failure) throw failure
      while (decoder.decodeQueueSize > MAX_QUEUE) await nextTask()
      decoder.decode(new EncodedVideoChunk({
        type: sample.is_sync ? 'key' : 'delta',
        timestamp: Math.round((sample.cts * MICROSECONDS) / sample.timescale),
        duration: Math.round((sample.duration * MICROSECONDS) / sample.timescale),
        data: sample.data,
      }))
      await drain()
    }
    await decoder.flush()
    await drain()
    if (failure) throw failure
  } finally {
    if (decoder.state !== 'closed') decoder.close()
  }
  return index ? { frames: index } : null
}

// --------------------------------------------------- lossless operations

export interface LosslessMp4Result {
  blob: Blob
  removedAudioTracks: number
  actualStart: number
  actualEnd: number
  width: number
  height: number
}

/**
 * Packet-preserving MP4 remux: copies the encoded video samples (and, unless
 * `dropAudio`, AAC/Opus audio samples) into a fresh MP4 without re-encoding.
 * Works in every browser with no WebCodecs requirement. Optional keyframe-
 * aligned cut. Returns null for unsupported codecs/containers.
 */
export async function remuxMp4Lossless(file: File, options: { dropAudio: boolean, start?: number, end?: number, signal?: AbortSignal, onProgress?: (progress: number, frames: number) => void }): Promise<LosslessMp4Result | null> {
  if (!isLikelyMp4(file)) return null
  const demuxed = await demuxMp4(file, options.signal).catch(() => null)
  const video = demuxed?.video
  if (!demuxed || !video?.samples.length || !video.description) return null
  const muxerVideoCodec = mp4MuxerVideoCodec(video.info.codec)
  // mp4-muxer requires colorSpace for VP9 and hardcodes a stub av1C for AV1;
  // fall back to re-encoding for those codecs so output is never corrupt.
  if (!muxerVideoCodec || muxerVideoCodec === 'vp9' || muxerVideoCodec === 'av1') return null
  const start = options.start ?? 0
  const end = options.end ?? Number.POSITIVE_INFINITY
  const cut = losslessCutWindow(video.samples, start, end)
  if (!cut) return null
  const videoSamples = video.samples.slice(cut.from, cut.to)
  // mp4-muxer writes unsigned ctts v0; negative cts - dts wraps to ~2^32.
  if (videoSamples.some((sample) => sample.cts < sample.dts)) return null
  const audioTrack = demuxed.audio
  const audioCodec = audioTrack ? mp4MuxerAudioCodec(audioTrack.info.codec) : null
  const otherAudioCount = (demuxed.info.otherTracks ?? []).filter((t) => /^(?:alac|flac|lpcm|sowt|twos|mp4a|opus|ac-3|ec-3)/i.test(t.codec ?? '')).length
  const hasAnyAudio = Boolean(demuxed.info.audioTracks.length || otherAudioCount)
  const keepAudio = !options.dropAudio && audioTrack && audioCodec && audioTrack.info.audio && Boolean(audioTrack.description?.byteLength)
  // Never silently drop audio during a lossless cut; fall back to re-encoding instead.
  if (!options.dropAudio && hasAnyAudio && !keepAudio) return null
  const width = video.info.video?.width ?? video.info.track_width ?? 0
  const height = video.info.video?.height ?? video.info.track_height ?? 0
  if (!width || !height) return null

  const { Muxer, ArrayBufferTarget } = await import('mp4-muxer')
  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: muxerVideoCodec, width, height, rotation: demuxed.rotation },
    audio: keepAudio && audioTrack?.info.audio
      ? { codec: audioCodec, numberOfChannels: audioTrack.info.audio.channel_count, sampleRate: audioTrack.info.audio.sample_rate }
      : undefined,
    fastStart: 'in-memory',
    firstTimestampBehavior: 'cross-track-offset',
  })
  const minDtsUs = (videoSamples[0].dts * MICROSECONDS) / videoSamples[0].timescale
  const cutStartUs = Math.min(cut.actualStart * MICROSECONDS, minDtsUs)
  const videoMeta: EncodedVideoChunkMetadata = {
    decoderConfig: { codec: video.info.codec, codedWidth: width, codedHeight: height, description: video.description },
  }
  // Muxers want decode order with composition offsets.
  let index = 0
  for (const sample of videoSamples) {
    if (options.signal?.aborted) throw abortError()
    const dts = (sample.dts * MICROSECONDS) / sample.timescale - cutStartUs
    const cts = (sample.cts * MICROSECONDS) / sample.timescale - cutStartUs
    const roundedCts = Math.round(cts)
    const roundedOffset = Math.max(0, Math.round(cts - dts))
    muxer.addVideoChunkRaw(
      sample.data,
      sample.is_sync ? 'key' : 'delta',
      roundedCts,
      Math.round((sample.duration * MICROSECONDS) / sample.timescale),
      index === 0 ? videoMeta : undefined,
      roundedOffset,
    )
    index += 1
    if (index % 200 === 0) options.onProgress?.(index / videoSamples.length * 0.9, index)
  }
  if (keepAudio && audioTrack?.info.audio) {
    const meta: EncodedAudioChunkMetadata = {
      decoderConfig: {
        codec: audioTrack.info.codec,
        numberOfChannels: audioTrack.info.audio.channel_count,
        sampleRate: audioTrack.info.audio.sample_rate,
        description: audioTrack.description,
      },
    }
    let first = true
    for (const sample of audioTrack.samples) {
      const time = sampleTime(sample)
      if (time < cut.actualStart - 1e-6 || time >= cut.actualEnd) continue
      muxer.addAudioChunkRaw(
        sample.data,
        'key',
        Math.max(0, Math.round(time * MICROSECONDS - cutStartUs)),
        Math.round((sample.duration * MICROSECONDS) / sample.timescale),
        first ? meta : undefined,
      )
      first = false
    }
  }
  muxer.finalize()
  options.onProgress?.(1, index)
  return {
    blob: new Blob([muxer.target.buffer], { type: 'video/mp4' }),
    removedAudioTracks: options.dropAudio ? demuxed.info.audioTracks.length + otherAudioCount : 0,
    actualStart: cut.actualStart,
    actualEnd: Number.isFinite(cut.actualEnd) ? cut.actualEnd : demuxed.info.duration / demuxed.info.timescale,
    width: demuxed.rotation === 90 || demuxed.rotation === 270 ? height : width,
    height: demuxed.rotation === 90 || demuxed.rotation === 270 ? width : height,
  }
}

export function mp4MuxerVideoCodec(codec: string): 'avc' | 'hevc' | 'vp9' | 'av1' | null {
  if (/^avc[13]\./i.test(codec)) return 'avc'
  if (/^(?:hvc1|hev1)\./i.test(codec)) return 'hevc'
  if (/^vp09\./i.test(codec)) return 'vp9'
  if (/^av01\./i.test(codec)) return 'av1'
  return null
}

export function mp4MuxerAudioCodec(codec: string): 'aac' | 'opus' | null {
  if (/^mp4a\.40\./i.test(codec)) return 'aac'
  if (/^opus$/i.test(codec)) return 'opus'
  return null
}

// ----------------------------------------------------------------- audio

async function prepareAudio(track: DemuxedTrack, container: WebCodecsContainer, start: number, end: number, bitrate: number | undefined, signal?: AbortSignal): Promise<PreparedAudio | null> {
  const audioInfo = track.info.audio
  if (!audioInfo) return null
  const sourceCodec = mp4MuxerAudioCodec(track.info.codec)
  // MP4 output with AAC/Opus source: copy packets losslessly (no AudioEncoder needed) when description is present.
  if (container === '.mp4' && sourceCodec && track.description?.byteLength) {
    const chunks: PendingAudioChunk[] = []
    for (const sample of track.samples) {
      const time = sampleTime(sample)
      if (time < start - 1e-6 || time >= end) continue
      chunks.push({
        data: sample.data,
        type: 'key',
        timestamp: Math.max(0, Math.round((time - start) * MICROSECONDS)),
        duration: Math.round((sample.duration * MICROSECONDS) / sample.timescale),
      })
    }
    return {
      codec: sourceCodec,
      numberOfChannels: audioInfo.channel_count,
      sampleRate: audioInfo.sample_rate,
      chunks,
      meta: { decoderConfig: { codec: track.info.codec, numberOfChannels: audioInfo.channel_count, sampleRate: audioInfo.sample_rate, description: track.description } },
    }
  }
  if (!webCodecsAudioSupported()) return null
  const decoderConfig: AudioDecoderConfig = {
    codec: track.info.codec,
    numberOfChannels: audioInfo.channel_count,
    sampleRate: audioInfo.sample_rate,
    description: track.description,
  }
  if (!(await AudioDecoder.isConfigSupported(decoderConfig).catch(() => ({ supported: false }))).supported) return null
  const channels = Math.min(2, audioInfo.channel_count)
  const sampleRate = 48_000
  const candidates: { codec: 'aac' | 'opus', config: AudioEncoderConfig }[] = container === '.mp4'
    ? [
      { codec: 'aac', config: { codec: 'mp4a.40.2', numberOfChannels: channels, sampleRate: audioInfo.sample_rate, bitrate: bitrate ?? 160_000 } },
      { codec: 'opus', config: { codec: 'opus', numberOfChannels: channels, sampleRate, bitrate: bitrate ?? 128_000 } },
    ]
    : [{ codec: 'opus', config: { codec: 'opus', numberOfChannels: channels, sampleRate, bitrate: bitrate ?? 128_000 } }]
  let chosen: { codec: 'aac' | 'opus', config: AudioEncoderConfig } | null = null
  for (const candidate of candidates) {
    const support = await AudioEncoder.isConfigSupported(candidate.config).catch(() => ({ supported: false }))
    if (support.supported) {
      chosen = candidate
      break
    }
  }
  if (!chosen) return null
  const encoderConfig = chosen.config
  const pcm = await decodeAudioTrackToPcm(track, decoderConfig, start, end, signal)
  if (!pcm) return null
  const encoded = await encodePcm(pcm, encoderConfig, signal)
  if (!encoded) return null
  return { codec: chosen.codec, numberOfChannels: encoderConfig.numberOfChannels, sampleRate: encoderConfig.sampleRate, chunks: encoded.chunks, meta: encoded.meta }
}

export interface PcmAudio {
  sampleRate: number
  /** Planar float32 channels. */
  channels: Float32Array<ArrayBuffer>[]
}

async function decodeAudioTrackToPcm(track: DemuxedTrack, config: AudioDecoderConfig, start: number, end: number, signal?: AbortSignal): Promise<PcmAudio | null> {
  const parts: Float32Array<ArrayBuffer>[][] = []
  let sampleRate = config.sampleRate
  let failure: unknown = null
  const startUs = start * MICROSECONDS
  const endUs = end * MICROSECONDS
  const decoder = new AudioDecoder({
    output: (data) => {
      try {
        sampleRate = data.sampleRate
        const frameStartUs = data.timestamp
        const frameEndUs = frameStartUs + (data.numberOfFrames / data.sampleRate) * MICROSECONDS
        if (frameEndUs <= startUs || frameStartUs >= endUs) return
        const skip = Math.max(0, Math.round(((startUs - frameStartUs) / MICROSECONDS) * data.sampleRate))
        const keep = Math.min(data.numberOfFrames, Math.round(((endUs - frameStartUs) / MICROSECONDS) * data.sampleRate)) - skip
        if (keep <= 0) return
        const channels: Float32Array<ArrayBuffer>[] = []
        const count = Math.min(2, data.numberOfChannels)
        for (let channel = 0; channel < count; channel += 1) {
          const plane = new Float32Array(data.numberOfFrames)
          data.copyTo(plane, { planeIndex: channel, format: 'f32-planar' })
          channels.push(plane.slice(skip, skip + keep))
        }
        parts.push(channels)
      } catch (error) {
        failure ??= error
      } finally {
        data.close()
      }
    },
    error: (error) => {
      failure ??= error
    },
  })
  decoder.configure(config)
  try {
    for (const sample of track.samples) {
      if (signal?.aborted) throw abortError()
      if (failure) throw failure
      const time = sampleTime(sample)
      if (time + sample.duration / sample.timescale < start - 0.5 || time > end + 0.5) continue
      while (decoder.decodeQueueSize > 64) await nextTask()
      decoder.decode(new EncodedAudioChunk({
        type: 'key',
        timestamp: Math.round(time * MICROSECONDS),
        duration: Math.round((sample.duration * MICROSECONDS) / sample.timescale),
        data: sample.data,
      }))
    }
    await decoder.flush()
    if (failure) throw failure
  } finally {
    if (decoder.state !== 'closed') decoder.close()
  }
  if (!parts.length) return null
  const channelCount = Math.max(...parts.map((part) => part.length))
  const total = parts.reduce((sum, part) => sum + part[0].length, 0)
  const channels = Array.from({ length: channelCount }, () => new Float32Array(total))
  let offset = 0
  for (const part of parts) {
    for (let channel = 0; channel < channelCount; channel += 1) channels[channel].set(part[Math.min(channel, part.length - 1)], offset)
    offset += part[0].length
  }
  return { sampleRate, channels }
}

/** Encode planar float PCM with WebCodecs AudioEncoder (AAC or Opus). */
export async function encodePcm(pcm: PcmAudio, config: AudioEncoderConfig, signal?: AbortSignal): Promise<{ chunks: PendingAudioChunk[], meta: EncodedAudioChunkMetadata } | null> {
  const channelCount = config.numberOfChannels
  let source = pcm
  if (pcm.sampleRate !== config.sampleRate) source = await resamplePcm(pcm, config.sampleRate, channelCount)
  const chunks: PendingAudioChunk[] = []
  let meta: EncodedAudioChunkMetadata | undefined
  let failure: unknown = null
  const encoder = new AudioEncoder({
    output: (chunk, chunkMeta) => {
      const data = new Uint8Array(chunk.byteLength)
      chunk.copyTo(data)
      if (!meta && chunkMeta?.decoderConfig) meta = chunkMeta
      chunks.push({ data, type: chunk.type, timestamp: chunk.timestamp, duration: chunk.duration ?? 0 })
    },
    error: (error) => {
      failure ??= error
    },
  })
  encoder.configure(config)
  const frames = source.channels[0]?.length ?? 0
  const block = 4096
  try {
    for (let offset = 0; offset < frames; offset += block) {
      if (signal?.aborted) throw abortError()
      if (failure) throw failure
      const length = Math.min(block, frames - offset)
      const planar = new Float32Array(length * channelCount)
      for (let channel = 0; channel < channelCount; channel += 1) {
        const plane = source.channels[Math.min(channel, source.channels.length - 1)]
        planar.set(plane.subarray(offset, offset + length), channel * length)
      }
      const data = new AudioData({
        format: 'f32-planar',
        sampleRate: config.sampleRate,
        numberOfFrames: length,
        numberOfChannels: channelCount,
        timestamp: Math.round((offset / config.sampleRate) * MICROSECONDS),
        data: planar,
      })
      encoder.encode(data)
      data.close()
      while (encoder.encodeQueueSize > 32) await nextTask()
    }
    await encoder.flush()
    if (failure) throw failure
  } finally {
    if (encoder.state !== 'closed') encoder.close()
  }
  if (!chunks.length) return null
  return {
    chunks,
    meta: meta ?? { decoderConfig: { codec: config.codec, numberOfChannels: channelCount, sampleRate: config.sampleRate } },
  }
}

async function resamplePcm(pcm: PcmAudio, sampleRate: number, channelCount: number): Promise<PcmAudio> {
  const frames = pcm.channels[0].length
  const outputFrames = Math.max(1, Math.round((frames * sampleRate) / pcm.sampleRate))
  const offline = new OfflineAudioContext(channelCount, outputFrames, sampleRate)
  const buffer = offline.createBuffer(pcm.channels.length, frames, pcm.sampleRate)
  pcm.channels.forEach((channel, index) => buffer.copyToChannel(channel, index))
  const node = offline.createBufferSource()
  node.buffer = buffer
  node.connect(offline.destination)
  node.start()
  const rendered = await offline.startRendering()
  return {
    sampleRate,
    channels: Array.from({ length: rendered.numberOfChannels }, (_, index) => rendered.getChannelData(index)),
  }
}

/**
 * Encode an AudioBuffer (e.g. from OfflineAudioContext) as M4A (AAC, or Opus
 * in MP4 where AAC encoding is unavailable). Returns null if no encoder.
 */
export async function encodeAudioBufferToM4a(buffer: AudioBuffer, bitrate = 160_000, signal?: AbortSignal): Promise<{ blob: Blob, codec: 'aac' | 'opus' } | null> {
  if (typeof globalThis.AudioEncoder !== 'function' || typeof globalThis.AudioData !== 'function') return null
  const channels = Math.min(2, buffer.numberOfChannels)
  const candidates: { codec: 'aac' | 'opus', config: AudioEncoderConfig }[] = [
    { codec: 'aac', config: { codec: 'mp4a.40.2', numberOfChannels: channels, sampleRate: buffer.sampleRate, bitrate } },
    { codec: 'aac', config: { codec: 'mp4a.40.2', numberOfChannels: channels, sampleRate: 48_000, bitrate } },
    { codec: 'aac', config: { codec: 'mp4a.40.2', numberOfChannels: channels, sampleRate: 44_100, bitrate } },
    { codec: 'opus', config: { codec: 'opus', numberOfChannels: channels, sampleRate: 48_000, bitrate: Math.min(bitrate, 192_000) } },
  ]
  for (const candidate of candidates) {
    const support = await AudioEncoder.isConfigSupported(candidate.config).catch(() => ({ supported: false }))
    if (!support.supported) continue
    const pcm: PcmAudio = {
      sampleRate: buffer.sampleRate,
      channels: Array.from({ length: channels }, (_, index) => buffer.getChannelData(index)),
    }
    const encoded = await encodePcm(pcm, candidate.config, signal)
    if (!encoded) return null
    const { Muxer, ArrayBufferTarget } = await import('mp4-muxer')
    const muxer = new Muxer({
      target: new ArrayBufferTarget(),
      audio: { codec: candidate.codec, numberOfChannels: channels, sampleRate: candidate.config.sampleRate },
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    })
    encoded.chunks.forEach((chunk, index) => muxer.addAudioChunkRaw(chunk.data, chunk.type, chunk.timestamp, chunk.duration, index === 0 ? encoded.meta : undefined))
    muxer.finalize()
    return { blob: new Blob([muxer.target.buffer], { type: 'audio/mp4' }), codec: candidate.codec }
  }
  return null
}

// --------------------------------------------------------------- helpers

interface AnyMuxer {
  target: { buffer: ArrayBuffer }
  addVideoChunk(chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata): void
  addAudioChunkRaw(data: Uint8Array, type: 'key' | 'delta', timestamp: number, duration: number, meta?: EncodedAudioChunkMetadata): void
  finalize(): void
}

async function createMuxer(choice: VideoEncoderChoice, width: number, height: number, frameRate: number, audio: PreparedAudio | null): Promise<AnyMuxer> {
  if (choice.container === '.mp4') {
    const { Muxer, ArrayBufferTarget } = await import('mp4-muxer')
    // Omit rounded frameRate so mp4-muxer keeps its 57600 Hz timescale (accurate for 29.97/23.976/VFR).
    return new Muxer({
      target: new ArrayBufferTarget(),
      video: { codec: choice.muxerCodec as 'avc' | 'vp9' | 'av1', width, height },
      audio: audio ? { codec: audio.codec, numberOfChannels: audio.numberOfChannels, sampleRate: audio.sampleRate } : undefined,
      fastStart: 'in-memory',
      firstTimestampBehavior: 'cross-track-offset',
    }) as unknown as AnyMuxer
  }
  const { Muxer, ArrayBufferTarget } = await import('webm-muxer')
  const rawMuxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: choice.muxerCodec, width, height, frameRate: Math.round(frameRate) },
    audio: audio ? { codec: 'A_OPUS', numberOfChannels: audio.numberOfChannels, sampleRate: audio.sampleRate } : undefined,
    firstTimestampBehavior: 'offset',
  })
  return {
    target: rawMuxer.target,
    addVideoChunk: (chunk, meta) => rawMuxer.addVideoChunk(chunk, meta),
    // webm-muxer takes 4 args (data, type, timestamp, meta) — passing duration as arg 4 throws TypeError.
    addAudioChunkRaw: (data, type, timestamp, _duration, meta) => rawMuxer.addAudioChunkRaw(data, type, timestamp, meta),
    finalize: () => rawMuxer.finalize(),
  }
}

function videoDecoderConfig(track: DemuxedTrack): VideoDecoderConfig {
  const width = track.info.video?.width ?? track.info.track_width ?? 0
  const height = track.info.video?.height ?? track.info.track_height ?? 0
  return {
    codec: track.info.codec.startsWith('vp08') ? 'vp8' : track.info.codec,
    codedWidth: width,
    codedHeight: height,
    description: track.description,
    optimizeForLatency: false,
  }
}

async function isDecoderSupported(config: VideoDecoderConfig): Promise<boolean> {
  try {
    return Boolean((await VideoDecoder.isConfigSupported(config)).supported)
  } catch {
    return false
  }
}

export function estimateFrameRate(track: Pick<DemuxedTrack, 'samples' | 'info'>): number {
  const count = track.samples.length
  if (count < 2) return 30
  const first = track.samples[0]
  const last = track.samples[count - 1]
  const span = (Math.max(...track.samples.slice(-8).map((sample) => sample.cts + sample.duration)) - Math.min(first.cts, last.cts)) / first.timescale
  const fps = span > 0 ? count / span : 30
  if (!Number.isFinite(fps) || fps <= 0) return 30
  return Math.min(120, Math.max(1, Math.round(fps * 100) / 100))
}

export function defaultBitrate(width: number, height: number, fps: number): number {
  // ~0.1 bit per pixel per frame for H.264 high quality, bounded.
  return Math.round(Math.min(40_000_000, Math.max(500_000, width * height * fps * 0.1)))
}

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function abortError(): DOMException {
  return new DOMException('The operation was aborted.', 'AbortError')
}
