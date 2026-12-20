/**
 * Instant (non-real-time) browser-local audio engine and waveform helpers.
 *
 * Uses OfflineAudioContext for decoding and DSP (trim, dB gain, fade in/out,
 * peak normalization), existing first-party `wavBlob` for 16-bit PCM WAV,
 * `encodeAudioBufferToM4a` (WebCodecs) for M4A where supported, and
 * `demuxMp4` + `mp4-muxer` for instant lossless AAC-in-M4A extraction from
 * MP4/MOV video containers.
 */
import {
  WAV_HEADER_BYTES,
  loadLocalAudio,
  verifyLocalWavResult,
  wavBlob,
  type LoadedLocalMedia,
} from './local-media'
import {
  LOCAL_AUDIO_MAX_CHANNELS,
  LOCAL_AUDIO_MAX_DECODED_BYTES,
  LOCAL_AUDIO_MAX_DURATION_SECONDS,
  LOCAL_AUDIO_MAX_INPUT_BYTES,
  LOCAL_AUDIO_MAX_OUTPUT_BYTES,
  LOCAL_AUDIO_MAX_SAMPLE_RATE,
  assertLocalAudioMetadata,
  type LocalAudioMetadata,
} from './local-media-policy'
import {
  demuxMp4,
  encodeAudioBufferToM4a,
  isLikelyMp4,
  mp4MuxerAudioCodec,
  sampleTime,
} from './webcodecs-media'

export const NORMALIZE_TARGET_DB = -1
export const NORMALIZE_TARGET_PEAK = dbToLinear(NORMALIZE_TARGET_DB)
const MICROSECONDS = 1_000_000

type OfflineAudioContextCtor = typeof OfflineAudioContext

function offlineAudioContextConstructor(): OfflineAudioContextCtor | undefined {
  const scope = globalThis as unknown as {
    OfflineAudioContext?: OfflineAudioContextCtor
    webkitOfflineAudioContext?: OfflineAudioContextCtor
  }
  return scope.OfflineAudioContext ?? scope.webkitOfflineAudioContext
}

/** Capability check requiring only OfflineAudioContext (no ScriptProcessor, no captureStream). */
export function instantAudioCapabilities(): { supported: boolean, reason?: string } {
  if (!offlineAudioContextConstructor()) {
    return { supported: false, reason: 'Offline audio processing is not available in this browser.' }
  }
  return { supported: true }
}

/** Checks whether WebCodecs AudioEncoder can encode M4A (AAC or Opus in MP4). */
export async function supportsM4aEncoding(): Promise<boolean> {
  if (typeof globalThis.AudioEncoder !== 'function' || typeof globalThis.AudioData !== 'function') return false
  const candidates: AudioEncoderConfig[] = [
    { codec: 'mp4a.40.2', numberOfChannels: 2, sampleRate: 48_000, bitrate: 160_000 },
    { codec: 'mp4a.40.2', numberOfChannels: 2, sampleRate: 44_100, bitrate: 160_000 },
    { codec: 'opus', numberOfChannels: 2, sampleRate: 48_000, bitrate: 160_000 },
  ]
  for (const config of candidates) {
    const support = await AudioEncoder.isConfigSupported(config).catch(() => ({ supported: false }))
    if (support.supported) return true
  }
  return false
}

// ------------------------------------------------------------------ pure DSP

export function dbToLinear(db: number): number {
  if (!Number.isFinite(db)) throw new RangeError('Invalid gain value.')
  return Math.pow(10, db / 20)
}

/**
 * Resolves fade-in and fade-out lengths so their sum never exceeds clip duration.
 * When `fadeIn + fadeOut > duration`, both are scaled proportionally so they meet cleanly.
 */
export function resolveFadeDurations(duration: number, fadeIn: number, fadeOut: number): { fadeIn: number, fadeOut: number } {
  if (!Number.isFinite(duration) || duration <= 0) throw new RangeError('Invalid clip duration.')
  if (!Number.isFinite(fadeIn) || fadeIn < 0 || !Number.isFinite(fadeOut) || fadeOut < 0) {
    throw new RangeError('Fade durations must be non-negative.')
  }
  const total = fadeIn + fadeOut
  if (total <= duration || total === 0) return { fadeIn, fadeOut }
  const scale = duration / total
  return { fadeIn: fadeIn * scale, fadeOut: fadeOut * scale }
}

/** Computes the linear fade multiplier in [0, 1] at `time` within `[0, duration]`. */
export function fadeEnvelopeGain(time: number, duration: number, fadeIn: number, fadeOut: number): number {
  const { fadeIn: fin, fadeOut: fout } = resolveFadeDurations(duration, fadeIn, fadeOut)
  let gain = 1
  if (fin > 0 && time < fin) gain = Math.min(gain, Math.max(0, time / fin))
  if (fout > 0 && time > duration - fout) gain = Math.min(gain, Math.max(0, (duration - time) / fout))
  return gain
}

/** Applies dB gain and linear fade-in / fade-out in-place to mono/multi-channel PCM. */
export function applyGainAndFades(
  channels: readonly Float32Array[],
  sampleRate: number,
  options: { gainDb: number, fadeIn: number, fadeOut: number },
): void {
  if (!channels.length) return
  const length = channels[0].length
  if (!length) return
  const duration = length / sampleRate
  const baseGain = dbToLinear(options.gainDb)
  const { fadeIn, fadeOut } = resolveFadeDurations(duration, options.fadeIn, options.fadeOut)
  const fadeInSamples = Math.round(fadeIn * sampleRate)
  const fadeOutSamples = Math.round(fadeOut * sampleRate)
  const fadeOutStart = length - fadeOutSamples
  for (let i = 0; i < length; i += 1) {
    let factor = baseGain
    if (fadeInSamples > 0 && i < fadeInSamples) factor *= i / fadeInSamples
    if (fadeOutSamples > 0 && i >= fadeOutStart) factor *= (length - i) / fadeOutSamples
    for (let ch = 0; ch < channels.length; ch += 1) {
      channels[ch][i] *= factor
    }
  }
}

/** Finds peak absolute amplitude across all channels and optionally normalizes to target dBFS. */
export function normalizeFloatChannels(
  channels: readonly Float32Array[],
  targetDb = NORMALIZE_TARGET_DB,
): { peak: number, normalized: boolean } {
  let peak = 0
  for (const data of channels) {
    for (let i = 0; i < data.length; i += 1) {
      const abs = Math.abs(data[i])
      if (Number.isFinite(abs) && abs > peak) peak = abs
    }
  }
  if (peak <= 0) return { peak: 0, normalized: false }
  const target = dbToLinear(targetDb)
  const scale = target / peak
  for (const data of channels) {
    for (let i = 0; i < data.length; i += 1) {
      data[i] = clampSample(data[i] * scale)
    }
  }
  return { peak, normalized: true }
}

export function clampFloatChannels(channels: readonly Float32Array[]): void {
  for (const data of channels) {
    for (let i = 0; i < data.length; i += 1) {
      data[i] = clampSample(data[i])
    }
  }
}

function clampSample(value: number): number {
  if (!Number.isFinite(value)) return 0
  return value < -1 ? -1 : value > 1 ? 1 : value
}

/** Converts multi-channel float PCM to a first-party 16-bit PCM WAV Blob and wipes temporary Int16 buffer. */
export function floatChannelsToWavBlob(channels: readonly Float32Array[], sampleRate: number): Blob {
  const count = channels.length
  if (count < 1 || count > LOCAL_AUDIO_MAX_CHANNELS) throw new RangeError('Invalid audio channel count.')
  const frames = channels[0].length
  if (frames < 1) throw new RangeError('Audio clip is empty.')
  const pcmBytes = frames * count * 2
  if (pcmBytes > LOCAL_AUDIO_MAX_OUTPUT_BYTES - WAV_HEADER_BYTES) {
    throw new RangeError('The decoded audio exceeds the local WAV output limit.')
  }
  const interleaved = new Int16Array(frames * count)
  try {
    for (let i = 0; i < frames; i += 1) {
      for (let ch = 0; ch < count; ch += 1) {
        const s = clampSample(channels[ch][i])
        interleaved[i * count + ch] = s < 0 ? Math.max(-32768, Math.round(s * 32768)) : Math.min(32767, Math.round(s * 32767))
      }
    }
    return wavBlob([interleaved], count, sampleRate)
  } finally {
    interleaved.fill(0)
  }
}

export function audioBufferToWavBlob(buffer: AudioBuffer): Blob {
  const count = Math.min(LOCAL_AUDIO_MAX_CHANNELS, Math.max(1, buffer.numberOfChannels))
  const channels = Array.from({ length: count }, (_, index) => buffer.getChannelData(index))
  return floatChannelsToWavBlob(channels, Math.round(buffer.sampleRate))
}

// ------------------------------------------------------------------ waveform

/** Computes peak amplitudes in [0, 1] per visual bucket across all channels. */
export function computeWaveformPeaks(channels: readonly Float32Array[], bucketCount: number): Float32Array {
  const buckets = Math.max(1, Math.floor(bucketCount))
  const peaks = new Float32Array(buckets)
  if (!channels.length || !channels[0].length) return peaks
  const totalSamples = channels[0].length
  for (let b = 0; b < buckets; b += 1) {
    const start = Math.floor((b * totalSamples) / buckets)
    const end = Math.max(start + 1, Math.floor(((b + 1) * totalSamples) / buckets))
    // Stride large buckets to stay instantaneous on 5-minute 48kHz audio.
    const stride = Math.max(1, Math.floor((end - start) / 256))
    let peak = 0
    for (let ch = 0; ch < channels.length; ch += 1) {
      const data = channels[ch]
      for (let i = start; i < end; i += stride) {
        const abs = Math.abs(data[i])
        if (abs > peak) peak = abs
      }
    }
    peaks[b] = Math.min(1, peak)
  }
  return peaks
}

/** Draws a waveform canvas with the selected [startFrac, endFrac] range highlighted. */
export function drawWaveform(
  canvas: HTMLCanvasElement,
  peaks: Float32Array,
  selection: { startFrac: number, endFrac: number, playheadFrac?: number },
): void {
  const context = canvas.getContext('2d')
  if (!context) return
  const width = canvas.width
  const height = canvas.height
  const startFrac = Math.max(0, Math.min(1, selection.startFrac))
  const endFrac = Math.max(startFrac, Math.min(1, selection.endFrac))
  const midY = height / 2

  context.clearRect(0, 0, width, height)
  context.fillStyle = '#14161a'
  context.fillRect(0, 0, width, height)

  const selX = startFrac * width
  const selW = Math.max(2, (endFrac - startFrac) * width)
  context.fillStyle = 'rgba(79, 140, 255, 0.16)'
  context.fillRect(selX, 0, selW, height)

  // Center baseline
  context.fillStyle = 'rgba(255, 255, 255, 0.12)'
  context.fillRect(0, midY - 0.5, width, 1)

  const barCount = peaks.length
  const step = width / barCount
  const barWidth = Math.max(1, step - 1)
  for (let i = 0; i < barCount; i += 1) {
    const frac = (i + 0.5) / barCount
    const inRange = frac >= startFrac && frac <= endFrac
    const barHeight = Math.max(2, peaks[i] * (height - 16))
    context.fillStyle = inRange ? '#4f8cff' : 'rgba(255, 255, 255, 0.28)'
    context.fillRect(i * step, midY - barHeight / 2, barWidth, barHeight)
  }

  // Range handles
  context.fillStyle = '#79a8ff'
  context.fillRect(Math.max(0, selX - 1), 0, 2, height)
  context.fillRect(Math.min(width - 2, selX + selW - 1), 0, 2, height)

  // Optional playhead
  if (selection.playheadFrac !== undefined && Number.isFinite(selection.playheadFrac)) {
    const px = Math.max(0, Math.min(width - 2, selection.playheadFrac * width))
    context.fillStyle = '#ffffff'
    context.fillRect(px, 0, 2, height)
  }
}

// ------------------------------------------------------------ instant engine

export interface OfflineAudioProcessOptions {
  start: number
  end: number
  gainDb: number
  fadeIn: number
  fadeOut: number
  normalize: boolean
  format: 'wav' | 'm4a'
  bitrate?: number
  signal?: AbortSignal
  onProgress?: (progress: number) => void
}

export interface OfflineAudioProcessResult {
  blob: Blob
  format: 'wav' | 'm4a'
  codec?: 'aac' | 'opus'
  fellBackToWav: boolean
  duration: number
  channels: number
  sampleRate: number
  normalized: boolean
}

export async function decodeFileToAudioBuffer(
  file: File,
  signal?: AbortSignal,
  maxInputBytes = LOCAL_AUDIO_MAX_INPUT_BYTES,
): Promise<AudioBuffer> {
  throwIfAborted(signal)
  if (file.size > maxInputBytes) {
    throw new RangeError('The selected file exceeds the local raw input limit.')
  }
  const Ctor = offlineAudioContextConstructor()
  if (!Ctor) throw new Error('Offline audio decoding is not available in this browser.')
  const raw = await file.arrayBuffer()
  throwIfAborted(signal)
  const decoderContext = new Ctor(1, 1, 44_100)
  const decoded = await decoderContext.decodeAudioData(raw)
  throwIfAborted(signal)
  if (!Number.isFinite(decoded.duration) || decoded.duration <= 0) {
    throw new RangeError('Decoded audio has no valid duration.')
  }
  if (decoded.duration > LOCAL_AUDIO_MAX_DURATION_SECONDS) {
    throw new RangeError('Audio duration exceeds the local limit.')
  }
  return decoded
}

/**
 * Renders trimmed audio through OfflineAudioContext with dB gain, fades, and
 * optional peak normalization, then encodes to WAV or M4A (with WAV fallback).
 */
export async function processAudioInstant(
  file: File,
  options: OfflineAudioProcessOptions,
  cachedBuffer?: AudioBuffer | null,
  maxInputBytes = LOCAL_AUDIO_MAX_INPUT_BYTES,
): Promise<OfflineAudioProcessResult> {
  throwIfAborted(options.signal)
  options.onProgress?.(0.1)
  const source = cachedBuffer ?? await decodeFileToAudioBuffer(file, options.signal, maxInputBytes)
  throwIfAborted(options.signal)
  options.onProgress?.(0.35)

  const clipDuration = options.end - options.start
  if (!Number.isFinite(clipDuration) || clipDuration <= 0 || clipDuration > LOCAL_AUDIO_MAX_DURATION_SECONDS) {
    throw new RangeError('Choose a valid local audio range.')
  }
  const channels = Math.min(LOCAL_AUDIO_MAX_CHANNELS, Math.max(1, source.numberOfChannels))
  const sampleRate = Math.min(LOCAL_AUDIO_MAX_SAMPLE_RATE, Math.max(8_000, Math.round(source.sampleRate)))
  const frameLength = Math.max(1, Math.round(clipDuration * sampleRate))
  const decodedBytes = frameLength * channels * 4
  if (decodedBytes > LOCAL_AUDIO_MAX_DECODED_BYTES) {
    throw new RangeError('The decoded audio exceeds the local audio memory envelope.')
  }
  assertLocalAudioMetadata({ duration: frameLength / sampleRate, channels, sampleRate, decodedBytes })

  const Ctor = offlineAudioContextConstructor()
  if (!Ctor) throw new Error('OfflineAudioContext is not available in this browser.')
  const offline = new Ctor(channels, frameLength, sampleRate)
  const bufferSource = offline.createBufferSource()
  bufferSource.buffer = source

  const gainNode = offline.createGain()
  const baseGain = dbToLinear(options.gainDb)
  const { fadeIn, fadeOut } = resolveFadeDurations(clipDuration, options.fadeIn, options.fadeOut)
  if (fadeIn > 0) {
    gainNode.gain.setValueAtTime(0, 0)
    gainNode.gain.linearRampToValueAtTime(baseGain, fadeIn)
  } else {
    gainNode.gain.setValueAtTime(baseGain, 0)
  }
  if (fadeOut > 0) {
    const outStart = Math.max(fadeIn, clipDuration - fadeOut)
    if (outStart > fadeIn) gainNode.gain.setValueAtTime(baseGain, outStart)
    gainNode.gain.linearRampToValueAtTime(0, clipDuration)
  }

  bufferSource.connect(gainNode)
  gainNode.connect(offline.destination)
  bufferSource.start(0, options.start, clipDuration)

  const rendered = await offline.startRendering()
  throwIfAborted(options.signal)
  options.onProgress?.(0.7)

  const channelData = Array.from({ length: channels }, (_, index) => rendered.getChannelData(index))
  let normalized = false
  if (options.normalize) {
    normalized = normalizeFloatChannels(channelData, NORMALIZE_TARGET_DB).normalized
  } else {
    clampFloatChannels(channelData)
  }

  const actualDuration = rendered.length / rendered.sampleRate
  if (options.format === 'm4a') {
    const encoded = await encodeAudioBufferToM4a(rendered, options.bitrate ?? 160_000, options.signal).catch(() => null)
    throwIfAborted(options.signal)
    if (encoded) {
      options.onProgress?.(1)
      return {
        blob: encoded.blob,
        format: 'm4a',
        codec: encoded.codec,
        fellBackToWav: false,
        duration: actualDuration,
        channels,
        sampleRate,
        normalized,
      }
    }
    // Fall back to WAV when M4A encoding is unavailable.
    const wav = floatChannelsToWavBlob(channelData, sampleRate)
    options.onProgress?.(1)
    return {
      blob: wav,
      format: 'wav',
      fellBackToWav: true,
      duration: actualDuration,
      channels,
      sampleRate,
      normalized,
    }
  }

  const wav = floatChannelsToWavBlob(channelData, sampleRate)
  options.onProgress?.(1)
  return {
    blob: wav,
    format: 'wav',
    fellBackToWav: false,
    duration: actualDuration,
    channels,
    sampleRate,
    normalized,
  }
}

// -------------------------------------------------- lossless MP4/MOV extract

export interface LosslessAudioExtractResult {
  blob: Blob
  duration: number
  channels: number
  sampleRate: number
  codec: 'aac'
}

export class MissingAudioTrackError extends Error {
  constructor() {
    super('The selected video does not contain an audio track.')
    this.name = 'MissingAudioTrackError'
  }
}

/**
 * Extracts raw AAC packets from an MP4/MOV container into an audio-only `.m4a`
 * without decoding or re-encoding. Returns `null` if the file is not MP4/MOV or
 * its audio track is not AAC. Throws `MissingAudioTrackError` when an MP4/MOV
 * container has no audio track at all.
 */
export async function extractLosslessMp4Audio(
  file: File,
  signal?: AbortSignal,
  onProgress?: (progress: number) => void,
): Promise<LosslessAudioExtractResult | null> {
  throwIfAborted(signal)
  if (!isLikelyMp4(file)) return null
  const demuxed = await demuxMp4(file, signal).catch(() => null)
  if (!demuxed) return null
  if (!demuxed.info.audioTracks.length || !demuxed.audio?.samples.length) {
    // mp4box classifies ALAC-in-MOV under otherTracks instead of audioTracks.
    const hasOtherAudio = (demuxed.info.otherTracks ?? []).some((t) => /^(?:alac|flac|lpcm|sowt|twos|mp4a|opus|ac-3|ec-3)/i.test(t.codec ?? ''))
    if (hasOtherAudio) return null
    throw new MissingAudioTrackError()
  }
  const track = demuxed.audio
  const audioInfo = track.info.audio
  if (!audioInfo) return null
  const muxerCodec = mp4MuxerAudioCodec(track.info.codec)
  if (muxerCodec !== 'aac') return null

  const { Muxer, ArrayBufferTarget } = await import('mp4-muxer')
  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    audio: {
      codec: 'aac',
      numberOfChannels: audioInfo.channel_count,
      sampleRate: audioInfo.sample_rate,
    },
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  })
  const meta: EncodedAudioChunkMetadata = {
    decoderConfig: {
      codec: track.info.codec,
      numberOfChannels: audioInfo.channel_count,
      sampleRate: audioInfo.sample_rate,
      description: track.description,
    },
  }
  const samples = track.samples
  const firstTime = sampleTime(samples[0])
  let totalDuration = 0
  let totalBytes = 0
  for (let i = 0; i < samples.length; i += 1) {
    throwIfAborted(signal)
    const sample = samples[i]
    totalBytes += sample.data.byteLength
    if (totalBytes > LOCAL_AUDIO_MAX_OUTPUT_BYTES) {
      throw new RangeError('The extracted audio exceeds the safe local output limit.')
    }
    const tsUs = Math.max(0, Math.round((sampleTime(sample) - firstTime) * MICROSECONDS))
    const durUs = Math.max(0, Math.round((sample.duration * MICROSECONDS) / sample.timescale))
    totalDuration += sample.duration / sample.timescale
    muxer.addAudioChunkRaw(sample.data, 'key', tsUs, durUs, i === 0 ? meta : undefined)
    if (i % 500 === 0) onProgress?.(0.1 + (i / samples.length) * 0.85)
  }
  muxer.finalize()
  onProgress?.(1)
  const blob = new Blob([muxer.target.buffer], { type: 'audio/mp4' })
  if (blob.size > LOCAL_AUDIO_MAX_OUTPUT_BYTES) {
    throw new RangeError('The extracted M4A exceeds the safe local output limit.')
  }
  return {
    blob,
    duration: totalDuration > 0 ? totalDuration : demuxed.info.duration / demuxed.info.timescale,
    channels: audioInfo.channel_count,
    sampleRate: audioInfo.sample_rate,
    codec: 'aac',
  }
}

// --------------------------------------------------------------- verification

export interface VerifiedAudioResult {
  duration: number
  channels?: number
  sampleRate?: number
}

/**
 * Verifies WAV via strict RIFF header + <audio> decode (`verifyLocalWavResult`),
 * and verifies M4A via bounded size + <audio> element duration check.
 */
export async function verifyLocalAudioResult(
  blob: Blob,
  expectedDuration: number,
  format: 'wav' | 'm4a',
  signal?: AbortSignal,
): Promise<VerifiedAudioResult> {
  if (format === 'wav') {
    const verified = await verifyLocalWavResult(blob, expectedDuration, signal)
    return { duration: verified.duration, channels: verified.channels, sampleRate: verified.sampleRate }
  }
  if (!Number.isFinite(expectedDuration) || expectedDuration <= 0) {
    throw new RangeError('Invalid expected audio duration.')
  }
  if (blob.size < 32 || blob.size > LOCAL_AUDIO_MAX_OUTPUT_BYTES) {
    throw new RangeError('Local M4A result exceeds its safe output limit.')
  }
  const host = document.createElement('div')
  host.hidden = true
  document.body.appendChild(host)
  let loaded: LoadedLocalMedia<HTMLAudioElement, LocalAudioMetadata> | undefined
  try {
    const file = new File([blob], 'local-result.m4a', { type: blob.type || 'audio/mp4' })
    loaded = await loadLocalAudio(file, host, LOCAL_AUDIO_MAX_OUTPUT_BYTES, signal)
    // AAC/Opus framing and encoder priming can shift reported duration slightly.
    const tolerance = Math.min(1, Math.max(0.15, expectedDuration * 0.05))
    if (Math.abs(loaded.metadata.duration - expectedDuration) > tolerance) {
      throw new Error('The local M4A result duration does not match the expected range.')
    }
    return { duration: loaded.metadata.duration }
  } finally {
    loaded?.dispose()
    host.remove()
  }
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new DOMException('Local processing was cancelled.', 'AbortError')
}
