import { describe, expect, it } from 'vitest'
import {
  LOCAL_SPEECH_RUNTIME_PATH,
  LOCAL_SPEECH_RUNTIME_REQUESTS,
  MAX_CURRENT_LOCAL_SPEECH_ENTRIES,
  allowsRuntimeCacheStorage,
  isCurrentLocalSpeechRequest,
  isExpectedLocalSpeechAssetPath,
  isLocalSpeechRequest,
  pruneRuntimeCacheEntries,
  type RuntimeCacheLike,
} from './local-speech-cache'

const origin = 'https://without.tools'
const maxRuntimeEntries = 320

describe('bounded local-speech service-worker cache protection', () => {
  it('never persists an explicitly no-store response after a cancelled model load', () => {
    expect(allowsRuntimeCacheStorage(null)).toBe(true)
    expect(allowsRuntimeCacheStorage('public, max-age=3600, immutable')).toBe(true)
    expect(allowsRuntimeCacheStorage('private, no-store')).toBe(false)
    expect(allowsRuntimeCacheStorage(' NO-STORE ')).toBe(false)
  })

  it('protects only the four exact immutable URLs and queries, never a namespace prefix', () => {
    expect(MAX_CURRENT_LOCAL_SPEECH_ENTRIES).toBe(4)
    for (const request of LOCAL_SPEECH_RUNTIME_REQUESTS) {
      const url = new URL(`${request.pathname}${request.search}`, origin)
      expect(isCurrentLocalSpeechRequest(url)).toBe(true)
      expect(isExpectedLocalSpeechAssetPath(url)).toBe(true)
      expect(isLocalSpeechRequest(url)).toBe(true)
    }
    expect(isCurrentLocalSpeechRequest(new URL(`${LOCAL_SPEECH_RUNTIME_PATH}voice-worker.js?v=wrong`, origin))).toBe(false)
    expect(isCurrentLocalSpeechRequest(new URL(`${LOCAL_SPEECH_RUNTIME_PATH}voice-worker.js`, origin))).toBe(false)
    expect(isCurrentLocalSpeechRequest(new URL(`${LOCAL_SPEECH_RUNTIME_PATH}notices.txt?v=21ce17488766f7c1`, origin))).toBe(false)
    expect(isExpectedLocalSpeechAssetPath(new URL(`${LOCAL_SPEECH_RUNTIME_PATH}notices.txt`, origin))).toBe(false)
    expect(isLocalSpeechRequest(new URL('/vendor/local-speech/other-version/model.bin', origin))).toBe(true)
  })

  it('evicts hostile current-namespace files and query variants while keeping the fixed set below the 320-entry cap', async () => {
    const hostile = [
      `${LOCAL_SPEECH_RUNTIME_PATH}voice-worker.js?v=wrong`,
      `${LOCAL_SPEECH_RUNTIME_PATH}whisper.js?v=38188f21f9e2a753&extra=1`,
      `${LOCAL_SPEECH_RUNTIME_PATH}ggml-base-q5_1.bin?v=legacy`,
      `${LOCAL_SPEECH_RUNTIME_PATH}licenses/NOTICE.txt`,
      '/vendor/local-speech/old-version/ggml-tiny-q5_1.bin?v=old',
    ].map(request)
    const ordinary = Array.from({ length: maxRuntimeEntries }, (_, index) => request(`/assets/cache-${index}.bin`))
    const current = LOCAL_SPEECH_RUNTIME_REQUESTS.map(({ pathname, search }) => request(`${pathname}${search}`))
    const cache = new FakeCache([...hostile, ...ordinary, ...current])

    await pruneRuntimeCacheEntries(cache, maxRuntimeEntries, isCurrentURL)

    expect((await cache.keys()).length).toBeLessThanOrEqual(maxRuntimeEntries)
    expect(cache.urls()).not.toEqual(expect.arrayContaining(hostile.map(({ url }) => url)))
    expect(cache.urls()).toEqual(expect.arrayContaining(current.map(({ url }) => url)))
  })

  it('runs a fail-safe second pass if the cache changes during the bounded deletion batch', async () => {
    const current = LOCAL_SPEECH_RUNTIME_REQUESTS.map(({ pathname, search }) => request(`${pathname}${search}`))
    const ordinary = Array.from({ length: maxRuntimeEntries + 1 }, (_, index) => request(`/assets/race-${index}.bin`))
    const cache = new FakeCache([...ordinary, ...current])
    cache.onFirstDelete = () => {
      for (let index = 0; index < 8; index += 1) cache.add(request(`/assets/late-${index}.bin`))
    }

    await pruneRuntimeCacheEntries(cache, maxRuntimeEntries, isCurrentURL)

    expect((await cache.keys()).length).toBeLessThanOrEqual(maxRuntimeEntries)
    expect(cache.urls()).toEqual(current.map(({ url }) => url))
  })
})

function request(path: string): Request {
  return new Request(new URL(path, origin))
}

function isCurrentURL(url: URL): boolean {
  return isCurrentLocalSpeechRequest(url)
}

class FakeCache implements RuntimeCacheLike {
  onFirstDelete: (() => void) | undefined
  private didRunFirstDelete = false
  private readonly requests: Request[]

  constructor(requests: Request[]) {
    this.requests = requests
  }

  async keys(): Promise<readonly Request[]> {
    return [...this.requests]
  }

  async delete(requestToDelete: Request): Promise<boolean> {
    const index = this.requests.indexOf(requestToDelete)
    if (index < 0) return false
    this.requests.splice(index, 1)
    if (!this.didRunFirstDelete) {
      this.didRunFirstDelete = true
      this.onFirstDelete?.()
    }
    return true
  }

  add(value: Request): void {
    this.requests.push(value)
  }

  urls(): string[] {
    return this.requests.map(({ url }) => url)
  }
}
