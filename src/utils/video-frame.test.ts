import { describe, expect, it } from 'vitest'
import {
  computeBurstTimestamps,
  computeSafeFrameDimensions,
  formatFrameTimestamp,
  formatFrameTimestampSlug,
  frameFilename,
  stepTimestamp,
} from './video-frame'

describe('formatFrameTimestamp', () => {
  it('formats standard MM:SS.mmm timestamps', () => {
    expect(formatFrameTimestamp(0)).toBe('00:00.000')
    expect(formatFrameTimestamp(83.45)).toBe('01:23.450')
    expect(formatFrameTimestamp(5.007)).toBe('00:05.007')
  })

  it('formats timestamps >= 1 hour as HH:MM:SS.mmm', () => {
    expect(formatFrameTimestamp(3661.25)).toBe('01:01:01.250')
  })

  it('clamps negative and non-finite inputs to 00:00.000', () => {
    expect(formatFrameTimestamp(-12)).toBe('00:00.000')
    expect(formatFrameTimestamp(Number.NaN)).toBe('00:00.000')
    expect(formatFrameTimestamp(Number.POSITIVE_INFINITY)).toBe('00:00.000')
  })
})

describe('formatFrameTimestampSlug', () => {
  it('produces filename-safe slugs', () => {
    expect(formatFrameTimestampSlug(0)).toBe('00m00s000ms')
    expect(formatFrameTimestampSlug(83.45)).toBe('01m23s450ms')
    expect(formatFrameTimestampSlug(3661.25)).toBe('01h01m01s250ms')
  })
})

describe('computeBurstTimestamps', () => {
  it('computes evenly spaced interior timestamps avoiding 0 and duration', () => {
    const stamps = computeBurstTimestamps(70, 6)
    expect(stamps).toEqual([10, 20, 30, 40, 50, 60])
    expect(stamps[0]).toBeGreaterThan(0)
    expect(stamps[stamps.length - 1]).toBeLessThan(70)
  })

  it('handles single-frame burst at midpoint', () => {
    expect(computeBurstTimestamps(12, 1)).toEqual([6])
  })

  it('returns empty array for invalid duration or count', () => {
    expect(computeBurstTimestamps(0, 6)).toEqual([])
    expect(computeBurstTimestamps(-5, 6)).toEqual([])
    expect(computeBurstTimestamps(Number.NaN, 6)).toEqual([])
    expect(computeBurstTimestamps(10, 0)).toEqual([])
    expect(computeBurstTimestamps(10, -2)).toEqual([])
  })
})

describe('stepTimestamp', () => {
  it('steps forward and backward within [0, duration]', () => {
    expect(stepTimestamp(10, 1, 60)).toBe(11)
    expect(stepTimestamp(10, -1, 60)).toBe(9)
    expect(stepTimestamp(10, 1 / 30, 60)).toBe(10.033)
    expect(stepTimestamp(10, -1 / 30, 60)).toBe(9.967)
  })

  it('clamps at 0 and duration', () => {
    expect(stepTimestamp(0.2, -1, 60)).toBe(0)
    expect(stepTimestamp(59.8, 1, 60)).toBe(60)
    expect(stepTimestamp(Number.NaN, 1, 60)).toBe(1)
  })
})

describe('frameFilename', () => {
  it('builds sanitized filenames with timestamp slug and chosen extension', () => {
    expect(frameFilename('vacation.mp4', 83.45, 'png')).toBe('vacation-frame-01m23s450ms.png')
    expect(frameFilename('clip.final.mov', 5.5, 'jpg')).toBe('clip.final-frame-00m05s500ms.jpg')
    expect(frameFilename('demo.webm', 0, 'webp')).toBe('demo-frame-00m00s000ms.webp')
  })

  it('sanitizes unsafe path characters and empty names', () => {
    expect(frameFilename('../secret/clip.mp4', 1, 'png')).toBe('secret-clip-frame-00m01s000ms.png')
    expect(frameFilename('   ', 2, 'png')).toBe('video-frame-00m02s000ms.png')
  })
})

describe('computeSafeFrameDimensions', () => {
  it('keeps 4K UHD (3840x2160) at full native resolution', () => {
    expect(computeSafeFrameDimensions(3840, 2160)).toEqual({
      width: 3840,
      height: 2160,
      downscaled: false,
    })
  })

  it('downscales oversized 8K frames to fit max edge and pixel budget', () => {
    const result = computeSafeFrameDimensions(7680, 4320)
    expect(result.downscaled).toBe(true)
    expect(result.width).toBe(4096)
    expect(result.height).toBe(2304)
  })
})
