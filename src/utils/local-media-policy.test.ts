import { describe, expect, it } from 'vitest'
import {
  LOCAL_AUDIO_MAX_DECODED_BYTES,
  LOCAL_GIF_MAX_FRAMES,
  LOCAL_VIDEO_MAX_FRAMES,
  assertGifPlan,
  assertLocalAudioMetadata,
  assertLocalVideoOutputSize,
  assertLocalVideoMetadata,
  assertStableLocalVideoGeometry,
  chooseVideoRecorderFormat,
  estimateVideoBitrate,
  fitGifOutput,
  fitVideoOutput,
  nextObservedFrameCount,
  parseMediaTime,
  wouldExceedOutputBytes,
} from './local-media-policy'

describe('local media decoded envelopes', () => {
  it('keeps compressed byte limits separate from decoded video dimensions and duration', () => {
    expect(() => assertLocalVideoMetadata({ duration: 600, width: 4096, height: 2160 })).not.toThrow()
    expect(() => assertLocalVideoMetadata({ duration: 600, width: 4097, height: 2160 })).toThrow(/edge/i)
    expect(() => assertLocalVideoMetadata({ duration: 1, width: 4096, height: 1 })).not.toThrow()
    expect(() => assertLocalVideoMetadata({ duration: 1, width: 8_847_360, height: 1 })).toThrow(/edge/i)
    expect(() => assertLocalVideoMetadata({ duration: 600.001, width: 1280, height: 720 })).toThrow(/duration/i)
    expect(() => assertLocalVideoMetadata({ duration: 10, width: 10_000, height: 10_000 })).toThrow(/edge/i)
    expect(() => assertLocalVideoMetadata({ duration: Infinity, width: 10, height: 10 })).toThrow(/metadata/i)
    expect(() => assertLocalVideoMetadata({ duration: 1, width: Number.MAX_SAFE_INTEGER, height: 2 })).toThrow(/safely/i)
  })

  it('rejects audio bombs by channel, sample, duration and decoded PCM budgets', () => {
    expect(() => assertLocalAudioMetadata({ duration: 300, channels: 2, sampleRate: 48_000, decodedBytes: LOCAL_AUDIO_MAX_DECODED_BYTES })).not.toThrow()
    expect(() => assertLocalAudioMetadata({ duration: 301, channels: 2, sampleRate: 48_000, decodedBytes: 1 })).toThrow(/duration/i)
    expect(() => assertLocalAudioMetadata({ duration: 1, channels: 3, sampleRate: 48_000, decodedBytes: 1 })).toThrow(/channel/i)
    expect(() => assertLocalAudioMetadata({ duration: 1, channels: 2, sampleRate: 96_000, decodedBytes: 1 })).toThrow(/sample/i)
    expect(() => assertLocalAudioMetadata({ duration: 1, channels: 2, sampleRate: 48_000, decodedBytes: LOCAL_AUDIO_MAX_DECODED_BYTES + 1 })).toThrow(/memory/i)
  })

  it('fits output sizes in the pixel envelopes and makes video dimensions encoder-friendly', () => {
    expect(fitVideoOutput(3840, 2160)).toEqual({ width: 1920, height: 1080 })
    expect(fitVideoOutput(333, 111)).toEqual({ width: 332, height: 110 })
    expect(() => fitVideoOutput(4096, 1)).toThrow(/aspect ratio/i)
    expect(() => fitVideoOutput(1, 4096)).toThrow(/aspect ratio/i)
    expect(() => fitVideoOutput(4096, 2)).toThrow(/aspect ratio/i)
    expect(() => fitVideoOutput(2, 4096)).toThrow(/aspect ratio/i)
    expect(fitGifOutput(1080, 1920, 720)).toEqual({ width: 360, height: 640 })
    expect(() => fitGifOutput(1, 4096, 640)).toThrow(/aspect ratio/i)
    expect(() => fitGifOutput(4096, 1, 640)).toThrow(/aspect ratio/i)
    expect(() => fitGifOutput(1, 1, 0)).toThrow(RangeError)
    expect(() => fitVideoOutput(Number.MAX_SAFE_INTEGER, 2)).toThrow(/safely/i)
    expect(() => assertLocalVideoOutputSize(1920, 1080)).not.toThrow()
    expect(() => assertLocalVideoOutputSize(1921, 1080)).toThrow(/edge/i)
    expect(() => assertLocalVideoOutputSize(1920, 1)).toThrow(/dimensions/i)
    expect(() => assertLocalVideoOutputSize(1918, 1081)).not.toThrow()
    expect(() => assertLocalVideoOutputSize(1920, 1920)).toThrow(/pixel/i)
    expect(() => assertLocalVideoOutputSize(1, 2_073_600)).toThrow(/dimensions/i)
    expect(() => assertLocalVideoOutputSize(Number.MAX_SAFE_INTEGER, 2)).toThrow(/safely/i)
  })

  it('rejects dynamic decoded-dimension changes and caps callback geometry independently', () => {
    expect(() => assertStableLocalVideoGeometry({ width: 1920, height: 1080 }, { width: 1920, height: 1080 })).not.toThrow()
    expect(() => assertStableLocalVideoGeometry({ width: 1920, height: 1080 }, { width: 1280, height: 720 })).toThrow(/changed/i)
    expect(() => assertStableLocalVideoGeometry({ width: 1920, height: 1080 }, { width: 4097, height: 1080 })).toThrow(/edge/i)
  })

  it('counts delivered decoded frames rather than predicting them from a nominal FPS', () => {
    expect(nextObservedFrameCount(LOCAL_VIDEO_MAX_FRAMES - 1)).toBe(LOCAL_VIDEO_MAX_FRAMES)
    expect(() => nextObservedFrameCount(LOCAL_VIDEO_MAX_FRAMES)).toThrow(/frame/i)
    expect(() => assertGifPlan(0, 30, LOCAL_GIF_MAX_FRAMES)).not.toThrow()
    expect(() => assertGifPlan(0, 30, LOCAL_GIF_MAX_FRAMES + 1)).toThrow(/frame/i)
  })

  it('checks each output chunk before retaining it', () => {
    expect(wouldExceedOutputBytes(99, 1, 100)).toBe(false)
    expect(wouldExceedOutputBytes(99, 2, 100)).toBe(true)
    expect(() => wouldExceedOutputBytes(-1, 1, 10)).toThrow(RangeError)
    expect(() => wouldExceedOutputBytes(Number.MAX_SAFE_INTEGER, 1, Number.MAX_SAFE_INTEGER)).not.toThrow()
  })

  it('uses only actually reported browser recorder profiles', () => {
    const supported = (mime: string): boolean => mime === 'video/webm;codecs=vp8,opus'
    expect(chooseVideoRecorderFormat(supported, { audio: true })).toEqual({ mime: 'video/webm;codecs=vp8,opus', extension: '.webm', audio: true })
    expect(chooseVideoRecorderFormat(supported, { audio: true, preferredExtension: '.mp4' })).toBeUndefined()
    expect(chooseVideoRecorderFormat(supported, { audio: false })).toBeUndefined()
    expect(chooseVideoRecorderFormat(() => false, { audio: true })).toBeUndefined()
  })

  it('parses exact human media ranges without accepting malformed clock values', () => {
    expect(parseMediaTime('01:02.5')).toBe(62.5)
    expect(parseMediaTime('1:02:03,125')).toBe(3723.125)
    expect(parseMediaTime('1:60')).toBeNull()
    expect(parseMediaTime('1:2:3:4')).toBeNull()
    expect(parseMediaTime('12e4')).toBeNull()
  })

  it('plans conservative target bitrates and never returns a non-positive recorder value', () => {
    expect(estimateVideoBitrate(16 * 1024 * 1024, 60, true)).toBeGreaterThan(120_000)
    expect(estimateVideoBitrate(1, 600, false)).toBe(120_000)
    expect(() => estimateVideoBitrate(0, 1, false)).toThrow(RangeError)
    expect(() => estimateVideoBitrate(Number.MAX_SAFE_INTEGER, 1, false)).toThrow(/safely/i)
  })
})
