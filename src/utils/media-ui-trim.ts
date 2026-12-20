/**
 * Visual trim timeline helpers: range clamping, thumbnail strip extraction
 * (WebCodecs fast path), and range/playhead overlay drawing.
 */
import { decodeVideoFrames, isLikelyMp4, webCodecsVideoSupported } from './webcodecs-media'

export const TRIM_MIN_GAP_SECONDS = 0.05

export interface TrimRange {
  start: number
  end: number
}

export function formatTrimSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0'
  return Number(seconds.toFixed(3)).toString()
}

/** Clamps a trim range into `[0, duration]` while keeping `end - start >= minGap`. */
export function clampTrimRange(
  start: number,
  end: number,
  duration: number,
  changed: 'start' | 'end',
): TrimRange {
  if (!Number.isFinite(duration) || duration <= 0) return { start: 0, end: 0 }
  const minGap = Math.min(TRIM_MIN_GAP_SECONDS, duration / 2)
  let s = Number.isFinite(start) ? Math.max(0, Math.min(duration, start)) : 0
  let e = Number.isFinite(end) ? Math.max(0, Math.min(duration, end)) : duration
  if (changed === 'start') {
    if (s > duration - minGap) s = Math.max(0, duration - minGap)
    if (e < s + minGap) e = Math.min(duration, s + minGap)
  } else {
    if (e < minGap) e = Math.min(duration, minGap)
    if (s > e - minGap) s = Math.max(0, e - minGap)
  }
  return {
    start: Number(s.toFixed(3)),
    end: Number(e.toFixed(3)),
  }
}

/**
 * Extracts a horizontal thumbnail filmstrip for MP4/MOV clips using WebCodecs
 * `decodeVideoFrames` (without touching or seeking the user's `<video>` preview).
 * Returns `null` if unavailable or aborted.
 */
export async function buildTrimThumbnailStrip(
  file: File,
  duration: number,
  stripWidth: number,
  stripHeight: number,
  signal?: AbortSignal,
): Promise<HTMLCanvasElement | null> {
  if (signal?.aborted || !webCodecsVideoSupported() || !isLikelyMp4(file) || !Number.isFinite(duration) || duration <= 0) {
    return null
  }
  const tileCount = 8
  const tileWidth = Math.max(32, Math.floor(stripWidth / tileCount))
  const tileHeight = Math.max(24, stripHeight)
  const fps = Math.max(0.05, tileCount / duration)
  const canvas = document.createElement('canvas')
  canvas.width = stripWidth
  canvas.height = stripHeight
  const context = canvas.getContext('2d')
  if (!context) return null
  const temp = document.createElement('canvas')
  temp.width = tileWidth
  temp.height = tileHeight
  const tempCtx = temp.getContext('2d')
  if (!tempCtx) return null
  context.fillStyle = '#14161a'
  context.fillRect(0, 0, stripWidth, stripHeight)

  let drawn = 0
  try {
    const result = await decodeVideoFrames(
      file,
      {
        start: 0,
        end: duration,
        fps,
        width: tileWidth,
        height: tileHeight,
        signal,
      },
      ({ image, time }) => {
        if (signal?.aborted) return
        tempCtx.putImageData(image, 0, 0)
        const slot = Math.min(tileCount - 1, Math.floor((time / duration) * tileCount))
        context.drawImage(temp, slot * tileWidth, 0, tileWidth, stripHeight)
        drawn += 1
      },
    )
    if (!result || !drawn || signal?.aborted) return null
    return canvas
  } catch {
    return null
  } finally {
    temp.width = 0
    temp.height = 0
  }
}

/**
 * Draws the trim timeline canvas with optional thumbnail strip background,
 * dimmed outer regions, bright `[start, end]` window, and playhead cursor.
 */
export function drawTrimTimeline(
  canvas: HTMLCanvasElement,
  duration: number,
  range: TrimRange,
  playheadSeconds: number,
  thumbnails: HTMLCanvasElement | null,
): void {
  const context = canvas.getContext('2d')
  if (!context) return
  const width = canvas.width
  const height = canvas.height
  context.clearRect(0, 0, width, height)

  if (thumbnails) {
    context.drawImage(thumbnails, 0, 0, width, height)
  } else {
    context.fillStyle = '#181b20'
    context.fillRect(0, 0, width, height)
    // Subtle tick marks when no thumbnails are loaded
    context.fillStyle = 'rgba(255, 255, 255, 0.14)'
    for (let i = 1; i < 16; i += 1) {
      const tx = Math.round((i / 16) * width)
      const tickH = i % 4 === 0 ? 18 : 10
      context.fillRect(tx, height - tickH, 1, tickH)
    }
  }

  const safeDuration = duration > 0 ? duration : 1
  const startFrac = Math.max(0, Math.min(1, range.start / safeDuration))
  const endFrac = Math.max(startFrac, Math.min(1, range.end / safeDuration))
  const startX = startFrac * width
  const endX = endFrac * width

  // Dim excluded areas outside [start, end]
  context.fillStyle = 'rgba(0, 0, 0, 0.62)'
  context.fillRect(0, 0, startX, height)
  context.fillRect(endX, 0, Math.max(0, width - endX), height)

  // Highlight selected window
  context.strokeStyle = '#4f8cff'
  context.lineWidth = 3
  context.strokeRect(startX + 1.5, 1.5, Math.max(2, endX - startX - 3), height - 3)

  // Start / end grab handles
  context.fillStyle = '#4f8cff'
  context.fillRect(Math.max(0, startX - 2), 0, 5, height)
  context.fillRect(Math.min(width - 5, endX - 3), 0, 5, height)

  // Current playhead line
  if (Number.isFinite(playheadSeconds) && playheadSeconds >= 0) {
    const px = Math.max(0, Math.min(width - 2, (playheadSeconds / safeDuration) * width))
    context.fillStyle = '#ffffff'
    context.fillRect(px, 0, 2, height)
  }
}
