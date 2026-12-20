export const VOICE_SAMPLE_RATE = 16_000
export const VOICE_MAX_SECONDS = 5 * 60
export const VOICE_LONG_MAX_SECONDS = 30 * 60
export const VOICE_MAX_PCM_SAMPLES = VOICE_SAMPLE_RATE * VOICE_MAX_SECONDS
export const VOICE_MAX_PCM_BYTES = VOICE_MAX_PCM_SAMPLES * Float32Array.BYTES_PER_ELEMENT
export const VOICE_BYTES_PER_MEBIBYTE = 1024 * 1024
export const VOICE_BYTES_PER_GIBIBYTE = 1024 * VOICE_BYTES_PER_MEBIBYTE
// Browser decoders must materialize compressed input before Web Audio exposes
// PCM. Keep that path deliberately smaller than the streamed RIFF/WAV path.
export const VOICE_MAX_COMPRESSED_BYTES = 32 * VOICE_BYTES_PER_MEBIBYTE
// RIFF/WAV is parsed first and decoded incrementally. Its raw-byte envelope
// may therefore match the native 1 GiB catalog cap: duration, channels,
// sample rate and a 19.2 MB retained 16 kHz PCM envelope remain independent.
export const VOICE_MAX_WAV_BYTES = 1 * VOICE_BYTES_PER_GIBIBYTE
export const VOICE_MAX_WAV_HEADER_BYTES = 1 * VOICE_BYTES_PER_MEBIBYTE
export const VOICE_MAX_WAV_TRAILING_METADATA_BYTES = 1 * VOICE_BYTES_PER_MEBIBYTE
export const VOICE_MAX_COMPRESSED_MIB = VOICE_MAX_COMPRESSED_BYTES / VOICE_BYTES_PER_MEBIBYTE
export const VOICE_MAX_WAV_MIB = VOICE_MAX_WAV_BYTES / VOICE_BYTES_PER_MEBIBYTE
export const VOICE_MAX_WAV_GIB = VOICE_MAX_WAV_BYTES / VOICE_BYTES_PER_GIBIBYTE
// Blob streams normally deliver much smaller chunks, but never trust a custom
// or browser stream to do so. Oversized chunks are wiped and rejected rather
// than being joined into a retained input buffer.
export const VOICE_MAX_WAV_STREAM_CHUNK_BYTES = 256 * 1024
export const VOICE_WAV_FRAMES_PER_TURN = 16_384
export const VOICE_RESAMPLE_SAMPLES_PER_TURN = 16_384
export const VOICE_METADATA_TIMEOUT_MS = 15 * 1_000
export const VOICE_COMPRESSED_READ_TIMEOUT_MS = 30 * 1_000
export const VOICE_DECODE_TIMEOUT_MS = 90 * 1_000
export const VOICE_DECODER_CLOSE_TIMEOUT_MS = 3 * 1_000
export const VOICE_DECODED_DURATION_TOLERANCE_SECONDS = .05
export const VOICE_TINY_MODEL = Object.freeze({
  id: 'tiny',
  file: 'ggml-tiny-q5_1.bin',
  bytes: 32_152_673,
  sha256: '818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7',
})
export const VOICE_TINY_MODEL_MIB = VOICE_TINY_MODEL.bytes / VOICE_BYTES_PER_MEBIBYTE

export const VOICE_LANGUAGES = [
  'auto', 'de', 'en', 'fr', 'es', 'it', 'pt', 'nl', 'pl', 'tr', 'uk', 'ru', 'ar', 'zh', 'ja', 'ko',
] as const
export type VoiceLanguage = typeof VOICE_LANGUAGES[number]
// This is deliberately distinct from the short, product-selected request
// menu above. Auto detection in the pinned whisper.cpp v1.9.2 runtime may
// report any code in its complete g_lang table. Keep this frozen list exact
// instead of accepting arbitrary two- or three-letter strings from WASM.
export const VOICE_DETECTED_LANGUAGE_CODES = [
  'en', 'zh', 'de', 'es', 'ru', 'ko', 'fr', 'ja', 'pt', 'tr', 'pl', 'ca', 'nl', 'ar', 'sv', 'it',
  'id', 'hi', 'fi', 'vi', 'he', 'uk', 'el', 'ms', 'cs', 'ro', 'da', 'hu', 'ta', 'no', 'th', 'ur',
  'hr', 'bg', 'lt', 'la', 'mi', 'ml', 'cy', 'sk', 'te', 'fa', 'lv', 'bn', 'sr', 'az', 'sl', 'kn',
  'et', 'mk', 'br', 'eu', 'is', 'hy', 'ne', 'mn', 'bs', 'kk', 'sq', 'sw', 'gl', 'mr', 'pa', 'si',
  'km', 'sn', 'yo', 'so', 'af', 'oc', 'ka', 'be', 'tg', 'sd', 'gu', 'am', 'yi', 'lo', 'uz', 'fo',
  'ht', 'ps', 'tk', 'nn', 'mt', 'sa', 'lb', 'my', 'bo', 'tl', 'mg', 'as', 'tt', 'haw', 'ln', 'ha',
  'ba', 'jw', 'su', 'yue',
] as const
export type VoiceDetectedLanguage = typeof VOICE_DETECTED_LANGUAGE_CODES[number]
export type VoiceInputKind = 'wav' | 'browser-decoded'

const WAV_MIME_TYPES = new Set(['audio/wav', 'audio/wave', 'audio/x-wav'])
const BROWSER_DECODE_MIME_TYPES = new Set([
  'audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/ogg', 'audio/opus', 'audio/webm',
])
const WAV_EXTENSIONS = new Set(['wav', 'wave'])
const BROWSER_DECODE_EXTENSIONS = new Set(['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'webm'])
const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0,
  10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
])

export class VoiceInputError extends Error {
  readonly code: VoiceInputErrorCode

  constructor(code: VoiceInputErrorCode) {
    super(code)
    this.name = 'VoiceInputError'
    this.code = code
  }
}

export type VoiceInputErrorCode =
  | 'empty-input'
  | 'unsupported-input'
  | 'compressed-too-large'
  | 'wav-too-large'
  | 'malformed-wav'
  | 'unsupported-wav'
  | 'wav-header-too-large'
  | 'wav-stream-chunk-too-large'
  | 'duration-limit'
  | 'pcm-limit'
  | 'decoder-unavailable'
  | 'decoder-failed'
  | 'metadata-timeout'
  | 'read-timeout'
  | 'decode-timeout'
  | 'aborted'

export interface VoiceFileLike {
  readonly name: string
  readonly size: number
  readonly type: string
  slice(start?: number, end?: number): Blob
}

export interface VoiceWavMetadata {
  readonly audioFormat: 1 | 3
  readonly bitsPerSample: 16 | 32
  readonly channels: 1 | 2
  readonly sampleRate: number
  readonly blockAlign: number
  readonly dataOffset: number
  readonly dataBytes: number
  readonly frameCount: number
  readonly durationSeconds: number
  readonly riffBytes: number
  readonly trailingBytes: number
}

export interface VoiceDecodedAudio {
  readonly sampleRate: number
  readonly numberOfChannels: number
  readonly length: number
  readonly duration: number
  getChannelData(channel: number): Float32Array
}

export interface VoiceAudioDecoder {
  decodeAudioData(data: ArrayBuffer): Promise<VoiceDecodedAudio>
  close?(): Promise<void> | void
}

export type VoiceAudioDecoderFactory = () => VoiceAudioDecoder

export interface VoiceMediaMetadata {
  readonly duration: number
  /** Browsers rarely expose this for a file element; validate again after decode. */
  readonly numberOfChannels?: number
}

export type VoiceMediaMetadataReader = (file: VoiceFileLike, signal?: AbortSignal) => Promise<VoiceMediaMetadata>

export interface VoiceDecodeOptions {
  /** Primarily for deterministic tests; production uses the exported defaults. */
  readonly metadataTimeoutMs?: number
  /** Primarily for deterministic tests; production uses the exported defaults. */
  readonly readTimeoutMs?: number
  /** Primarily for deterministic tests; production uses the exported defaults. */
  readonly decodeTimeoutMs?: number
  /** Primarily for deterministic tests; production uses the exported defaults. */
  readonly closeTimeoutMs?: number
  /** Override duration ceiling when chunked inference will process the PCM. */
  readonly maxSeconds?: number
}

export interface VoiceWavReadOptions {
  /** Primarily for deterministic tests; production keeps metadata reads short. */
  readonly metadataTimeoutMs?: number
  /** Override duration ceiling when chunked inference will process the PCM. */
  readonly maxSeconds?: number
}

export function isVoiceLanguage(value: unknown): value is VoiceLanguage {
  return typeof value === 'string' && (VOICE_LANGUAGES as readonly string[]).includes(value)
}

export function isVoiceDetectedLanguage(value: unknown): value is VoiceDetectedLanguage {
  return typeof value === 'string' && (VOICE_DETECTED_LANGUAGE_CODES as readonly string[]).includes(value)
}

export function formatVoiceMebibytes(bytes: number, locale: 'de' | 'en'): string {
  if (!Number.isFinite(bytes) || bytes < 0) throw new RangeError('Voice byte count must be finite and non-negative.')
  const mebibytes = bytes / VOICE_BYTES_PER_MEBIBYTE
  const fractionDigits = Number.isInteger(mebibytes) ? 0 : 1
  return `${new Intl.NumberFormat(locale === 'de' ? 'de-DE' : 'en-US', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(mebibytes)} MiB`
}

export function formatVoiceBinarySize(bytes: number, locale: 'de' | 'en'): string {
  if (!Number.isFinite(bytes) || bytes < 0) throw new RangeError('Voice byte count must be finite and non-negative.')
  if (bytes > 0 && bytes % VOICE_BYTES_PER_GIBIBYTE === 0) {
    return `${new Intl.NumberFormat(locale === 'de' ? 'de-DE' : 'en-US').format(bytes / VOICE_BYTES_PER_GIBIBYTE)} GiB`
  }
  return formatVoiceMebibytes(bytes, locale)
}

export function classifyVoiceInput(file: VoiceFileLike): VoiceInputKind {
  if (!isSafeFile(file)) throw new VoiceInputError('unsupported-input')
  const type = normalizedMimeType(file.type)
  const extension = fileExtension(file.name)
  if (WAV_MIME_TYPES.has(type) || WAV_EXTENSIONS.has(extension)) return 'wav'
  if (BROWSER_DECODE_MIME_TYPES.has(type) || BROWSER_DECODE_EXTENSIONS.has(extension)) return 'browser-decoded'
  throw new VoiceInputError('unsupported-input')
}

export function validateVoiceInput(file: VoiceFileLike): VoiceInputKind {
  const kind = classifyVoiceInput(file)
  if (file.size === 0) throw new VoiceInputError('empty-input')
  if (kind === 'wav' && file.size > VOICE_MAX_WAV_BYTES) throw new VoiceInputError('wav-too-large')
  if (kind === 'browser-decoded' && file.size > VOICE_MAX_COMPRESSED_BYTES) throw new VoiceInputError('compressed-too-large')
  return kind
}

export async function readVoiceWavMetadata(
  file: VoiceFileLike,
  signal?: AbortSignal,
  options: VoiceWavReadOptions = {},
): Promise<VoiceWavMetadata> {
  if (validateVoiceInput(file) !== 'wav') throw new VoiceInputError('unsupported-input')
  throwIfVoiceAborted(signal)
  const metadataTimeoutMs = voiceTimeout(options.metadataTimeoutMs, VOICE_METADATA_TIMEOUT_MS)
  const headerBytes = Math.min(file.size, VOICE_MAX_WAV_HEADER_BYTES)
  const header = await readBoundedVoiceBlob(file.slice(0, headerBytes), headerBytes, signal, metadataTimeoutMs)
  let metadata: VoiceWavMetadata
  try {
    throwIfVoiceAborted(signal)
    metadata = parseVoiceWavHeader(new Uint8Array(header), file.size, options.maxSeconds)
  } finally {
    wipeArrayBuffer(header)
  }
  if (metadata.trailingBytes > 0) {
    const dataEnd = metadata.dataOffset + metadata.dataBytes + (metadata.dataBytes % 2)
    const trailing = await readBoundedVoiceBlob(
      file.slice(dataEnd, metadata.riffBytes),
      metadata.trailingBytes,
      signal,
      metadataTimeoutMs,
    )
    try {
      throwIfVoiceAborted(signal)
      validateWavTrailingChunks(new Uint8Array(trailing), metadata.trailingBytes)
    } finally {
      wipeArrayBuffer(trailing)
    }
  }
  return metadata
}

export function parseVoiceWavHeader(bytes: Uint8Array, fileSize: number, maxSeconds = VOICE_MAX_SECONDS): VoiceWavMetadata {
  if (!Number.isSafeInteger(fileSize) || fileSize < 12) throw new VoiceInputError('malformed-wav')
  if (bytes.byteLength < 12) throw new VoiceInputError('malformed-wav')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (ascii(view, 0, 4) !== 'RIFF' || ascii(view, 8, 4) !== 'WAVE') throw new VoiceInputError('malformed-wav')

  const riffBytes = view.getUint32(4, true) + 8
  if (riffBytes !== fileSize || riffBytes < 12) throw new VoiceInputError('malformed-wav')
  let cursor = 12
  let format: WavFormat | undefined

  while (cursor < riffBytes) {
    if (cursor + 8 > bytes.byteLength) throw new VoiceInputError('wav-header-too-large')
    const chunkId = ascii(view, cursor, 4)
    const chunkBytes = view.getUint32(cursor + 4, true)
    const dataOffset = cursor + 8
    const chunkEnd = dataOffset + chunkBytes
    if (!Number.isSafeInteger(chunkEnd) || chunkEnd > riffBytes || chunkEnd > fileSize) {
      throw new VoiceInputError('malformed-wav')
    }
    if (chunkId === 'fmt ') {
      if (format || chunkBytes < 16 || dataOffset + 16 > bytes.byteLength) throw new VoiceInputError('unsupported-wav')
      format = parseFormatChunk(view, dataOffset)
    } else if (chunkId === 'data') {
      if (!format) throw new VoiceInputError('unsupported-wav')
      if (chunkBytes % format.blockAlign !== 0) throw new VoiceInputError('malformed-wav')
      const frameCount = chunkBytes / format.blockAlign
      const durationSeconds = frameCount / format.sampleRate
      const allowedSeconds = normalizeMaxSeconds(maxSeconds)
      const allowedSamples = VOICE_SAMPLE_RATE * allowedSeconds
      if (!Number.isFinite(durationSeconds) || durationSeconds > allowedSeconds) throw new VoiceInputError('duration-limit')
      if (Math.round(frameCount * VOICE_SAMPLE_RATE / format.sampleRate) > allowedSamples) {
        throw new VoiceInputError('pcm-limit')
      }
      const dataEnd = chunkEnd + (chunkBytes % 2)
      const trailingBytes = riffBytes - dataEnd
      if (trailingBytes > VOICE_MAX_WAV_TRAILING_METADATA_BYTES) throw new VoiceInputError('malformed-wav')
      return { ...format, dataOffset, dataBytes: chunkBytes, frameCount, durationSeconds, riffBytes, trailingBytes }
    }
    cursor = chunkEnd + (chunkBytes % 2)
  }
  throw new VoiceInputError('malformed-wav')
}

export async function decodeVoiceWavToMono16k(file: VoiceFileLike, signal?: AbortSignal, options: VoiceWavReadOptions = {}): Promise<Float32Array> {
  const metadata = await readVoiceWavMetadata(file, signal, options)
  throwIfVoiceAborted(signal)
  const source = file.slice(metadata.dataOffset, metadata.dataOffset + metadata.dataBytes)
  if (typeof source.stream !== 'function') throw new VoiceInputError('decoder-unavailable')
  const reader = source.stream().getReader()
  const resampler = new StreamingWavResampler(metadata, options.maxSeconds)
  let readBytes = 0
  let remainder = new Uint8Array(0)
  let processedFrames = 0
  let result: Float32Array | undefined
  let readerCancellation: Promise<void> | undefined
  const cancelReader = (): Promise<void> => {
    if (!readerCancellation) readerCancellation = cancelVoiceReader(reader)
    return readerCancellation
  }
  const abortReader = (): void => { void cancelReader() }
  signal?.addEventListener('abort', abortReader, { once: true })
  if (signal?.aborted) abortReader()
  try {
    while (true) {
      throwIfVoiceAborted(signal)
      let abandonRead = false
      const next = await awaitVoiceStage(
        () => {
          const pending = reader.read()
          void pending.then((late) => {
            if (abandonRead && !late.done && late.value instanceof Uint8Array) wipeBytes(late.value)
          }, () => {})
          return pending
        },
        signal,
        VOICE_COMPRESSED_READ_TIMEOUT_MS,
        'read-timeout',
        () => {
          abandonRead = true
          void cancelReader()
        },
      )
      throwIfVoiceAborted(signal)
      if (next.done) break
      const chunk = next.value
      if (!(chunk instanceof Uint8Array)) throw new VoiceInputError('malformed-wav')
      readBytes += chunk.byteLength
      if (readBytes > metadata.dataBytes) {
        wipeBytes(chunk)
        throw new VoiceInputError('malformed-wav')
      }
      // Browsers (Chrome) can deliver >256 KiB chunks from file.slice().stream();
      // process in bounded sub-slices so valid WAVs >256 KiB never fail.
      try {
        for (let chunkOff = 0; chunkOff < chunk.byteLength; chunkOff += VOICE_MAX_WAV_STREAM_CHUNK_BYTES) {
          const piece = chunk.subarray(chunkOff, Math.min(chunk.byteLength, chunkOff + VOICE_MAX_WAV_STREAM_CHUNK_BYTES))
          const bytes = remainder.byteLength ? joinBytes(remainder, piece) : piece
          remainder = new Uint8Array(0)
          const usableBytes = bytes.byteLength - (bytes.byteLength % metadata.blockAlign)
          if (usableBytes > 0) {
            const view = new DataView(bytes.buffer, bytes.byteOffset, usableBytes)
            for (let offset = 0; offset < usableBytes; offset += metadata.blockAlign) {
              resampler.push(readWavFrame(view, offset, metadata))
              processedFrames += 1
              if (processedFrames >= VOICE_WAV_FRAMES_PER_TURN) {
                processedFrames = 0
                await yieldVoiceWork(signal)
              }
            }
          }
          remainder = bytes.slice(usableBytes)
          if (bytes !== piece) wipeBytes(bytes)
        }
      } finally {
        wipeBytes(chunk)
      }
    }
    if (readBytes !== metadata.dataBytes || remainder.byteLength !== 0) throw new VoiceInputError('malformed-wav')
    throwIfVoiceAborted(signal)
    result = resampler.finish()
    return result
  } catch (error) {
    resampler.dispose()
    void cancelReader()
    throw error
  } finally {
    signal?.removeEventListener('abort', abortReader)
    wipeBytes(remainder)
    if (!result) resampler.dispose()
    if (!result) await cancelReader()
    releaseVoiceReader(reader)
  }
}

export async function decodeBrowserVoiceAudio(
  file: VoiceFileLike,
  signal?: AbortSignal,
  decoderFactory: VoiceAudioDecoderFactory = createVoiceAudioDecoder,
  metadataReader: VoiceMediaMetadataReader = readBrowserVoiceMetadata,
  options: VoiceDecodeOptions = {},
): Promise<Float32Array> {
  if (validateVoiceInput(file) !== 'browser-decoded') throw new VoiceInputError('unsupported-input')
  throwIfVoiceAborted(signal)
  const metadataTimeoutMs = voiceTimeout(options.metadataTimeoutMs, VOICE_METADATA_TIMEOUT_MS)
  const readTimeoutMs = voiceTimeout(options.readTimeoutMs, VOICE_COMPRESSED_READ_TIMEOUT_MS)
  const decodeTimeoutMs = voiceTimeout(options.decodeTimeoutMs, VOICE_DECODE_TIMEOUT_MS)
  const closeTimeoutMs = voiceTimeout(options.closeTimeoutMs, VOICE_DECODER_CLOSE_TIMEOUT_MS)
  let bytes: ArrayBuffer | undefined
  let decoded: VoiceDecodedAudio | undefined
  let decoder: VoiceAudioDecoder | undefined
  let readPromise: Promise<ArrayBuffer> | undefined
  let readSettled = false
  let abandonRead = false
  let decodePromise: Promise<VoiceDecodedAudio> | undefined
  let decodeSettled = false
  let abandonDecode = false
  let closePromise: Promise<void> | undefined
  const closeDecoder = (): Promise<void> => {
    if (closePromise) return closePromise
    if (!decoder?.close) return Promise.resolve()
    closePromise = settleVoiceCleanup(Promise.resolve().then(() => decoder?.close?.()), closeTimeoutMs)
    return closePromise
  }
  const abortDecoder = (): void => {
    abandonDecode = true
    void closeDecoder()
  }
  try {
    const metadata = await awaitVoiceStage(
      () => metadataReader(file, signal),
      signal,
      metadataTimeoutMs,
      'metadata-timeout',
    )
    validateBrowserVoiceMetadata(metadata, options.maxSeconds)
    throwIfVoiceAborted(signal)
    bytes = await awaitVoiceStage(
      () => {
        readPromise = Promise.resolve().then(() => file.slice(0, file.size).arrayBuffer())
        return readPromise.then(
          (value) => {
            readSettled = true
            if (abandonRead) wipeArrayBuffer(value)
            return value
          },
          (error: unknown) => {
            readSettled = true
            throw error
          },
        )
      },
      signal,
      readTimeoutMs,
      'read-timeout',
      () => { abandonRead = true },
    )
    if (bytes.byteLength !== file.size) {
      wipeArrayBuffer(bytes)
      bytes = undefined
      throw new VoiceInputError('decoder-failed')
    }
    throwIfVoiceAborted(signal)
    const decoderBytes = bytes
    // Keep the one compressed buffer referenced until the browser decoder has
    // settled. On completion it is wiped immediately. If a timeout/abort wins,
    // the late completion wipes both its decoded channels and this buffer.
    decoded = await awaitVoiceStage(
      () => {
        decoder = decoderFactory()
        decodePromise = Promise.resolve().then(() => decoder!.decodeAudioData(decoderBytes))
        return decodePromise.then(
          (value) => {
            decodeSettled = true
            wipeArrayBuffer(decoderBytes)
            if (abandonDecode) wipeDecodedAudio(value)
            return value
          },
          (error: unknown) => {
            decodeSettled = true
            wipeArrayBuffer(decoderBytes)
            throw error
          },
        )
      },
      signal,
      decodeTimeoutMs,
      'decode-timeout',
      abortDecoder,
    )
    throwIfVoiceAborted(signal)
    return await resampleVoiceAudio(decoded, signal, options.maxSeconds)
  } catch (error) {
    abandonRead = true
    abandonDecode = true
    await closeDecoder()
    if (error instanceof VoiceInputError) throw error
    if (isVoiceAbortError(error)) throw new VoiceInputError('aborted')
    throw new VoiceInputError('decoder-failed')
  } finally {
    // Do not mutate an ArrayBuffer still in use by a pending browser decoder;
    // its observed promise owns the late wipe above. Every other path wipes it
    // here, including a failure before decoding begins.
    if (bytes && (!readPromise || readSettled) && (!decodePromise || decodeSettled)) wipeArrayBuffer(bytes)
    if (decoded) wipeDecodedAudio(decoded)
    await closeDecoder()
  }
}

export async function resampleVoiceAudio(decoded: VoiceDecodedAudio, signal?: AbortSignal, maxSeconds = VOICE_MAX_SECONDS): Promise<Float32Array> {
  if (!Number.isSafeInteger(decoded.length) || decoded.length < 1
    || !Number.isFinite(decoded.sampleRate) || decoded.sampleRate < 8_000 || decoded.sampleRate > 192_000
    || !Number.isSafeInteger(decoded.numberOfChannels) || decoded.numberOfChannels < 1 || decoded.numberOfChannels > 2) {
    throw new VoiceInputError('decoder-failed')
  }
  const allowedSeconds = normalizeMaxSeconds(maxSeconds)
  const allowedSamples = VOICE_SAMPLE_RATE * allowedSeconds
  const duration = decoded.length / decoded.sampleRate
  if (!Number.isFinite(duration) || duration > allowedSeconds) throw new VoiceInputError('duration-limit')
  if (!Number.isFinite(decoded.duration) || decoded.duration <= 0
    || Math.abs(decoded.duration - duration) > VOICE_DECODED_DURATION_TOLERANCE_SECONDS) {
    throw new VoiceInputError('decoder-failed')
  }
  const outputLength = Math.round(decoded.length * VOICE_SAMPLE_RATE / decoded.sampleRate)
  if (outputLength < 1 || outputLength > allowedSamples) throw new VoiceInputError('pcm-limit')
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, index) => decoded.getChannelData(index))
  if (channels.some((channel) => !(channel instanceof Float32Array) || channel.length < decoded.length)) {
    throw new VoiceInputError('decoder-failed')
  }
  const output = new Float32Array(outputLength)
  try {
    // AudioBuffer is browser-provided but still validate every decoded sample
    // before starting inference. Yielding makes an abort observable even for a
    // valid five-minute high-rate source.
    let checked = 0
    for (const channel of channels) {
      for (let index = 0; index < decoded.length; index += 1) {
        if (!Number.isFinite(channel[index])) throw new VoiceInputError('decoder-failed')
        checked += 1
        if (checked >= VOICE_RESAMPLE_SAMPLES_PER_TURN) {
          checked = 0
          await yieldVoiceWork(signal)
        }
      }
    }
    const ratio = decoded.sampleRate / VOICE_SAMPLE_RATE
    for (let outputIndex = 0; outputIndex < outputLength; outputIndex += 1) {
      if (outputIndex > 0 && outputIndex % VOICE_RESAMPLE_SAMPLES_PER_TURN === 0) await yieldVoiceWork(signal)
      throwIfVoiceAborted(signal)
      const sourcePosition = outputIndex * ratio
      const left = Math.min(decoded.length - 1, Math.floor(sourcePosition))
      const right = Math.min(decoded.length - 1, left + 1)
      const fraction = sourcePosition - left
      let leftValue = 0
      let rightValue = 0
      for (const channel of channels) {
        leftValue += channel[left]
        rightValue += channel[right]
      }
      const value = (leftValue + (rightValue - leftValue) * fraction) / channels.length
      if (!Number.isFinite(value)) throw new VoiceInputError('decoder-failed')
      output[outputIndex] = clampAudio(value)
    }
    throwIfVoiceAborted(signal)
    return output
  } catch (error) {
    output.fill(0)
    throw error
  }
}

export function transcriptText(segments: ReadonlyArray<{ text: string }>): string {
  return segments.map(({ text }) => text.trim()).filter(Boolean).join('\n').trim()
}

export function voiceInputAcceptAttribute(): string {
  return '.wav,.wave,.mp3,.m4a,.aac,.ogg,.oga,.opus,.webm,audio/wav,audio/mpeg,audio/mp4,audio/aac,audio/ogg,audio/opus,audio/webm'
}

export function supportsBrowserVoiceDecode(): boolean {
  if (typeof window === 'undefined') return false
  const browserWindow = window as typeof window & { webkitAudioContext?: unknown }
  return typeof browserWindow.AudioContext === 'function' || typeof browserWindow.webkitAudioContext === 'function'
}

export function supportsLocalVoiceRuntime(): boolean {
  if (globalThis.isSecureContext !== true || typeof Worker !== 'function' || typeof WebAssembly === 'undefined') return false
  try {
    return WebAssembly.validate(SIMD_PROBE)
  } catch {
    return false
  }
}

/**
 * Reads only container metadata from a same-origin Blob URL before the Web
 * Audio decoder receives compressed bytes. It is a first guard, not a trust
 * boundary: `resampleVoiceAudio` validates decoded duration/channels again.
 */
export async function readBrowserVoiceMetadata(
  file: VoiceFileLike,
  signal?: AbortSignal,
  timeoutMs = VOICE_METADATA_TIMEOUT_MS,
): Promise<VoiceMediaMetadata> {
  if (typeof document === 'undefined' || typeof URL?.createObjectURL !== 'function') {
    throw new VoiceInputError('decoder-unavailable')
  }
  throwIfVoiceAborted(signal)
  const audio = document.createElement('audio')
  audio.preload = 'metadata'
  audio.muted = true
  audio.setAttribute('playsinline', '')
  const objectUrl = URL.createObjectURL(file as unknown as Blob)
  try {
    const metadata = await new Promise<VoiceMediaMetadata>((resolve, reject) => {
      let settled = false
      const timeout = globalThis.setTimeout(() => finish(() => reject(new VoiceInputError('metadata-timeout'))), voiceTimeout(timeoutMs, VOICE_METADATA_TIMEOUT_MS))
      const finish = (callback: () => void): void => {
        if (settled) return
        settled = true
        globalThis.clearTimeout(timeout)
        signal?.removeEventListener('abort', abort)
        audio.removeEventListener('loadedmetadata', loaded)
        audio.removeEventListener('error', failed)
        callback()
      }
      const abort = (): void => finish(() => reject(new VoiceInputError('aborted')))
      const loaded = (): void => finish(() => {
        const tracks = (audio as HTMLAudioElement & { audioTracks?: { length?: unknown; [index: number]: { channels?: unknown } } }).audioTracks
        const channels = tracks && tracks.length === 1 && typeof tracks[0]?.channels === 'number' ? tracks[0].channels : undefined
        resolve({ duration: audio.duration, ...(channels === undefined ? {} : { numberOfChannels: channels }) })
      })
      const failed = (): void => finish(() => reject(new VoiceInputError('decoder-failed')))
      signal?.addEventListener('abort', abort, { once: true })
      audio.addEventListener('loadedmetadata', loaded, { once: true })
      audio.addEventListener('error', failed, { once: true })
      // Abort may happen between the preflight above and listener
      // registration. Re-check before assigning a source or starting a
      // browser metadata decode so an already-cancelled action stays inert.
      if (signal?.aborted) {
        abort()
        return
      }
      audio.src = objectUrl
      audio.load()
    })
    throwIfVoiceAborted(signal)
    return metadata
  } finally {
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
    URL.revokeObjectURL(objectUrl)
  }
}

type WavFormat = Omit<VoiceWavMetadata, 'dataOffset' | 'dataBytes' | 'frameCount' | 'durationSeconds' | 'riffBytes' | 'trailingBytes'>

function parseFormatChunk(view: DataView, offset: number): WavFormat {
  const audioFormat = view.getUint16(offset, true)
  const channels = view.getUint16(offset + 2, true)
  const sampleRate = view.getUint32(offset + 4, true)
  const byteRate = view.getUint32(offset + 8, true)
  const blockAlign = view.getUint16(offset + 12, true)
  const bitsPerSample = view.getUint16(offset + 14, true)
  if (!((audioFormat === 1 && bitsPerSample === 16) || (audioFormat === 3 && bitsPerSample === 32))) {
    throw new VoiceInputError('unsupported-wav')
  }
  if (!(channels === 1 || channels === 2) || sampleRate < 8_000 || sampleRate > 192_000) {
    throw new VoiceInputError('unsupported-wav')
  }
  const expectedBlockAlign = channels * (bitsPerSample / 8)
  if (blockAlign !== expectedBlockAlign || byteRate !== sampleRate * blockAlign) throw new VoiceInputError('malformed-wav')
  return {
    audioFormat: audioFormat as 1 | 3,
    bitsPerSample: bitsPerSample as 16 | 32,
    channels: channels as 1 | 2,
    sampleRate,
    blockAlign,
  }
}

function validateWavTrailingChunks(bytes: Uint8Array, expectedBytes: number): void {
  if (bytes.byteLength !== expectedBytes) throw new VoiceInputError('malformed-wav')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let cursor = 0
  while (cursor < bytes.byteLength) {
    if (cursor + 8 > bytes.byteLength) throw new VoiceInputError('malformed-wav')
    const chunkBytes = view.getUint32(cursor + 4, true)
    const next = cursor + 8 + chunkBytes + (chunkBytes % 2)
    if (!Number.isSafeInteger(next) || next > bytes.byteLength) throw new VoiceInputError('malformed-wav')
    cursor = next
  }
}

/**
 * Blob.arrayBuffer() itself is not abortable. This wrapper only ever reads a
 * pre-bounded WAV header/trailer slice, races it with the action signal and a
 * short watchdog, and erases a late buffer before it can be retained.
 */
async function readBoundedVoiceBlob(
  blob: Blob,
  expectedBytes: number,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<ArrayBuffer> {
  let abandoned = false
  const bytes = await awaitVoiceStage(
    () => Promise.resolve().then(() => blob.arrayBuffer()).then(
      (value) => {
        if (abandoned) wipeArrayBuffer(value)
        return value
      },
      (error: unknown) => { throw error },
    ),
    signal,
    timeoutMs,
    'metadata-timeout',
    () => { abandoned = true },
  )
  if (bytes.byteLength !== expectedBytes) {
    wipeArrayBuffer(bytes)
    throw new VoiceInputError('malformed-wav')
  }
  return bytes
}

function readWavFrame(view: DataView, offset: number, metadata: VoiceWavMetadata): number {
  let value = 0
  for (let channel = 0; channel < metadata.channels; channel += 1) {
    const channelOffset = offset + channel * (metadata.bitsPerSample / 8)
    const sample = metadata.audioFormat === 1
      ? view.getInt16(channelOffset, true) / 32_768
      : view.getFloat32(channelOffset, true)
    if (!Number.isFinite(sample)) throw new VoiceInputError('malformed-wav')
    value += sample
  }
  return clampAudio(value / metadata.channels)
}

class StreamingWavResampler {
  readonly #metadata: VoiceWavMetadata
  readonly #output: Float32Array
  #inputIndex = -1
  #outputIndex = 0
  #previous = 0
  #last = 0

  constructor(metadata: VoiceWavMetadata, maxSeconds = VOICE_MAX_SECONDS) {
    this.#metadata = metadata
    const allowedSamples = VOICE_SAMPLE_RATE * normalizeMaxSeconds(maxSeconds)
    const outputLength = Math.round(metadata.frameCount * VOICE_SAMPLE_RATE / metadata.sampleRate)
    if (outputLength < 1 || outputLength > allowedSamples) throw new VoiceInputError('pcm-limit')
    this.#output = new Float32Array(outputLength)
  }

  push(sample: number): void {
    this.#inputIndex += 1
    if (this.#inputIndex === 0) {
      this.#previous = sample
      this.#last = sample
      return
    }
    while (this.#outputIndex < this.#output.length) {
      const sourcePosition = this.#outputIndex * this.#metadata.sampleRate / VOICE_SAMPLE_RATE
      const left = Math.floor(sourcePosition)
      if (left >= this.#inputIndex) break
      const fraction = sourcePosition - left
      this.#output[this.#outputIndex] = clampAudio(this.#previous + (sample - this.#previous) * fraction)
      this.#outputIndex += 1
    }
    this.#previous = sample
    this.#last = sample
  }

  finish(): Float32Array {
    if (this.#inputIndex + 1 !== this.#metadata.frameCount) throw new VoiceInputError('malformed-wav')
    while (this.#outputIndex < this.#output.length) {
      const sourcePosition = this.#outputIndex * this.#metadata.sampleRate / VOICE_SAMPLE_RATE
      if (Math.floor(sourcePosition) > this.#inputIndex) throw new VoiceInputError('malformed-wav')
      this.#output[this.#outputIndex] = this.#last
      this.#outputIndex += 1
    }
    return this.#output
  }

  dispose(): void {
    this.#output.fill(0)
    this.#inputIndex = -1
    this.#outputIndex = 0
    this.#previous = 0
    this.#last = 0
  }
}

function createVoiceAudioDecoder(): VoiceAudioDecoder {
  type AudioContextConstructor = new () => AudioContext
  const browserWindow = window as typeof window & { webkitAudioContext?: AudioContextConstructor }
  const Constructor: AudioContextConstructor | undefined = browserWindow.AudioContext ?? browserWindow.webkitAudioContext
  if (!Constructor) throw new VoiceInputError('decoder-unavailable')
  return new Constructor()
}

function normalizeMaxSeconds(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return VOICE_MAX_SECONDS
  return Math.min(value, VOICE_LONG_MAX_SECONDS)
}

function validateBrowserVoiceMetadata(metadata: VoiceMediaMetadata, maxSeconds = VOICE_MAX_SECONDS): void {
  // Chromium MediaRecorder WebM/Opus and ADTS .aac report duration === Infinity;
  // allow unknown duration through to decodeAudioData, which is still strictly
  // bounded by byte size, timeout, and post-decode duration checks.
  if (metadata.duration === Number.POSITIVE_INFINITY) {
    // checked after decoding
  } else if (!Number.isFinite(metadata.duration) || metadata.duration <= 0 || metadata.duration > normalizeMaxSeconds(maxSeconds)) {
    throw new VoiceInputError('duration-limit')
  }
  if (metadata.numberOfChannels !== undefined
    && (!Number.isSafeInteger(metadata.numberOfChannels) || metadata.numberOfChannels < 1 || metadata.numberOfChannels > 2)) {
    throw new VoiceInputError('decoder-failed')
  }
}

function wipeDecodedAudio(decoded: VoiceDecodedAudio): void {
  for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) {
    try {
      decoded.getChannelData(channel).fill(0)
    } catch {
      // The browser has already released a failed decoder buffer.
    }
  }
}

async function awaitVoiceStage<T>(
  start: () => Promise<T> | T,
  signal: AbortSignal | undefined,
  timeoutMs: number,
  timeoutCode: Extract<VoiceInputErrorCode, 'metadata-timeout' | 'read-timeout' | 'decode-timeout'>,
  onInterrupted?: () => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false
    let timeout: ReturnType<typeof globalThis.setTimeout> | undefined
    const interrupt = (): void => {
      try {
        onInterrupted?.()
      } catch {
        // A cleanup callback must not keep a cancelled local job alive.
      }
    }
    const finish = (callback: () => void): void => {
      if (settled) return
      settled = true
      if (timeout !== undefined) globalThis.clearTimeout(timeout)
      signal?.removeEventListener('abort', abort)
      callback()
    }
    const abort = (): void => finish(() => {
      interrupt()
      reject(new VoiceInputError('aborted'))
    })
    timeout = globalThis.setTimeout(() => finish(() => {
      interrupt()
      reject(new VoiceInputError(timeoutCode))
    }), timeoutMs)
    signal?.addEventListener('abort', abort, { once: true })
    // Signal state can change after addEventListener but before the guarded
    // stage is started. Do not begin decoder/read work in that tiny window.
    if (signal?.aborted) {
      abort()
      return
    }
    let stage: Promise<T> | T
    try {
      stage = start()
    } catch (error) {
      finish(() => reject(error))
      return
    }
    void Promise.resolve(stage).then(
      (value) => finish(() => resolve(value)),
      (error: unknown) => finish(() => reject(error)),
    )
  })
}

function settleVoiceCleanup(stage: Promise<unknown>, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      globalThis.clearTimeout(timeout)
      resolve()
    }
    const timeout = globalThis.setTimeout(finish, timeoutMs)
    void stage.then(finish, finish)
  })
}

async function yieldVoiceWork(signal?: AbortSignal): Promise<void> {
  throwIfVoiceAborted(signal)
  await new Promise<void>((resolve) => globalThis.setTimeout(resolve, 0))
  throwIfVoiceAborted(signal)
}

function cancelVoiceReader(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
  let cancellation: Promise<void>
  try {
    cancellation = Promise.resolve(reader.cancel()).then(() => {}, () => {})
  } catch {
    // A malformed custom stream must not prevent local cleanup.
    cancellation = Promise.resolve()
  }
  return settleVoiceCleanup(cancellation, VOICE_DECODER_CLOSE_TIMEOUT_MS)
}

function releaseVoiceReader(reader: ReadableStreamDefaultReader<Uint8Array>): void {
  try {
    reader.releaseLock()
  } catch {
    // A hostile stream may leave a read pending. Its bounded cancellation has
    // already been requested and nothing else retains the reader here.
  }
}

function voiceTimeout(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : fallback
}

function throwIfVoiceAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new VoiceInputError('aborted')
}

function isVoiceAbortError(error: unknown): boolean {
  return typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'AbortError'
}

function isSafeFile(file: VoiceFileLike): boolean {
  return Boolean(file)
    && typeof file.name === 'string'
    && typeof file.type === 'string'
    && Number.isSafeInteger(file.size)
    && file.size >= 0
    && typeof file.slice === 'function'
}

function normalizedMimeType(value: string): string {
  return value.split(';', 1)[0].trim().toLowerCase()
}

function fileExtension(name: string): string {
  const match = name.normalize('NFKC').toLowerCase().match(/\.([a-z0-9]{1,12})$/u)
  return match?.[1] ?? ''
}

function ascii(view: DataView, offset: number, length: number): string {
  let result = ''
  for (let index = 0; index < length; index += 1) result += String.fromCharCode(view.getUint8(offset + index))
  return result
}

function joinBytes(left: Uint8Array, right: Uint8Array): Uint8Array {
  const joined = new Uint8Array(left.byteLength + right.byteLength)
  joined.set(left)
  joined.set(right, left.byteLength)
  left.fill(0)
  return joined
}

function wipeBytes(value: Uint8Array): void {
  try {
    value.fill(0)
  } catch {
    // A browser has already released or detached this transient chunk.
  }
}

function wipeArrayBuffer(value: ArrayBuffer): void {
  try {
    new Uint8Array(value).fill(0)
  } catch {
    // `decodeAudioData` may detach the input buffer before returning.
  }
}

function clampAudio(value: number): number {
  return Math.max(-1, Math.min(1, value))
}
