import {
  VOICE_SAMPLE_RATE,
  isVoiceLanguage,
  type VoiceDetectedLanguage,
  type VoiceLanguage,
} from './voice'
import {
  transcribeVoicePcm,
  type RunVoiceWorkerOptions,
  type VoiceTranscriptSegment,
  type VoiceTranscription,
  type VoiceWorkerProgress,
} from './voice-worker'

export const VOICE_CHUNK_SECONDS = 30
export const VOICE_CHUNK_OVERLAP_SECONDS = 2
export const VOICE_CHUNK_STRIDE_SECONDS = VOICE_CHUNK_SECONDS - VOICE_CHUNK_OVERLAP_SECONDS

export interface VoicePcmChunkWindow {
  readonly index: number
  readonly total: number
  readonly startSample: number
  readonly endSample: number
  readonly startMs: number
  readonly keepFromMs: number
  readonly keepUntilMs: number
}

export interface VoiceChunkedProgress extends VoiceWorkerProgress {
  readonly chunkIndex: number
  readonly totalChunks: number
}

export interface TranscribeVoiceChunkedOptions {
  signal?: AbortSignal
  onProgress?: (progress: VoiceChunkedProgress) => void
  transcribeChunk?: (
    pcm: Float32Array,
    language: VoiceLanguage,
    options: RunVoiceWorkerOptions,
  ) => Promise<VoiceTranscription>
}

/**
 * Partition mono 16 kHz PCM into 30-second overlapping windows (28 s stride,
 * 2 s overlap). Each window records a disjoint keep interval split at the
 * midpoint of every overlap so merged timestamps never duplicate or gap.
 */
export function planVoiceChunkWindows(
  sampleCount: number,
  sampleRate = VOICE_SAMPLE_RATE,
  chunkSeconds = VOICE_CHUNK_SECONDS,
  overlapSeconds = VOICE_CHUNK_OVERLAP_SECONDS,
): VoicePcmChunkWindow[] {
  if (!Number.isSafeInteger(sampleCount) || sampleCount < 1) return []
  const chunkSamples = Math.max(1, Math.round(chunkSeconds * sampleRate))
  const overlapSamples = Math.max(0, Math.min(Math.floor(chunkSamples / 2), Math.round(overlapSeconds * sampleRate)))
  const strideSamples = Math.max(1, chunkSamples - overlapSamples)
  if (sampleCount <= chunkSamples) {
    const durationMs = Math.round((sampleCount / sampleRate) * 1_000)
    return [{
      index: 0,
      total: 1,
      startSample: 0,
      endSample: sampleCount,
      startMs: 0,
      keepFromMs: 0,
      keepUntilMs: durationMs + 1,
    }]
  }

  const starts: number[] = []
  for (let start = 0; start < sampleCount; start += strideSamples) {
    starts.push(start)
    if (start + chunkSamples >= sampleCount) break
  }
  const total = starts.length
  const halfOverlapMs = Math.round((overlapSamples / sampleRate) * 500)
  return starts.map((startSample, index) => {
    const endSample = Math.min(sampleCount, startSample + chunkSamples)
    const startMs = Math.round((startSample / sampleRate) * 1_000)
    const endMs = Math.round((endSample / sampleRate) * 1_000)
    const keepFromMs = index === 0 ? 0 : startMs + halfOverlapMs
    const keepUntilMs = index === total - 1 ? endMs + 1 : endMs - halfOverlapMs
    return { index, total, startSample, endSample, startMs, keepFromMs, keepUntilMs }
  })
}

/**
 * Shift local chunk segments onto the global timeline and trim overlap zones
 * using each segment's midpoint so speech across a chunk boundary appears once.
 */
export function mergeChunkSegments(
  chunks: readonly { window: VoicePcmChunkWindow; segments: readonly VoiceTranscriptSegment[] }[],
): VoiceTranscriptSegment[] {
  const merged: VoiceTranscriptSegment[] = []
  for (const { window, segments } of chunks) {
    for (const segment of segments) {
      const text = segment.text.trim()
      if (!text) continue
      const globalStart = Math.max(0, window.startMs + segment.startMs)
      const globalEnd = Math.max(globalStart, window.startMs + segment.endMs)
      const midpoint = (globalStart + globalEnd) / 2
      if (midpoint < window.keepFromMs || midpoint >= window.keepUntilMs) continue
      const previous = merged[merged.length - 1]
      if (previous && previous.text.toLowerCase() === text.toLowerCase() && globalStart - previous.endMs <= 1_500) {
        continue
      }
      merged.push({
        startMs: previous ? Math.max(previous.endMs, globalStart) : globalStart,
        endMs: Math.max(previous ? Math.max(previous.endMs, globalStart) : globalStart, globalEnd),
        text,
      })
    }
  }
  return merged
}

/**
 * Transcribe arbitrarily long (up to 30 min) mono 16 kHz PCM by running the
 * pinned single-thread whisper.cpp worker on 30-second overlapping chunks.
 */
export async function transcribeVoiceChunked(
  pcm: Float32Array,
  language: VoiceLanguage,
  options: TranscribeVoiceChunkedOptions = {},
): Promise<VoiceTranscription> {
  const runChunk = options.transcribeChunk ?? transcribeVoicePcm
  const windows = planVoiceChunkWindows(pcm.length)
  if (!windows.length) return { language: '', segments: [] }

  // Short clips (≤30 s): transfer the original buffer directly with zero copy.
  if (windows.length === 1) {
    try {
      return await runChunk(pcm, language, {
        signal: options.signal,
        onProgress: (event) => options.onProgress?.({ ...event, chunkIndex: 0, totalChunks: 1 }),
      })
    } finally {
      wipeFloat32(pcm)
    }
  }

  let detectedLanguage: VoiceDetectedLanguage | '' = ''
  let activeLanguage: VoiceLanguage = language
  const collected: { window: VoicePcmChunkWindow; segments: VoiceTranscriptSegment[] }[] = []

  try {
    for (const window of windows) {
      if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      // Owned copy with byteOffset === 0 so the worker can transfer it safely.
      const slice = pcm.slice(window.startSample, window.endSample)
      const result = await runChunk(slice, activeLanguage, {
        signal: options.signal,
        onProgress: (event) => {
          const chunkFraction = event.stage === 'transcribing' && typeof event.progress === 'number'
            ? event.progress
            : event.stage === 'transcribing' ? 0 : 0
          const overall = (window.index + chunkFraction) / window.total
          options.onProgress?.({
            stage: event.stage,
            progress: event.stage === 'transcribing' ? Math.min(0.99, Math.max(0, overall)) : undefined,
            chunkIndex: window.index,
            totalChunks: window.total,
          })
        },
      })
      if (!detectedLanguage && result.language) {
        detectedLanguage = result.language
        if (activeLanguage === 'auto' && isVoiceLanguage(result.language)) {
          activeLanguage = result.language
        }
      }
      collected.push({ window, segments: result.segments })
    }
  } finally {
    wipeFloat32(pcm)
  }

  return {
    language: detectedLanguage,
    segments: mergeChunkSegments(collected),
  }
}

export function formatSubtitleTimestamp(ms: number, separator: ',' | '.'): string {
  const clamped = Math.max(0, Math.round(Number.isFinite(ms) ? ms : 0))
  const hours = Math.floor(clamped / 3_600_000)
  const minutes = Math.floor((clamped % 3_600_000) / 60_000)
  const seconds = Math.floor((clamped % 60_000) / 1_000)
  const millis = clamped % 1_000
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}${separator}${pad3(millis)}`
}

export function formatSrt(segments: readonly VoiceTranscriptSegment[]): string {
  const lines: string[] = []
  let cue = 1
  for (const segment of segments) {
    const text = segment.text.trim()
    if (!text) continue
    const startMs = Number.isFinite(segment.startMs) ? Math.max(0, segment.startMs) : 0
    const endMs = Number.isFinite(segment.endMs) ? Math.max(segment.endMs, startMs + 200) : startMs + 200
    const start = formatSubtitleTimestamp(startMs, ',')
    const end = formatSubtitleTimestamp(endMs, ',')
    lines.push(`${cue}\n${start} --> ${end}\n${text}`)
    cue += 1
  }
  return lines.length ? `${lines.join('\n\n')}\n` : ''
}

export function formatVtt(segments: readonly VoiceTranscriptSegment[]): string {
  const lines: string[] = ['WEBVTT']
  for (const segment of segments) {
    const text = segment.text.trim()
    if (!text) continue
    const startMs = Number.isFinite(segment.startMs) ? Math.max(0, segment.startMs) : 0
    const endMs = Number.isFinite(segment.endMs) ? Math.max(segment.endMs, startMs + 200) : startMs + 200
    const start = formatSubtitleTimestamp(startMs, '.')
    const end = formatSubtitleTimestamp(endMs, '.')
    lines.push(`${start} --> ${end}\n${text}`)
  }
  return lines.length > 1 ? `${lines.join('\n\n')}\n` : ''
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function pad3(value: number): string {
  return String(value).padStart(3, '0')
}

function wipeFloat32(data: Float32Array): void {
  try {
    data.fill(0)
  } catch {
    // Already transferred/detached.
  }
}
