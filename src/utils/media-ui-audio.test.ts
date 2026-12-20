import { describe, expect, it } from 'vitest'
import { inspectWavHeader } from './local-media'
import {
  NORMALIZE_TARGET_PEAK,
  applyGainAndFades,
  computeWaveformPeaks,
  dbToLinear,
  fadeEnvelopeGain,
  floatChannelsToWavBlob,
  normalizeFloatChannels,
  resolveFadeDurations,
} from './media-ui-audio'

describe('instant audio DSP, fades, normalization and waveform peaks', () => {
  it('converts decibels to linear gain accurately', () => {
    expect(dbToLinear(0)).toBeCloseTo(1, 6)
    expect(dbToLinear(6)).toBeCloseTo(1.995262, 5)
    expect(dbToLinear(-6)).toBeCloseTo(0.501187, 5)
    expect(dbToLinear(-20)).toBeCloseTo(0.1, 6)
  })

  it('scales overlapping fade-in and fade-out proportionally to clip duration', () => {
    expect(resolveFadeDurations(10, 2, 3)).toEqual({ fadeIn: 2, fadeOut: 3 })
    const scaled = resolveFadeDurations(4, 3, 5)
    expect(scaled.fadeIn).toBeCloseTo(1.5, 6)
    expect(scaled.fadeOut).toBeCloseTo(2.5, 6)
    expect(scaled.fadeIn + scaled.fadeOut).toBeCloseTo(4, 6)
    expect(() => resolveFadeDurations(4, -1, 0)).toThrow(/non-negative/i)
  })

  it('applies linear fade-in, fade-out and dB gain to PCM samples', () => {
    expect(fadeEnvelopeGain(0, 10, 2, 2)).toBeCloseTo(0, 6)
    expect(fadeEnvelopeGain(1, 10, 2, 2)).toBeCloseTo(0.5, 6)
    expect(fadeEnvelopeGain(5, 10, 2, 2)).toBeCloseTo(1, 6)
    expect(fadeEnvelopeGain(9, 10, 2, 2)).toBeCloseTo(0.5, 6)
    expect(fadeEnvelopeGain(10, 10, 2, 2)).toBeCloseTo(0, 6)

    const sampleRate = 100
    const samples = new Float32Array(100).fill(0.5) // 1.0 s constant 0.5
    applyGainAndFades([samples], sampleRate, { gainDb: 6.0206, fadeIn: 0.2, fadeOut: 0.2 })
    // Start of fade-in is 0
    expect(samples[0]).toBeCloseTo(0, 4)
    // Midpoint of fade-in (sample 10 of 20) is ~0.5 * 2 * 0.5 = 0.5
    expect(samples[10]).toBeCloseTo(0.5, 2)
    // Plateau (sample 50) is ~0.5 * 2 = 1.0
    expect(samples[50]).toBeCloseTo(1.0, 2)
    // Midpoint of fade-out (sample 90) is ~0.5
    expect(samples[90]).toBeCloseTo(0.5, 2)
    // Last sample approaches 0
    expect(samples[99]).toBeLessThan(0.1)
  })

  it('normalizes peak across channels to -1 dBFS and handles silence safely', () => {
    const left = Float32Array.from([0.1, -0.25, 0.2])
    const right = Float32Array.from([-0.5, 0.25, 0.1])
    const result = normalizeFloatChannels([left, right])
    expect(result.normalized).toBe(true)
    expect(result.peak).toBeCloseTo(0.5, 6)
    expect(Math.abs(right[0])).toBeCloseTo(NORMALIZE_TARGET_PEAK, 5)
    expect(Math.abs(left[1])).toBeCloseTo(NORMALIZE_TARGET_PEAK / 2, 5)

    const silent = new Float32Array(10)
    expect(normalizeFloatChannels([silent])).toEqual({ peak: 0, normalized: false })
  })

  it('computes accurate multi-channel waveform peak buckets', () => {
    const ch0 = Float32Array.from([0.1, 0.2, 0.0, 0.0, 0.9, 0.4, 0.0, 0.0])
    const ch1 = Float32Array.from([0.0, -0.6, 0.0, -0.3, 0.1, 0.2, 0.0, -0.8])
    const peaks = computeWaveformPeaks([ch0, ch1], 4)
    expect(peaks.length).toBe(4)
    expect(peaks[0]).toBeCloseTo(0.6, 5)
    expect(peaks[1]).toBeCloseTo(0.3, 5)
    expect(peaks[2]).toBeCloseTo(0.9, 5)
    expect(peaks[3]).toBeCloseTo(0.8, 5)
  })

  it('encodes float channels to a valid 16-bit PCM WAV Blob', async () => {
    const ch0 = new Float32Array(480).fill(0.5)
    const ch1 = new Float32Array(480).fill(-0.5)
    const blob = floatChannelsToWavBlob([ch0, ch1], 48_000)
    expect(blob.type).toBe('audio/wav')
    const header = inspectWavHeader(await blob.arrayBuffer(), blob.size)
    expect(header.channels).toBe(2)
    expect(header.sampleRate).toBe(48_000)
    expect(header.dataBytes).toBe(480 * 2 * 2)
    expect(header.duration).toBeCloseTo(0.01, 6)
  })
})
