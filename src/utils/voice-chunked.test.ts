import { describe, expect, it, vi } from 'vitest'
import { VOICE_SAMPLE_RATE } from './voice'
import {
  formatSrt,
  formatVtt,
  mergeChunkSegments,
  planVoiceChunkWindows,
  transcribeVoiceChunked,
} from './voice-chunked'

describe('voice chunked inference & subtitle export', () => {
  it('keeps clips <= 30 s as a single window and splits longer clips with 2 s overlap', () => {
    const short = planVoiceChunkWindows(20 * VOICE_SAMPLE_RATE)
    expect(short).toHaveLength(1)
    expect(short[0]).toMatchObject({ startSample: 0, endSample: 20 * VOICE_SAMPLE_RATE, startMs: 0 })

    // 65 seconds → chunks: [0..30], [28..58], [56..65]
    const long = planVoiceChunkWindows(65 * VOICE_SAMPLE_RATE)
    expect(long).toHaveLength(3)
    expect(long.map((w) => [w.startMs, Math.round((w.endSample / VOICE_SAMPLE_RATE) * 1000)])).toEqual([
      [0, 30_000],
      [28_000, 58_000],
      [56_000, 65_000],
    ])
    // Keep boundaries meet seamlessly at overlap midpoints (29s and 57s).
    expect(long[0].keepUntilMs).toBe(29_000)
    expect(long[1].keepFromMs).toBe(29_000)
    expect(long[1].keepUntilMs).toBe(57_000)
    expect(long[2].keepFromMs).toBe(57_000)
  })

  it('merges overlapping chunks cleanly without duplicating boundary segments', () => {
    const windows = planVoiceChunkWindows(60 * VOICE_SAMPLE_RATE)
    const merged = mergeChunkSegments([
      {
        window: windows[0],
        segments: [
          { startMs: 1_000, endMs: 5_000, text: 'First sentence.' },
          { startMs: 28_500, endMs: 29_900, text: 'Overlap duplicate' }, // midpoint 29.2s >= 29s → dropped by chunk 0
        ],
      },
      {
        window: windows[1],
        segments: [
          { startMs: 500, endMs: 1_900, text: 'Overlap duplicate' }, // global 28.5s..29.9s, midpoint 29.2s >= 29s → kept by chunk 1
          { startMs: 10_000, endMs: 14_000, text: 'Second sentence.' },
        ],
      },
    ])
    expect(merged).toEqual([
      { startMs: 1_000, endMs: 5_000, text: 'First sentence.' },
      { startMs: 28_500, endMs: 29_900, text: 'Overlap duplicate' },
      { startMs: 38_000, endMs: 42_000, text: 'Second sentence.' },
    ])
  })

  it('runs multiple chunks sequentially and locks detected language after chunk 1', async () => {
    const pcm = new Float32Array(62 * VOICE_SAMPLE_RATE)
    const languagesSeen: string[] = []
    const chunkRunner = vi.fn(async (slice: Float32Array, language: string) => {
      languagesSeen.push(language)
      expect(slice.byteOffset).toBe(0)
      expect(slice.byteLength).toBe(slice.buffer.byteLength)
      return {
        language: 'de' as const,
        segments: [{ startMs: 2_000, endMs: 5_000, text: `Chunk ${languagesSeen.length}` }],
      }
    })
    const result = await transcribeVoiceChunked(pcm, 'auto', { transcribeChunk: chunkRunner })
    expect(chunkRunner).toHaveBeenCalledTimes(3)
    expect(languagesSeen).toEqual(['auto', 'de', 'de'])
    expect(result.language).toBe('de')
    expect(result.segments.map((s) => s.text)).toEqual(['Chunk 1', 'Chunk 2', 'Chunk 3'])
    expect(result.segments[1].startMs).toBe(30_000)
    expect(result.segments[2].startMs).toBe(58_000)
  })

  it('formats valid SRT and WebVTT subtitles with exact timestamps', () => {
    const segments = [
      { startMs: 1_250, endMs: 4_500, text: 'Hallo Welt.' },
      { startMs: 3_661_005, endMs: 3_665_120, text: 'Nach einer Stunde.' },
    ]
    expect(formatSrt(segments)).toBe(
      '1\n00:00:01,250 --> 00:00:04,500\nHallo Welt.\n\n2\n01:01:01,005 --> 01:01:05,120\nNach einer Stunde.\n',
    )
    expect(formatVtt(segments)).toBe(
      'WEBVTT\n\n00:00:01.250 --> 00:00:04.500\nHallo Welt.\n\n01:01:01.005 --> 01:01:05.120\nNach einer Stunde.\n',
    )
  })
})
