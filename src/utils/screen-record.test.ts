import { describe, expect, it } from 'vitest'
import {
  SCREEN_RECORDING_MAX_BYTES,
  SCREEN_RECORDING_MAX_DURATION_MS,
  createRecordingTimer,
  formatRecordingDuration,
  isIosOrIpadOs,
  preferredScreenRecordingMime,
  screenRecordingExtension,
  screenRecordingLimit,
  screenRecordingName,
} from './screen-record'

describe('screen recording policy', () => {
  it('selects the first browser-supported local container', () => {
    expect(preferredScreenRecordingMime((mime) => mime.includes('vp8'))).toBe('video/webm;codecs=vp8,opus')
    expect(preferredScreenRecordingMime(() => false)).toBeUndefined()
  })

  it('uses the actual recorder MIME type for the extension', () => {
    expect(screenRecordingExtension('video/mp4;codecs=h264,aac')).toBe('.mp4')
    expect(screenRecordingExtension('video/webm;codecs=vp9,opus')).toBe('.webm')
    expect(screenRecordingName(new Date(2026, 7, 11, 9, 5), 'video/webm', 'en'))
      .toBe('screen-recording-20260811-0905.webm')
  })

  it('stops before a chunk can exceed the bounded in-memory output', () => {
    expect(screenRecordingLimit(SCREEN_RECORDING_MAX_BYTES - 1, 1, 0)).toBeNull()
    expect(screenRecordingLimit(SCREEN_RECORDING_MAX_BYTES - 1, 2, 0)).toBe('size')
    expect(screenRecordingLimit(0, 1, SCREEN_RECORDING_MAX_DURATION_MS)).toBe('duration')
    expect(() => screenRecordingLimit(-1, 0, 0)).toThrow(RangeError)
  })

  it('detects iOS and iPadOS browsers for the Control Center tip', () => {
    expect(isIosOrIpadOs('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')).toBe(true)
    expect(isIosOrIpadOs('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5)).toBe(true)
    expect(isIosOrIpadOs('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 0)).toBe(false)
    expect(isIosOrIpadOs('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Win32', 0)).toBe(false)
  })

  it('pauses and resumes the recording timer without counting paused intervals', () => {
    const timer = createRecordingTimer()
    timer.start(1_000)
    expect(timer.elapsed(6_000)).toBe(5_000)
    timer.pause(6_000)
    expect(timer.isPaused()).toBe(true)
    expect(timer.elapsed(20_000)).toBe(5_000)
    timer.resume(20_000)
    expect(timer.isPaused()).toBe(false)
    expect(timer.elapsed(23_000)).toBe(8_000)
    expect(timer.remaining(23_000, 10_000)).toBe(2_000)
    expect(formatRecordingDuration(65_000)).toBe('01:05')
  })
})
