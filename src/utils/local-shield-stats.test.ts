import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildShieldShareIntentUrl,
  estimateSubscriptionSavedUsd,
  formatShieldSummary,
  readShieldStats,
  recordLocalTaskCompleted,
} from './local-shield-stats'

class MemoryStorage {
  private map = new Map<string, string>()

  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) ?? null) : null
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value)
  }

  removeItem(key: string): void {
    this.map.delete(key)
  }

  clear(): void {
    this.map.clear()
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('local-shield-stats storage', () => {
  it('returns zeroed stats when localStorage is empty or corrupted', () => {
    const storage = new MemoryStorage()
    vi.stubGlobal('localStorage', storage)

    expect(readShieldStats()).toEqual({ tasksCompleted: 0, bytesKeptLocal: 0 })

    storage.setItem('without.shield-stats.v1', '{not-valid-json')
    expect(readShieldStats()).toEqual({ tasksCompleted: 0, bytesKeptLocal: 0 })
  })

  it('increments tasksCompleted and accumulates bytesKeptLocal in localStorage', () => {
    const storage = new MemoryStorage()
    vi.stubGlobal('localStorage', storage)

    const first = recordLocalTaskCompleted(1024)
    expect(first).toEqual({ tasksCompleted: 1, bytesKeptLocal: 1024 })

    const second = recordLocalTaskCompleted(2048.9)
    expect(second).toEqual({ tasksCompleted: 2, bytesKeptLocal: 3072 })

    const third = recordLocalTaskCompleted(-50)
    expect(third).toEqual({ tasksCompleted: 3, bytesKeptLocal: 3072 })

    expect(readShieldStats()).toEqual({ tasksCompleted: 3, bytesKeptLocal: 3072 })
  })

  it('fails safely when localStorage throws in private browsing mode', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('SecurityError')
      },
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
    })

    expect(readShieldStats()).toEqual({ tasksCompleted: 0, bytesKeptLocal: 0 })
    expect(recordLocalTaskCompleted(512)).toEqual({ tasksCompleted: 1, bytesKeptLocal: 512 })
  })
})

describe('estimateSubscriptionSavedUsd', () => {
  it('returns 0 for 0 tasks, floors at $5 for 1 task, scales by $3, and caps at $95', () => {
    expect(estimateSubscriptionSavedUsd(0)).toBe(0)
    expect(estimateSubscriptionSavedUsd(-4)).toBe(0)
    expect(estimateSubscriptionSavedUsd(1)).toBe(5)
    expect(estimateSubscriptionSavedUsd(2)).toBe(6)
    expect(estimateSubscriptionSavedUsd(10)).toBe(30)
    expect(estimateSubscriptionSavedUsd(100)).toBe(95)
  })
})

describe('formatShieldSummary', () => {
  it('formats EN and DE summaries with singular/plural handling', () => {
    expect(formatShieldSummary({ tasksCompleted: 1, bytesKeptLocal: 0 }, 'en')).toBe(
      '1 task run locally · 0 KB uploaded',
    )
    expect(formatShieldSummary({ tasksCompleted: 14, bytesKeptLocal: 0 }, 'en')).toBe(
      '14 tasks run locally · 0 KB uploaded',
    )
    expect(formatShieldSummary({ tasksCompleted: 1, bytesKeptLocal: 0 }, 'de')).toBe(
      '1 Aufgabe lokal erledigt · 0 KB hochgeladen',
    )
    expect(formatShieldSummary({ tasksCompleted: 14, bytesKeptLocal: 0 }, 'de')).toBe(
      '14 Aufgaben lokal erledigt · 0 KB hochgeladen',
    )
  })
})

describe('buildShieldShareIntentUrl', () => {
  it('builds pure X intent URLs in EN and DE', () => {
    const enUrl = buildShieldShareIntentUrl({ tasksCompleted: 14, bytesKeptLocal: 4096 }, 'en')
    expect(enUrl.startsWith('https://x.com/intent/tweet?text=')).toBe(true)
    expect(decodeURIComponent(enUrl)).toContain('14 tasks run 100% locally')
    expect(decodeURIComponent(enUrl)).toContain('~$42')

    const deUrl = buildShieldShareIntentUrl({ tasksCompleted: 1, bytesKeptLocal: 0 }, 'de')
    expect(deUrl.startsWith('https://x.com/intent/tweet?text=')).toBe(true)
    expect(decodeURIComponent(deUrl)).toContain('1 Aufgabe 100 % lokal')
  })
})
