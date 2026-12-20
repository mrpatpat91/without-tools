import type { Locale } from '../types'

export interface ShieldStats {
  tasksCompleted: number
  bytesKeptLocal: number
}

const STORAGE_KEY = 'without.shield-stats.v1'
const EMPTY_STATS: ShieldStats = { tasksCompleted: 0, bytesKeptLocal: 0 }

function normalizeNonNegativeInt(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0
  }
  return Math.floor(value)
}

export function readShieldStats(): ShieldStats {
  try {
    if (typeof localStorage === 'undefined') {
      return { ...EMPTY_STATS }
    }
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return { ...EMPTY_STATS }
    }
    const parsed = JSON.parse(raw) as Partial<ShieldStats> | null
    if (!parsed || typeof parsed !== 'object') {
      return { ...EMPTY_STATS }
    }
    return {
      tasksCompleted: normalizeNonNegativeInt(parsed.tasksCompleted),
      bytesKeptLocal: normalizeNonNegativeInt(parsed.bytesKeptLocal),
    }
  } catch {
    return { ...EMPTY_STATS }
  }
}

export function recordLocalTaskCompleted(bytesHint?: number): ShieldStats {
  const current = readShieldStats()
  const next: ShieldStats = {
    tasksCompleted: current.tasksCompleted + 1,
    bytesKeptLocal: current.bytesKeptLocal + normalizeNonNegativeInt(bytesHint),
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    }
  } catch {
    // Private browsing or storage quota exceeded; return updated in-memory stats without throwing.
  }
  return next
}

export function estimateSubscriptionSavedUsd(tasksCompleted: number): number {
  const count = normalizeNonNegativeInt(tasksCompleted)
  if (count <= 0) return 0
  return Math.min(95, Math.max(5, count * 3))
}

export function formatShieldSummary(stats: ShieldStats, locale: Locale): string {
  const count = normalizeNonNegativeInt(stats.tasksCompleted)
  if (locale === 'de') {
    const noun = count === 1 ? 'Aufgabe' : 'Aufgaben'
    return `${count} ${noun} lokal erledigt · 0 KB hochgeladen`
  }
  const noun = count === 1 ? 'task' : 'tasks'
  return `${count} ${noun} run locally · 0 KB uploaded`
}

export function buildShieldShareIntentUrl(stats: ShieldStats, locale: Locale): string {
  const count = normalizeNonNegativeInt(stats.tasksCompleted)
  const savedUsd = estimateSubscriptionSavedUsd(count)
  const text =
    locale === 'de'
      ? `Mein without.tools Privacy Shield: ${count} ${count === 1 ? 'Aufgabe' : 'Aufgaben'} 100 % lokal im Browser erledigt, 0 KB hochgeladen${savedUsd > 0 ? ` (~$${savedUsd} an Abo-Tools gespart)` : ''}. https://without.tools`
      : `My without.tools Privacy Shield: ${count} ${count === 1 ? 'task' : 'tasks'} run 100% locally in my browser, 0 KB uploaded${savedUsd > 0 ? ` (~$${savedUsd} saved in SaaS subscriptions)` : ''}. https://without.tools`
  return `https://x.com/intent/tweet?text=${encodeURIComponent(text)}`
}
