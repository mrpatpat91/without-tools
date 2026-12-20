import { describe, expect, it, vi } from 'vitest'
import { LOCAL_AUDIO_MAX_OUTPUT_BYTES } from './local-media-policy'
import {
  LOCAL_MEDIA_STALL_TIMEOUT_MS,
  WAV_HEADER_BYTES,
  awaitLocalMediaAction,
  assertLocalVideoCallbackGeometry,
  assertLocalVideoVerificationOptions,
  assertWavDataBytes,
  classifyLocalVideoCallbackTimestamp,
  classifyLocalVideoFrameTimestamp,
  drawVideoSocial,
  inspectWavHeader,
  localMediaStalled,
  observeLocalSourceAudioEvidence,
  observeLocalWavSourceTime,
  resolveLocalSourceAudioCapture,
  validateLocalWavPlaybackTime,
  validateLocalPcmLayout,
  wavBlob,
  wipeLocalPcmChunks,
} from './local-media'

describe('first-party WAV writer', () => {
  it('writes an inspectable 16-bit PCM WAV with exact sample duration', async () => {
    const blob = wavBlob([new Int16Array([0, 10_000, -10_000, 32_767]), new Int16Array([1, -1])], 2, 48_000)
    expect(blob.type).toBe('audio/wav')
    const header = inspectWavHeader(await blob.arrayBuffer())
    expect(header).toEqual({ channels: 2, sampleRate: 48_000, dataBytes: 12, duration: 3 / 48_000 })
  })

  it('rejects malformed PCM and malformed headers instead of guessing', async () => {
    expect(() => wavBlob([new Int16Array([1, 2, 3])], 2, 48_000)).toThrow(/PCM/i)
    const valid = await wavBlob([new Int16Array([1, 2])], 1, 44_100).arrayBuffer()
    new DataView(valid).setUint32(4, 0, true)
    expect(() => inspectWavHeader(valid)).toThrow(/invalid/i)
  })

  it('does not let data sizes wrap past the local result envelope', () => {
    expect(() => assertWavDataBytes(LOCAL_AUDIO_MAX_OUTPUT_BYTES - WAV_HEADER_BYTES)).not.toThrow()
    expect(() => assertWavDataBytes(LOCAL_AUDIO_MAX_OUTPUT_BYTES - WAV_HEADER_BYTES + 1)).toThrow(/limit/i)
    expect(() => assertWavDataBytes(Number.MAX_SAFE_INTEGER + 1)).toThrow(/limit/i)
  })

  it('uses a callback-based watchdog and clears retained PCM on cancellation/error cleanup', () => {
    expect(localMediaStalled(100, 100 + LOCAL_MEDIA_STALL_TIMEOUT_MS)).toBe(false)
    expect(localMediaStalled(100, 101 + LOCAL_MEDIA_STALL_TIMEOUT_MS)).toBe(true)
    expect(() => localMediaStalled(20, 10)).toThrow(/watchdog/i)
    const chunks = [new Int16Array([1, -2, 3]), new Int16Array([4, -5])]
    wipeLocalPcmChunks(chunks)
    expect(chunks.flatMap((chunk) => [...chunk])).toEqual([0, 0, 0, 0, 0])
  })

  it('keeps source-range clock checks separate from the PCM callback timeline', () => {
    const paused = observeLocalWavSourceTime(.5, .5, .5, 1, 4096 / 48_000)
    expect(paused).toBe('repeated')
    const advancing = observeLocalWavSourceTime(.5, .586, .5, 1, 4096 / 48_000)
    expect(advancing).toBe('advanced')
    // Several genuine 4096-sample blocks may see the same media/UI clock.
    // Their AudioContext playback timeline still advances one block at a time.
    expect(validateLocalWavPlaybackTime(undefined, 3, 4096, 48_000)).toBe(3)
    expect(validateLocalWavPlaybackTime(3, 3 + 4096 / 48_000, 4096, 48_000)).toBeCloseTo(3 + 4096 / 48_000)
    expect(validateLocalWavPlaybackTime(3 + 4096 / 48_000, 3 + 2 * 4096 / 48_000, 4096, 48_000)).toBeCloseTo(3 + 2 * 4096 / 48_000)
    expect(() => validateLocalWavPlaybackTime(3, 3, 4096, 48_000)).toThrow(/timeline/i)
    expect(() => validateLocalWavPlaybackTime(3, 2.9, 4096, 48_000)).toThrow(/timeline/i)
    expect(() => validateLocalWavPlaybackTime(3, 3.5, 4096, 48_000)).toThrow(/timeline/i)
    expect(() => observeLocalWavSourceTime(.5, .45, .5, 1, 4096 / 48_000)).toThrow(/before|backwards/i)
    expect(() => observeLocalWavSourceTime(.8, .6, .5, 1, 4096 / 48_000)).toThrow(/backwards/i)
    expect(() => observeLocalWavSourceTime(.9, 1.3, .5, 1, 4096 / 48_000)).toThrow(/outside/i)
    expect(localMediaStalled(0, LOCAL_MEDIA_STALL_TIMEOUT_MS + 1)).toBe(true)
  })

  it('distinguishes proven trackless video from a capture path with unknown audio evidence', () => {
    const media = {} as HTMLMediaElement & { audioTracks?: { length: number }, webkitAudioDecodedByteCount?: number, webkitVideoDecodedByteCount?: number }
    expect(observeLocalSourceAudioEvidence(media)).toBe('unknown')
    media.webkitAudioDecodedByteCount = 128
    media.webkitVideoDecodedByteCount = 1
    expect(observeLocalSourceAudioEvidence(media)).toBe('present')
    media.webkitAudioDecodedByteCount = 0
    expect(observeLocalSourceAudioEvidence(media)).toBe('unknown')
    media.audioTracks = { length: 1 }
    expect(observeLocalSourceAudioEvidence(media)).toBe('present')
    media.audioTracks = { length: 0 }
    expect(observeLocalSourceAudioEvidence(media)).toBe('absent')
    expect(resolveLocalSourceAudioCapture('absent', 0)).toBe(false)
    expect(resolveLocalSourceAudioCapture('present', 1)).toBe(true)
    expect(resolveLocalSourceAudioCapture('unknown', 1)).toBe(true)
    expect(() => resolveLocalSourceAudioCapture('present', 0)).toThrow(/preserve/i)
    expect(() => resolveLocalSourceAudioCapture('unknown', 0)).toThrow(/establish/i)
  })

  it('fixes WAV layout at the first callback and rejects channel/rate switches', () => {
    expect(validateLocalPcmLayout(undefined, undefined, 1, 48_000)).toEqual({ channels: 1, sampleRate: 48_000 })
    expect(validateLocalPcmLayout(2, 48_000, 2, 48_000)).toEqual({ channels: 2, sampleRate: 48_000 })
    expect(() => validateLocalPcmLayout(1, 48_000, 2, 48_000)).toThrow(/layout/i)
    expect(() => validateLocalPcmLayout(2, 48_000, 1, 48_000)).toThrow(/layout/i)
    expect(() => validateLocalPcmLayout(2, 48_000, 2, 44_100)).toThrow(/layout/i)
  })

  it('bounds a hung browser media action and observes a late rejection', async () => {
    const controller = new AbortController()
    const late = new Promise<void>((_resolve, reject) => setTimeout(() => reject(new Error('late')), 20))
    const action = awaitLocalMediaAction(() => late, controller.signal, 100)
    controller.abort()
    await expect(action).rejects.toMatchObject({ name: 'AbortError' })
    await new Promise((resolve) => setTimeout(resolve, 30))
    await expect(awaitLocalMediaAction(() => new Promise<void>(() => undefined), undefined, 1)).rejects.toThrow(/begin/i)
  })

  it('centre-crops social fill without huge destination rectangles and rejects unrepresentable fit', () => {
    const drawImage = vi.fn()
    const context = { fillStyle: '', fillRect: vi.fn(), drawImage } as unknown as CanvasRenderingContext2D
    const vertical = { videoWidth: 1, videoHeight: 4096 } as HTMLVideoElement
    drawVideoSocial(context, vertical, 1080, 1080, 'fill')
    expect(drawImage).toHaveBeenCalledTimes(1)
    expect(drawImage.mock.calls[0]).toHaveLength(9)
    expect(drawImage.mock.calls[0].slice(-4)).toEqual([0, 0, 1080, 1080])
    expect(() => drawVideoSocial(context, vertical, 1080, 1080, 'fit')).toThrow(/aspect ratio/i)
  })

  it('accepts advancing frame timestamps, ignores duplicates and rejects backwards callbacks', () => {
    expect(classifyLocalVideoFrameTimestamp(.5, Number.NEGATIVE_INFINITY)).toBe('accept')
    expect(classifyLocalVideoFrameTimestamp(.5, .5)).toBe('duplicate')
    expect(classifyLocalVideoFrameTimestamp(.5004, .5)).toBe('duplicate')
    expect(classifyLocalVideoFrameTimestamp(.501, .5)).toBe('accept')
    expect(() => classifyLocalVideoFrameTimestamp(.49, .5)).toThrow(/backwards/i)
    expect(classifyLocalVideoCallbackTimestamp(.466, .5, .5)).toBe('before-range')
    expect(classifyLocalVideoCallbackTimestamp(.6, .5, .5)).toBe('accept')
    expect(() => classifyLocalVideoCallbackTimestamp(.4, .5, .6)).toThrow(/backwards/i)
  })

  it('validates callback geometry before duplicate or out-of-range frames can be ignored', () => {
    const source = { width: 1920, height: 1080 }
    const callback = { width: 1920, height: 1080 }
    expect(assertLocalVideoCallbackGeometry(source, source, undefined, callback)).toEqual(callback)
    expect(classifyLocalVideoCallbackTimestamp(.5, .5, .5)).toBe('duplicate')
    expect(() => assertLocalVideoCallbackGeometry(source, source, callback, { width: 1280, height: 720 })).toThrow(/changed/i)
    expect(() => assertLocalVideoCallbackGeometry(source, source, callback, { width: 4097, height: 1080 })).toThrow(/edge/i)
    expect(() => assertLocalVideoCallbackGeometry(source, { width: 1280, height: 720 }, callback, callback)).toThrow(/changed/i)
  })

  it('rejects unsafe video verifier expectations before browser decode', () => {
    expect(() => assertLocalVideoVerificationOptions({ width: 1920, height: 1080, expectedDuration: 600, audio: true })).not.toThrow()
    expect(() => assertLocalVideoVerificationOptions({ width: 4096, height: 2160, expectedDuration: 1, audio: false })).toThrow(/output|pixel/i)
    expect(() => assertLocalVideoVerificationOptions({ width: 4096, height: 2160, expectedDuration: 1, audio: false, allowSourceDimensions: true })).not.toThrow()
    expect(() => assertLocalVideoVerificationOptions({ width: 4096, height: 2161, expectedDuration: 1, audio: false, allowSourceDimensions: true })).toThrow(/pixel/i)
    expect(() => assertLocalVideoVerificationOptions({ width: 1920, height: 1080, expectedDuration: 1, audio: false, allowSourceDimensions: 'yes' as never })).toThrow(/verification/i)
    expect(() => assertLocalVideoVerificationOptions({ width: 1920, height: 1080, expectedDuration: Number.NaN, audio: true })).toThrow(/verification/i)
    expect(() => assertLocalVideoVerificationOptions({ width: 1920, height: 1080, expectedDuration: 1, durationTolerance: 6, audio: true })).toThrow(/verification/i)
  })
})
