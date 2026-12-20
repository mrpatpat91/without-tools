const MIME_CANDIDATES = [
  'video/mp4;codecs=h264,aac',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
] as const

export const SCREEN_RECORDING_MAX_BYTES = 256 * 1024 * 1024
export const SCREEN_RECORDING_MAX_DURATION_MS = 30 * 60 * 1_000

export type ScreenRecordingLimit = 'size' | 'duration'

export function screenRecordingLimit(
  accumulatedBytes: number,
  nextChunkBytes: number,
  elapsedMilliseconds: number,
): ScreenRecordingLimit | null {
  if (![accumulatedBytes, nextChunkBytes, elapsedMilliseconds].every(Number.isFinite)
    || accumulatedBytes < 0
    || nextChunkBytes < 0
    || elapsedMilliseconds < 0) {
    throw new RangeError('Invalid screen-recording budget value.')
  }
  if (elapsedMilliseconds >= SCREEN_RECORDING_MAX_DURATION_MS) return 'duration'
  if (accumulatedBytes > SCREEN_RECORDING_MAX_BYTES - nextChunkBytes) return 'size'
  return null
}

export function preferredScreenRecordingMime(isSupported: (mime: string) => boolean): string | undefined {
  return MIME_CANDIDATES.find(isSupported)
}

export function screenRecordingExtension(mime: string): '.mp4' | '.webm' {
  return /^video\/mp4(?:;|$)/i.test(mime) ? '.mp4' : '.webm'
}

export function screenRecordingName(date: Date, mime: string, locale: 'de' | 'en'): string {
  if (!Number.isFinite(date.getTime())) throw new RangeError('Invalid date.')
  const stamp = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
    '-',
    String(date.getHours()).padStart(2, '0'),
    String(date.getMinutes()).padStart(2, '0'),
  ].join('')
  return `${locale === 'en' ? 'screen-recording' : 'bildschirmaufnahme'}-${stamp}${screenRecordingExtension(mime)}`
}

export function isIosOrIpadOs(
  userAgent: string,
  platform = '',
  maxTouchPoints = 0,
): boolean {
  if (/iPad|iPhone|iPod/i.test(userAgent)) return true
  if ((platform === 'MacIntel' || /Macintosh/i.test(userAgent)) && maxTouchPoints > 1) return true
  return false
}

export function formatRecordingDuration(milliseconds: number): string {
  const safeMs = Number.isFinite(milliseconds) && milliseconds > 0 ? milliseconds : 0
  const totalSeconds = Math.floor(safeMs / 1_000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export interface RecordingTimer {
  start: (now: number) => void
  pause: (now: number) => void
  resume: (now: number) => void
  reset: () => void
  elapsed: (now: number) => number
  remaining: (now: number, maxMs?: number) => number
  isPaused: () => boolean
}

export function createRecordingTimer(): RecordingTimer {
  let accumulatedMs = 0
  let resumedAt: number | null = null
  let active = false

  return {
    start(now: number) {
      accumulatedMs = 0
      resumedAt = now
      active = true
    },
    pause(now: number) {
      if (!active || resumedAt === null) return
      accumulatedMs += Math.max(0, now - resumedAt)
      resumedAt = null
    },
    resume(now: number) {
      if (!active || resumedAt !== null) return
      resumedAt = now
    },
    reset() {
      accumulatedMs = 0
      resumedAt = null
      active = false
    },
    elapsed(now: number) {
      if (!active) return 0
      return accumulatedMs + (resumedAt !== null ? Math.max(0, now - resumedAt) : 0)
    },
    remaining(now: number, maxMs = SCREEN_RECORDING_MAX_DURATION_MS) {
      return Math.max(0, maxMs - this.elapsed(now))
    },
    isPaused() {
      return active && resumedAt === null
    },
  }
}
