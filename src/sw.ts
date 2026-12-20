/// <reference lib="webworker" />

import {
  MAX_CURRENT_LOCAL_SPEECH_ENTRIES,
  allowsRuntimeCacheStorage,
  isCurrentLocalSpeechRequest,
  isLocalSpeechRequest,
  pruneRuntimeCacheEntries,
} from './utils/local-speech-cache'

export {}

interface PrecacheEntry {
  revision?: string | null
  url: string
}

declare const self: ServiceWorkerGlobalScope & typeof globalThis & {
  __WB_MANIFEST: PrecacheEntry[]
}
declare const __WITHOUT_VOICE_WEB_READY__: boolean

// A large local speech model must never be downloaded during service-worker
// install. It is cached only as a consequence of the tool's explicit action.
// The old Whisper namespace remains in RETIRED_RUNTIME_PATHS below unchanged.
// Vite freezes this from the canonical catalog at build time. Vendor files are
// intentionally excluded from Workbox's manifest, so that manifest cannot be
// used to infer whether this optional tool is enabled.
const LOCAL_SPEECH_RUNTIME_EMITTED = __WITHOUT_VOICE_WEB_READY__
const PRECACHE_ENTRIES = self.__WB_MANIFEST.filter(({ url }) => !isLocalSpeechRequest(new URL(url, self.registration.scope)))
const PRECACHE_URLS = [...new Set(PRECACHE_ENTRIES.map(({ url }) => new URL(url, self.registration.scope).href))]
const SHELL_CACHE = `lokal-shell-${manifestHash(PRECACHE_ENTRIES)}`
// Keep the established cache so unrelated large, explicitly cached runtimes
// (especially the pinned local Voice model) survive this route withdrawal.
// The activation filter below removes only the rejected Background closure.
const RUNTIME_CACHE = 'lokal-tools-v5'
const RETIRED_RUNTIME_PATHS = [
  /\/vendor\/(?:background-removal|ffmpeg|whisper)\//u,
  /^\/assets\/(?:dist-Csuq55zc|dist-BggoT4i5|dist-Ccc0XKJx)\.js$/u,
  /ffmpeg-core-/u,
]
const MAX_RUNTIME_ENTRIES = 320
if (MAX_CURRENT_LOCAL_SPEECH_ENTRIES > MAX_RUNTIME_ENTRIES) {
  throw new Error('The fixed local-speech cache set exceeds the runtime cache ceiling.')
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE)
    await cache.addAll(PRECACHE_URLS.map((url) => new Request(url, { cache: 'reload' })))
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const cacheNames = await caches.keys()
    await Promise.all(cacheNames.map((name) => {
      const staleShell = name.startsWith('lokal-shell-') && name !== SHELL_CACHE
      const staleToolCache = name.startsWith('lokal-tools-') && name !== RUNTIME_CACHE
      const staleWorkboxCache = name.startsWith('workbox-precache-')
      return staleShell || staleToolCache || staleWorkboxCache ? caches.delete(name) : Promise.resolve(false)
    }))
    const retained = await caches.open(RUNTIME_CACHE)
    await Promise.all((await retained.keys())
      .filter((request) => {
        const url = new URL(request.url)
        return RETIRED_RUNTIME_PATHS.some((pattern) => pattern.test(url.pathname)) || isStaleLocalSpeechRequest(url)
      })
      .map((request) => retained.delete(request)))
  })())
})

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') void self.skipWaiting()
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  const refresh = request.mode === 'navigate' || request.cache === 'reload' || request.cache === 'no-cache'
  event.respondWith(refresh ? networkFirst(request) : cacheFirst(request))
})

async function networkFirst(request: Request): Promise<Response> {
  const runtime = await caches.open(RUNTIME_CACHE)
  try {
    const response = await fetch(request)
    if (response.status === 200 && response.type !== 'opaque' && allowsRuntimeCacheStorage(response.headers.get('cache-control'))) {
      await storeRuntimeResponse(runtime, request, response)
    }
    return response
  } catch (error) {
    const cached = await runtime.match(request, { ignoreVary: true })
    if (cached) return cached
    if (request.mode === 'navigate') {
      const shell = await caches.open(SHELL_CACHE)
      const fallback = await shell.match(new URL('index.html', self.registration.scope).href, { ignoreVary: true })
      if (fallback) return fallback
    }
    throw error
  }
}

async function cacheFirst(request: Request): Promise<Response> {
  const shell = await caches.open(SHELL_CACHE)
  // Static hosts commonly send `Vary: Origin`; module requests then carry a
  // different Origin header than the install-time precache request.
  const shellResponse = await shell.match(request, { ignoreVary: true })
  if (shellResponse) return shellResponse

  const runtime = await caches.open(RUNTIME_CACHE)
  const cached = await runtime.match(request, { ignoreVary: true })
  if (cached) return cached

  const response = await fetch(request)
  if (response.status === 200 && response.type !== 'opaque' && allowsRuntimeCacheStorage(response.headers.get('cache-control'))) {
    await storeRuntimeResponse(runtime, request, response)
  }
  return response
}

async function storeRuntimeResponse(cache: Cache, request: Request, response: Response): Promise<void> {
  try {
    await cache.put(request, response.clone())
    await pruneRuntimeCache(cache)
  } catch {
    // A full or restricted cache must not turn a valid online response into a
    // network failure. Explicit offline preparation still reports this case.
  }
}

async function pruneRuntimeCache(cache: Cache): Promise<void> {
  await pruneRuntimeCacheEntries(cache, MAX_RUNTIME_ENTRIES, isProtectedLocalSpeechRequest)
}

function isProtectedLocalSpeechRequest(url: URL): boolean {
  return LOCAL_SPEECH_RUNTIME_EMITTED && isCurrentLocalSpeechRequest(url)
}

function isStaleLocalSpeechRequest(url: URL): boolean {
  return isLocalSpeechRequest(url) && !isProtectedLocalSpeechRequest(url)
}

function manifestHash(entries: readonly PrecacheEntry[]): string {
  let hash = 2_166_136_261
  const input = entries.map(({ revision, url }) => `${url}:${revision ?? ''}`).sort().join('|')
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index)
    hash = Math.imul(hash, 16_777_619)
  }
  return (hash >>> 0).toString(36)
}
