import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  VOICE_DECODE_TIMEOUT_MS,
  VOICE_DECODED_DURATION_TOLERANCE_SECONDS,
  VOICE_BYTES_PER_GIBIBYTE,
  VOICE_DETECTED_LANGUAGE_CODES,
  VOICE_MAX_WAV_STREAM_CHUNK_BYTES,
  VOICE_MAX_WAV_HEADER_BYTES,
  VOICE_MAX_COMPRESSED_MIB,
  VOICE_MAX_COMPRESSED_BYTES,
  VOICE_MAX_PCM_SAMPLES,
  VOICE_MAX_SECONDS,
  VOICE_MAX_WAV_MIB,
  VOICE_MAX_WAV_GIB,
  VOICE_MAX_WAV_BYTES,
  VOICE_METADATA_TIMEOUT_MS,
  VOICE_TINY_MODEL,
  VOICE_TINY_MODEL_MIB,
  VoiceInputError,
  classifyVoiceInput,
  decodeBrowserVoiceAudio,
  decodeVoiceWavToMono16k,
  formatVoiceBinarySize,
  formatVoiceMebibytes,
  isVoiceDetectedLanguage,
  isVoiceLanguage,
  parseVoiceWavHeader,
  readVoiceWavMetadata,
  resampleVoiceAudio,
  transcriptText,
  validateVoiceInput,
  type VoiceAudioDecoder,
  type VoiceDecodedAudio,
  type VoiceFileLike,
} from './voice'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

class TestFile implements VoiceFileLike {
  readonly #blob: Blob
  readonly name: string
  readonly type: string

  constructor(name: string, type: string, bytes: Uint8Array) {
    this.#blob = new Blob([toArrayBuffer(bytes)], { type })
    this.name = name
    this.type = type
  }

  get size(): number { return this.#blob.size }
  slice(start?: number, end?: number): Blob { return this.#blob.slice(start, end) }
}

describe('voice input limits and local RIFF reader', () => {
  it('keeps the product request menu short while accepting every pinned whisper.cpp auto-detection code', () => {
    expect(VOICE_DETECTED_LANGUAGE_CODES).toHaveLength(100)
    expect(isVoiceLanguage('sv')).toBe(false)
    expect(isVoiceDetectedLanguage('sv')).toBe(true)
    expect(isVoiceDetectedLanguage('yue')).toBe(true)
    expect(isVoiceDetectedLanguage('auto')).toBe(false)
    expect(isVoiceDetectedLanguage('klingon')).toBe(false)
  })

  it('uses truthful separate input caps and never treats an arbitrary audio MIME type as supported', () => {
    expect(VOICE_MAX_COMPRESSED_MIB).toBe(32)
    expect(VOICE_MAX_WAV_MIB).toBe(1_024)
    expect(VOICE_MAX_WAV_GIB).toBe(1)
    expect(VOICE_TINY_MODEL_MIB).toBeCloseTo(30.663)
    expect(formatVoiceMebibytes(VOICE_MAX_COMPRESSED_BYTES, 'en')).toBe('32 MiB')
    expect(formatVoiceMebibytes(VOICE_MAX_WAV_BYTES, 'de')).toBe('1.024 MiB')
    expect(formatVoiceBinarySize(VOICE_MAX_WAV_BYTES, 'en')).toBe('1 GiB')
    expect(formatVoiceMebibytes(VOICE_TINY_MODEL.bytes, 'en')).toBe('30.7 MiB')
    expect(formatVoiceMebibytes(VOICE_TINY_MODEL.bytes, 'de')).toBe('30,7 MiB')
    expect(validateVoiceInput(fileLike('memo.wav', 'audio/wav', VOICE_MAX_WAV_BYTES))).toBe('wav')
    expect(validateVoiceInput(fileLike('memo.mp3', 'audio/mpeg', VOICE_MAX_COMPRESSED_BYTES))).toBe('browser-decoded')
    expect(() => validateVoiceInput(fileLike('memo.wav', 'audio/wav', VOICE_MAX_WAV_BYTES + 1)))
      .toThrow(new VoiceInputError('wav-too-large'))
    expect(() => validateVoiceInput(fileLike('memo.mp3', 'audio/mpeg', VOICE_MAX_COMPRESSED_BYTES + 1)))
      .toThrow(new VoiceInputError('compressed-too-large'))
    expect(() => classifyVoiceInput(fileLike('unknown.flac', 'audio/flac', 1))).toThrow(new VoiceInputError('unsupported-input'))
    expect(() => classifyVoiceInput(fileLike('actually-mp3.wav', 'audio/wav', 1))).not.toThrow()
  })

  it('parses a normal PCM WAV with an odd-padded metadata chunk and safe trailing chunks', async () => {
    const bytes = riff([
      chunk('JUNK', new Uint8Array([1, 2, 3])),
      fmtChunk(1, 1, 16_000, 16),
      chunk('data', pcm16([0, 16_384, -16_384])),
      chunk('LIST', new Uint8Array([9, 8, 7])),
    ])
    const file = new TestFile('memo.wav', 'audio/wav', bytes)
    const metadata = await readVoiceWavMetadata(file)
    expect(metadata).toMatchObject({ sampleRate: 16_000, channels: 1, bitsPerSample: 16, frameCount: 3, trailingBytes: 12 })
    await expect(decodeVoiceWavToMono16k(file)).resolves.toEqual(new Float32Array([0, .5, -.5]))
  })

  it('keeps exact five-minute PCM boundaries and rejects the next frame before allocating output', () => {
    const exactFrames = VOICE_MAX_PCM_SAMPLES
    const exact = wavHeader(1, 1, 16_000, 16, exactFrames * 2)
    const over = wavHeader(1, 1, 16_000, 16, (exactFrames + 1) * 2)
    expect(parseVoiceWavHeader(exact, exactFrames * 2 + exact.byteLength)).toMatchObject({
      frameCount: exactFrames,
      durationSeconds: VOICE_MAX_SECONDS,
    })
    expect(() => parseVoiceWavHeader(over, (exactFrames + 1) * 2 + over.byteLength)).toThrow(new VoiceInputError('duration-limit'))
  })

  it('accepts an exact sparse 1 GiB RIFF/WAV envelope, rejects the next byte before header I/O, and streams a valid over-192 MiB WAV in bounded chunks', async () => {
    const exactSize = VOICE_BYTES_PER_GIBIBYTE
    const exactHeader = wavHeader(1, 1, 16_000, 16, exactSize - 44)
    let exactHeaderReads = 0
    const exact: VoiceFileLike = {
      name: 'sparse.wav', type: 'audio/wav', size: exactSize,
      slice: () => ({ arrayBuffer: async () => { exactHeaderReads += 1; return headerRead(exactHeader, exactSize) } }) as Blob,
    }
    await expect(readVoiceWavMetadata(exact)).rejects.toMatchObject({ code: 'duration-limit' })
    expect(exactHeaderReads).toBe(1)

    let overHeaderReads = 0
    const over: VoiceFileLike = {
      name: 'too-large.wav', type: 'audio/wav', size: exactSize + 1,
      slice: () => ({ arrayBuffer: async () => { overHeaderReads += 1; return new ArrayBuffer(0) } }) as Blob,
    }
    await expect(readVoiceWavMetadata(over)).rejects.toMatchObject({ code: 'wav-too-large' })
    expect(overHeaderReads).toBe(0)

    // Five minutes of 96 kHz stereo Float32 PCM is 219.7 MiB: above the
    // old web cap yet bounded after mono 16 kHz resampling. The fake stream
    // deliberately never materializes that source payload.
    const dataBytes = 5 * 60 * 96_000 * 2 * Float32Array.BYTES_PER_ELEMENT
    expect(dataBytes).toBeGreaterThan(192 * 1024 * 1024)
    const largeHeader = wavHeader(3, 2, 96_000, 32, dataBytes)
    const controller = new AbortController()
    let cancelled = false
    let maxRetainedChunk = 0
    let pendingRead: ((value: ReadableStreamReadResult<Uint8Array>) => void) | undefined
    let reads = 0
    const large: VoiceFileLike = {
      name: 'five-min-96k-stereo.wav', type: 'audio/wav', size: largeHeader.byteLength + dataBytes,
      slice: (start = 0) => start === 0
        ? ({ arrayBuffer: async () => headerRead(largeHeader, largeHeader.byteLength + dataBytes) }) as Blob
        : ({ stream: () => ({ getReader: () => ({
          read: () => {
            reads += 1
            if (reads === 1) {
              const chunk = new Uint8Array(64 * 1024)
              maxRetainedChunk = Math.max(maxRetainedChunk, chunk.byteLength)
              return Promise.resolve({ done: false, value: chunk })
            }
            return new Promise<ReadableStreamReadResult<Uint8Array>>((resolve) => { pendingRead = resolve })
          },
          cancel: () => {
            cancelled = true
            pendingRead?.({ done: true, value: undefined })
            return Promise.resolve()
          },
        }) }) }) as unknown as Blob,
    }
    const pending = decodeVoiceWavToMono16k(large, controller.signal)
    for (let attempt = 0; attempt < 12 && !pendingRead; attempt += 1) await new Promise<void>((resolve) => setTimeout(resolve, 0))
    controller.abort()
    await expect(pending).rejects.toMatchObject({ code: 'aborted' })
    expect(cancelled).toBe(true)
    expect(maxRetainedChunk).toBe(64 * 1024)
  })

  it('rejects mislabeled non-RIFF bytes, data before format, an oversized header and malformed trailing chunks', async () => {
    const mislabeled = new TestFile('lied.wav', 'audio/wav', new Uint8Array([0x49, 0x44, 0x33, 4]))
    await expect(readVoiceWavMetadata(mislabeled)).rejects.toMatchObject({ code: 'malformed-wav' })
    const dataBeforeFormat = riff([chunk('data', pcm16([1]))])
    expect(() => parseVoiceWavHeader(dataBeforeFormat, dataBeforeFormat.byteLength)).toThrow(new VoiceInputError('unsupported-wav'))

    const header = new Uint8Array(20)
    writeAscii(header, 0, 'RIFF')
    new DataView(header.buffer).setUint32(4, 1_048_576 + 32, true)
    writeAscii(header, 8, 'WAVE')
    writeAscii(header, 12, 'JUNK')
    new DataView(header.buffer).setUint32(16, 1_048_560, true)
    expect(() => parseVoiceWavHeader(header, 1_048_616)).toThrow(new VoiceInputError('wav-header-too-large'))

    const valid = riff([fmtChunk(1, 1, 16_000, 16), chunk('data', pcm16([1]))])
    const malformedTrailing = valid.slice()
    new DataView(malformedTrailing.buffer).setUint32(4, malformedTrailing.byteLength + 8, true)
    const withBrokenTail = concatBytes([malformedTrailing, asciiBytes('LIST'), u32(8), new Uint8Array([1, 2])])
    const brokenFile = new TestFile('broken.wav', 'audio/wav', withBrokenTail)
    await expect(readVoiceWavMetadata(brokenFile)).rejects.toMatchObject({ code: 'malformed-wav' })
  })

  it('rejects NaN Float32 WAV frames rather than forwarding them to WASM', async () => {
    const values = new Float32Array([0, Number.NaN])
    const data = new Uint8Array(values.buffer.slice(0))
    const file = new TestFile('nan.wav', 'audio/wav', riff([fmtChunk(3, 1, 16_000, 32), chunk('data', data)]))
    await expect(decodeVoiceWavToMono16k(file)).rejects.toMatchObject({ code: 'malformed-wav' })
  })

  it('cancels a pending streamed WAV read immediately instead of waiting for the next chunk', async () => {
    const header = wavHeader(1, 1, 16_000, 16, 4)
    let cancelled = false
    let settleRead: ((value: ReadableStreamReadResult<Uint8Array>) => void) | undefined
    const slowData = {
      stream: () => ({
        getReader: () => ({
          read: () => new Promise<ReadableStreamReadResult<Uint8Array>>((resolve) => { settleRead = resolve }),
          cancel: () => {
            cancelled = true
            settleRead?.({ done: true, value: undefined })
            return Promise.resolve()
          },
        }),
      }),
    }
    const file: VoiceFileLike = {
      name: 'pending.wav', type: 'audio/wav', size: header.byteLength + 4,
      slice: (start = 0) => start === 0 ? new Blob([headerRead(header, header.byteLength + 4)]) : slowData as unknown as Blob,
    }
    const controller = new AbortController()
    const pending = decodeVoiceWavToMono16k(file, controller.signal)
    for (let attempt = 0; attempt < 10 && !settleRead; attempt += 1) await new Promise<void>((resolve) => setTimeout(resolve, 0))
    expect(settleRead).toBeTypeOf('function')
    controller.abort()
    await expect(pending).rejects.toMatchObject({ code: 'aborted' })
    expect(cancelled).toBe(true)
  })

  it('processes valid Chrome >256 KiB WAV stream chunks in bounded sub-slices and wipes them, while rejecting oversized data payloads', async () => {
    const oversized = new Uint8Array(VOICE_MAX_WAV_STREAM_CHUNK_BYTES + 2).fill(17)
    const header = wavHeader(1, 1, 16_000, 16, oversized.byteLength - 4)
    let cancelled = false
    const file: VoiceFileLike = {
      name: 'oversized-chunk.wav', type: 'audio/wav', size: header.byteLength + oversized.byteLength - 4,
      slice: (start = 0) => start === 0
        ? ({ arrayBuffer: async () => headerRead(header, header.byteLength + oversized.byteLength - 4) }) as Blob
        : ({ stream: () => ({ getReader: () => ({
          read: async () => ({ done: false, value: oversized }),
          cancel: () => { cancelled = true; return Promise.resolve() },
        }) }) }) as unknown as Blob,
    }
    await expect(decodeVoiceWavToMono16k(file)).rejects.toMatchObject({ code: 'malformed-wav' })
    expect(cancelled).toBe(true)
    expect(oversized.every((value) => value === 0)).toBe(true)

    // Real Chrome delivers 327,680-byte chunks from file.slice().stream(); valid WAV must succeed and wipe.
    const validChunk = new Uint8Array(VOICE_MAX_WAV_STREAM_CHUNK_BYTES + 128).fill(1)
    const validHeader = wavHeader(1, 1, 16_000, 16, validChunk.byteLength)
    let delivered = false
    const validFile: VoiceFileLike = {
      name: 'chrome-large-chunk.wav', type: 'audio/wav', size: validHeader.byteLength + validChunk.byteLength,
      slice: (start = 0) => start === 0
        ? ({ arrayBuffer: async () => headerRead(validHeader, validHeader.byteLength + validChunk.byteLength) }) as Blob
        : ({ stream: () => ({ getReader: () => ({
          read: async () => {
            if (delivered) return { done: true, value: undefined }
            delivered = true
            return { done: false, value: validChunk }
          },
          cancel: () => Promise.resolve(),
        }) }) }) as unknown as Blob,
    }
    const decoded = await decodeVoiceWavToMono16k(validFile)
    expect(decoded.length).toBe(validChunk.byteLength / 2)
    expect(validChunk.every((value) => value === 0)).toBe(true)

    const controller = new AbortController()
    const fills = vi.spyOn(Float32Array.prototype, 'fill')
    const source = new Float32Array(16_384).fill(.25)
    globalThis.setTimeout(() => controller.abort(), 0)
    await expect(resampleVoiceAudio(decodedAudio(16_000, [source]), controller.signal))
      .rejects.toMatchObject({ code: 'aborted' })
    expect(fills).toHaveBeenCalledWith(0)
  })
})

describe('browser-decoded audio guard', () => {
  it('checks local Blob metadata before reading compressed bytes and wipes the compressed buffer after decode', async () => {
    let metadataRead = false
    let bytesRead = false
    let seenBytes: ArrayBuffer | undefined
    const bytes = Uint8Array.from([1, 2, 3, 4]).buffer
    const file: VoiceFileLike = {
      name: 'memo.mp3', type: 'audio/mpeg', size: bytes.byteLength,
      slice: () => ({ arrayBuffer: async () => {
        expect(metadataRead).toBe(true)
        bytesRead = true
        return bytes
      } }) as Blob,
    }
    const decoder: VoiceAudioDecoder = {
      decodeAudioData: async (input) => {
        seenBytes = input
        return decodedAudio(16_000, [new Float32Array([.25, -.25])])
      },
    }
    const output = await decodeBrowserVoiceAudio(file, undefined, () => decoder, async () => {
      metadataRead = true
      return { duration: 1 / 16_000 }
    })
    expect(bytesRead).toBe(true)
    expect(output).toEqual(new Float32Array([.25, -.25]))
    expect(seenBytes && Array.from(new Uint8Array(seenBytes))).toEqual([0, 0, 0, 0])
  })

  it('rejects long metadata before a compressed ArrayBuffer is read, then rechecks decoded duration and channels', async () => {
    let read = false
    const file: VoiceFileLike = {
      name: 'memo.webm', type: 'audio/webm', size: 4,
      slice: () => ({ arrayBuffer: async () => { read = true; return new ArrayBuffer(4) } }) as Blob,
    }
    await expect(decodeBrowserVoiceAudio(file, undefined, () => failingDecoder(), async () => ({ duration: VOICE_MAX_SECONDS + .01 })))
      .rejects.toMatchObject({ code: 'duration-limit' })
    expect(read).toBe(false)

    await expect(decodeBrowserVoiceAudio(file, undefined, () => ({
      decodeAudioData: async () => decodedAudio(16_000, [new Float32Array(VOICE_MAX_PCM_SAMPLES + 1)]),
    }), async () => ({ duration: 1 }))).rejects.toMatchObject({ code: 'duration-limit' })
    await expect(decodeBrowserVoiceAudio(file, undefined, () => ({
      decodeAudioData: async () => decodedAudio(16_000, [new Float32Array(1), new Float32Array(1), new Float32Array(1)]),
    }), async () => ({ duration: 1 }))).rejects.toMatchObject({ code: 'decoder-failed' })
  })

  it('times out or aborts pending metadata before compressed bytes are read', async () => {
    vi.useFakeTimers()
    let bytesRead = false
    const file = browserFile(() => { bytesRead = true; return new ArrayBuffer(4) })
    const timeout = decodeBrowserVoiceAudio(
      file,
      undefined,
      () => failingDecoder(),
      async () => await new Promise<never>(() => {}),
      { metadataTimeoutMs: 25 },
    )
    const timeoutExpectation = expect(timeout).rejects.toMatchObject({ code: 'metadata-timeout' })
    await vi.advanceTimersByTimeAsync(25)
    await timeoutExpectation
    expect(bytesRead).toBe(false)

    const controller = new AbortController()
    const abort = decodeBrowserVoiceAudio(
      file,
      controller.signal,
      () => failingDecoder(),
      async () => await new Promise<never>(() => {}),
      { metadataTimeoutMs: VOICE_METADATA_TIMEOUT_MS },
    )
    controller.abort()
    await expect(abort).rejects.toMatchObject({ code: 'aborted' })
    expect(bytesRead).toBe(false)
  })

  it('closes a pending browser decoder on timeout or abort and wipes late decoded PCM', async () => {
    vi.useFakeTimers()
    const timeoutChannels = new Float32Array([.25, -.25])
    let resolveTimeoutDecode: ((value: VoiceDecodedAudio) => void) | undefined
    const timeoutClose = vi.fn()
    const timeout = decodeBrowserVoiceAudio(
      browserFile(() => new Uint8Array([1, 2, 3, 4]).buffer),
      undefined,
      () => ({
        decodeAudioData: async () => await new Promise<VoiceDecodedAudio>((resolve) => { resolveTimeoutDecode = resolve }),
        close: timeoutClose,
      }),
      async () => ({ duration: 1 }),
      { decodeTimeoutMs: 25 },
    )
    const timeoutExpectation = expect(timeout).rejects.toMatchObject({ code: 'decode-timeout' })
    await vi.advanceTimersByTimeAsync(25)
    await timeoutExpectation
    expect(timeoutClose).toHaveBeenCalledTimes(1)
    resolveTimeoutDecode?.(decodedAudio(16_000, [timeoutChannels]))
    await settleLateDecoder()
    expect(Array.from(timeoutChannels)).toEqual([0, 0])

    const abortChannels = new Float32Array([.5, -.5])
    let resolveAbortDecode: ((value: VoiceDecodedAudio) => void) | undefined
    const abortClose = vi.fn()
    const controller = new AbortController()
    const abort = decodeBrowserVoiceAudio(
      browserFile(() => new Uint8Array([5, 6, 7, 8]).buffer),
      controller.signal,
      () => ({
        decodeAudioData: async () => await new Promise<VoiceDecodedAudio>((resolve) => { resolveAbortDecode = resolve }),
        close: abortClose,
      }),
      async () => ({ duration: 1 }),
      { decodeTimeoutMs: VOICE_DECODE_TIMEOUT_MS },
    )
    await waitForDecoderStart(() => resolveAbortDecode)
    controller.abort()
    await expect(abort).rejects.toMatchObject({ code: 'aborted' })
    expect(abortClose).toHaveBeenCalledTimes(1)
    resolveAbortDecode?.(decodedAudio(16_000, [abortChannels]))
    await settleLateDecoder()
    expect(Array.from(abortChannels)).toEqual([0, 0])
  })

  it('bounds and wipes late compressed reads, rejects byte-length mismatch before decoder start, and does not await a hung close forever', async () => {
    vi.useFakeTimers()
    const lateBytes = Uint8Array.from([9, 8, 7, 6]).buffer
    let resolveLateRead: ((value: ArrayBuffer) => void) | undefined
    const lateRead = decodeBrowserVoiceAudio(
      browserFile(async () => await new Promise<ArrayBuffer>((resolve) => { resolveLateRead = resolve })),
      undefined,
      () => failingDecoder(),
      async () => ({ duration: 1 }),
      { readTimeoutMs: 25 },
    )
    await waitForDecoderStart(() => resolveLateRead)
    const lateExpectation = expect(lateRead).rejects.toMatchObject({ code: 'read-timeout' })
    await vi.advanceTimersByTimeAsync(25)
    await lateExpectation
    resolveLateRead?.(lateBytes)
    await settleLateDecoder()
    expect(Array.from(new Uint8Array(lateBytes))).toEqual([0, 0, 0, 0])

    let decoderStarted = false
    const mismatchBytes = Uint8Array.from([1, 2, 3]).buffer
    await expect(decodeBrowserVoiceAudio(
      browserFile(() => mismatchBytes),
      undefined,
      () => ({ decodeAudioData: async () => { decoderStarted = true; return decodedAudio(16_000, [new Float32Array([1])]) } }),
      async () => ({ duration: 1 }),
    )).rejects.toMatchObject({ code: 'decoder-failed' })
    expect(decoderStarted).toBe(false)
    expect(Array.from(new Uint8Array(mismatchBytes))).toEqual([0, 0, 0])

    const never = new Promise<void>(() => {})
    const hungClose = decodeBrowserVoiceAudio(
      browserFile(() => new Uint8Array([1, 2, 3, 4]).buffer),
      undefined,
      () => ({ decodeAudioData: async () => { throw new Error('decoder failed') }, close: () => never }),
      async () => ({ duration: 1 }),
      { closeTimeoutMs: 25 },
    )
    const hungExpectation = expect(hungClose).rejects.toMatchObject({ code: 'decoder-failed' })
    await vi.advanceTimersByTimeAsync(25)
    await hungExpectation
  })

  it('rejects non-finite browser PCM before worker use and wipes its transient resample output', async () => {
    const fills = vi.spyOn(Float32Array.prototype, 'fill')
    await expect(resampleVoiceAudio(decodedAudio(16_000, [new Float32Array([.25, Number.NaN])]))).rejects.toMatchObject({ code: 'decoder-failed' })
    await expect(resampleVoiceAudio(decodedAudio(16_000, [new Float32Array([.25, Number.POSITIVE_INFINITY])]))).rejects.toMatchObject({ code: 'decoder-failed' })
    expect(fills).toHaveBeenCalledWith(0)
  })

  it('rejects inconsistent decoded AudioBuffer duration before worker use', async () => {
    const audio = decodedAudio(16_000, [new Float32Array([.25, -.25])])
    const inconsistent = { ...audio, duration: audio.duration + VOICE_DECODED_DURATION_TOLERANCE_SECONDS + .01 }
    await expect(resampleVoiceAudio(inconsistent)).rejects.toMatchObject({ code: 'decoder-failed' })
  })

  it('normalizes explicit transcript segments without retaining blank lines', async () => {
    expect(transcriptText([{ text: ' hello ' }, { text: '' }, { text: 'world ' }])).toBe('hello\nworld')
    await expect(resampleVoiceAudio(decodedAudio(8_000, [new Float32Array([0, 1])]))).resolves.toEqual(new Float32Array([0, .5, 1, 1]))
  })
})

function fileLike(name: string, type: string, size: number): VoiceFileLike {
  return { name, type, size, slice: () => new Blob() }
}

function browserFile(read: () => ArrayBuffer | Promise<ArrayBuffer>): VoiceFileLike {
  return {
    name: 'memo.mp3',
    type: 'audio/mpeg',
    size: 4,
    slice: () => ({ arrayBuffer: async () => read() }) as Blob,
  }
}

async function settleLateDecoder(): Promise<void> {
  // decodeAudioData is adopted through the worker's Promise chain, so let the
  // deliberately late value pass every microtask boundary before inspecting it.
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve()
}

async function waitForDecoderStart(getter: () => unknown): Promise<void> {
  for (let turn = 0; turn < 12 && !getter(); turn += 1) await Promise.resolve()
  expect(getter()).toBeTypeOf('function')
}

function failingDecoder(): VoiceAudioDecoder {
  return { decodeAudioData: async () => { throw new Error('not reached') } }
}

function decodedAudio(sampleRate: number, channels: Float32Array[]): VoiceDecodedAudio {
  return {
    sampleRate,
    numberOfChannels: channels.length,
    length: channels[0]?.length ?? 0,
    duration: (channels[0]?.length ?? 0) / sampleRate,
    getChannelData: (index) => channels[index] ?? new Float32Array(),
  }
}

function wavHeader(format: 1 | 3, channels: 1 | 2, sampleRate: number, bits: 16 | 32, dataBytes: number): Uint8Array {
  const formatChunk = fmtChunk(format, channels, sampleRate, bits)
  const dataHeader = chunkHeader('data', dataBytes)
  const output = new Uint8Array(12 + formatChunk.byteLength + dataHeader.byteLength)
  writeAscii(output, 0, 'RIFF')
  new DataView(output.buffer).setUint32(4, 4 + formatChunk.byteLength + dataHeader.byteLength + dataBytes + (dataBytes % 2), true)
  writeAscii(output, 8, 'WAVE')
  output.set(formatChunk, 12)
  output.set(dataHeader, 12 + formatChunk.byteLength)
  return output
}

function fmtChunk(format: 1 | 3, channels: 1 | 2, sampleRate: number, bits: 16 | 32): Uint8Array {
  const body = new Uint8Array(16)
  const view = new DataView(body.buffer)
  view.setUint16(0, format, true)
  view.setUint16(2, channels, true)
  view.setUint32(4, sampleRate, true)
  view.setUint32(8, sampleRate * channels * (bits / 8), true)
  view.setUint16(12, channels * (bits / 8), true)
  view.setUint16(14, bits, true)
  return chunk('fmt ', body)
}

function pcm16(values: number[]): Uint8Array {
  const output = new Uint8Array(values.length * 2)
  const view = new DataView(output.buffer)
  values.forEach((value, index) => view.setInt16(index * 2, value, true))
  return output
}

function riff(chunks: Uint8Array[]): Uint8Array {
  const body = concatBytes([asciiBytes('WAVE'), ...chunks])
  const output = new Uint8Array(8 + body.byteLength)
  writeAscii(output, 0, 'RIFF')
  new DataView(output.buffer).setUint32(4, body.byteLength, true)
  output.set(body, 8)
  return output
}

function chunk(id: string, body: Uint8Array): Uint8Array {
  return concatBytes([chunkHeader(id, body.byteLength), body, ...(body.byteLength % 2 ? [new Uint8Array(1)] : [])])
}

function chunkHeader(id: string, bytes: number): Uint8Array {
  const header = new Uint8Array(8)
  writeAscii(header, 0, id)
  new DataView(header.buffer).setUint32(4, bytes, true)
  return header
}

function asciiBytes(value: string): Uint8Array {
  const output = new Uint8Array(value.length)
  writeAscii(output, 0, value)
  return output
}

function writeAscii(output: Uint8Array, offset: number, value: string): void {
  for (let index = 0; index < value.length; index += 1) output[offset + index] = value.charCodeAt(index)
}

function u32(value: number): Uint8Array {
  const output = new Uint8Array(4)
  new DataView(output.buffer).setUint32(0, value, true)
  return output
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const output = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0))
  let offset = 0
  for (const part of parts) {
    output.set(part, offset)
    offset += part.byteLength
  }
  return output
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

function headerRead(header: Uint8Array, fileSize: number): ArrayBuffer {
  const output = new Uint8Array(Math.min(fileSize, VOICE_MAX_WAV_HEADER_BYTES))
  output.set(header)
  return toArrayBuffer(output)
}
