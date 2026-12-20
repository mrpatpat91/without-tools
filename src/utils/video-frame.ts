import { sanitizeDownloadFilename } from './files'

export type VideoFrameFormat = 'png' | 'jpg' | 'webp'

export const FRAME_STEP_SECONDS = 1 / 30 // Approx. 30 fps step (HTMLVideoElement does not expose exact native fps)
export const DEFAULT_MAX_FRAME_EDGE = 4096
export const DEFAULT_MAX_FRAME_PIXELS = 16_777_216 // 16 MP (4096 × 4096)

export interface SafeFrameDimensions {
  width: number
  height: number
  downscaled: boolean
}

function normalizeSeconds(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0
  return seconds
}

function pad2(value: number): string {
  return String(Math.max(0, Math.floor(value))).padStart(2, '0')
}

function pad3(value: number): string {
  return String(Math.max(0, Math.floor(value))).padStart(3, '0')
}

/**
 * Formats a timestamp in seconds as `MM:SS.mmm` (or `HH:MM:SS.mmm` for >= 1 hour).
 */
export function formatFrameTimestamp(seconds: number): string {
  const safe = normalizeSeconds(seconds)
  const totalMs = Math.round(safe * 1000)
  const ms = totalMs % 1000
  const totalSec = Math.floor(totalMs / 1000)
  const sec = totalSec % 60
  const totalMin = Math.floor(totalSec / 60)
  if (totalMin >= 60) {
    const hours = Math.floor(totalMin / 60)
    const min = totalMin % 60
    return `${pad2(hours)}:${pad2(min)}:${pad2(sec)}.${pad3(ms)}`
  }
  return `${pad2(totalMin)}:${pad2(sec)}.${pad3(ms)}`
}

/**
 * Formats a timestamp in seconds as a filename-safe slug, e.g. `01m23s450ms`.
 */
export function formatFrameTimestampSlug(seconds: number): string {
  const safe = normalizeSeconds(seconds)
  const totalMs = Math.round(safe * 1000)
  const ms = totalMs % 1000
  const totalSec = Math.floor(totalMs / 1000)
  const sec = totalSec % 60
  const totalMin = Math.floor(totalSec / 60)
  if (totalMin >= 60) {
    const hours = Math.floor(totalMin / 60)
    const min = totalMin % 60
    return `${pad2(hours)}h${pad2(min)}m${pad2(sec)}s${pad3(ms)}ms`
  }
  return `${pad2(totalMin)}m${pad2(sec)}s${pad3(ms)}ms`
}

/**
 * Computes `count` evenly spaced interior timestamps in `(0, duration)` to avoid
 * black fade-in / fade-out frames at the exact start and end of a video.
 */
export function computeBurstTimestamps(duration: number, count: number): number[] {
  if (!Number.isFinite(duration) || duration <= 0) return []
  const safeCount = Math.floor(count)
  if (!Number.isFinite(safeCount) || safeCount <= 0) return []

  const maxTime = duration > 0.05 ? duration - 0.001 : duration
  const timestamps: number[] = []
  for (let i = 1; i <= safeCount; i += 1) {
    const raw = (duration * i) / (safeCount + 1)
    const clamped = Math.min(maxTime, Math.max(0, raw))
    timestamps.push(Math.round(clamped * 1000) / 1000)
  }
  return timestamps
}

/**
 * Steps a playback timestamp by `deltaSeconds`, clamped safely within `[0, duration]`.
 */
export function stepTimestamp(current: number, deltaSeconds: number, duration: number): number {
  const safeDuration = normalizeSeconds(duration)
  const safeCurrent = normalizeSeconds(current)
  const safeDelta = Number.isFinite(deltaSeconds) ? deltaSeconds : 0
  const next = Math.min(safeDuration, Math.max(0, safeCurrent + safeDelta))
  return Math.round(next * 1000) / 1000
}

/**
 * Builds a sanitized download filename for an extracted video frame.
 */
export function frameFilename(
  sourceName: string,
  timestampSeconds: number,
  ext: VideoFrameFormat,
): string {
  const trimmed = sourceName.trim()
  const stem = trimmed.replace(/\.[^./\\]+$/, '') || 'video'
  const slug = formatFrameTimestampSlug(timestampSeconds)
  return sanitizeDownloadFilename(`${stem}-frame-${slug}.${ext}`, `video-frame-${slug}.${ext}`)
}

/**
 * Computes safe canvas output dimensions bounded by max edge and max pixel count
 * while preserving the video's native aspect ratio.
 */
export function computeSafeFrameDimensions(
  width: number,
  height: number,
  maxEdge = DEFAULT_MAX_FRAME_EDGE,
  maxPixels = DEFAULT_MAX_FRAME_PIXELS,
): SafeFrameDimensions {
  const safeW = Math.max(1, Math.round(Number.isFinite(width) && width > 0 ? width : 1))
  const safeH = Math.max(1, Math.round(Number.isFinite(height) && height > 0 ? height : 1))
  let scale = 1
  const longest = Math.max(safeW, safeH)
  if (longest > maxEdge) {
    scale = Math.min(scale, maxEdge / longest)
  }
  const pixels = safeW * safeH * scale * scale
  if (pixels > maxPixels) {
    scale = Math.min(scale, Math.sqrt(maxPixels / (safeW * safeH)))
  }
  if (scale >= 1) {
    return { width: safeW, height: safeH, downscaled: false }
  }
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
    downscaled: true,
  }
}

export function formatToMime(format: VideoFrameFormat): string {
  if (format === 'jpg') return 'image/jpeg'
  if (format === 'webp') return 'image/webp'
  return 'image/png'
}

export function formatToQuality(format: VideoFrameFormat): number | undefined {
  if (format === 'jpg') return 0.95
  if (format === 'webp') return 0.92
  return undefined
}
