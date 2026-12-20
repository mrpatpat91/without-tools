const LOCAL_SPEECH_ROOT = '/vendor/local-speech/'

export const LOCAL_SPEECH_RUNTIME_PATH = '/vendor/local-speech/whispercpp-v1.9.2-tiny-818710568da3ca15/'
export const LOCAL_SPEECH_RUNTIME_REQUESTS = Object.freeze([
  Object.freeze({ pathname: `${LOCAL_SPEECH_RUNTIME_PATH}voice-worker.js`, search: '?v=21ce17488766f7c1' }),
  Object.freeze({ pathname: `${LOCAL_SPEECH_RUNTIME_PATH}whisper.js`, search: '?v=38188f21f9e2a753' }),
  Object.freeze({ pathname: `${LOCAL_SPEECH_RUNTIME_PATH}whisper.wasm`, search: '?v=64fd3131e04ec153' }),
  Object.freeze({ pathname: `${LOCAL_SPEECH_RUNTIME_PATH}ggml-tiny-q5_1.bin`, search: '?v=818710568da3ca15' }),
])
// A Cache key is URL/method based, so this four-item immutable request set is
// the absolute maximum that may be protected from generic runtime-cache LRU.
export const MAX_CURRENT_LOCAL_SPEECH_ENTRIES = LOCAL_SPEECH_RUNTIME_REQUESTS.length

export interface RuntimeCacheLike {
  keys(): Promise<readonly Request[]>
  delete(request: Request): Promise<boolean>
}

export function isCurrentLocalSpeechRequest(url: URL): boolean {
  return LOCAL_SPEECH_RUNTIME_REQUESTS.some((request) => url.pathname === request.pathname && url.search === request.search)
}

export function isLocalSpeechRequest(url: URL): boolean {
  return url.pathname.startsWith(LOCAL_SPEECH_ROOT)
}

export function isExpectedLocalSpeechAssetPath(url: URL): boolean {
  return LOCAL_SPEECH_RUNTIME_REQUESTS.some((request) => url.pathname === request.pathname)
}

/** A cancelled or otherwise no-store response must never poison local cache. */
export function allowsRuntimeCacheStorage(cacheControl: string | null): boolean {
  return !cacheControl?.split(',').some((directive) => directive.trim().toLowerCase() === 'no-store')
}

/**
 * Applies a bounded LRU-style deletion without ever making arbitrary files in
 * the versioned local-speech namespace immortal. A second pass handles a
 * cache that changes while the first deletion batch is in flight.
 */
export async function pruneRuntimeCacheEntries(
  cache: RuntimeCacheLike,
  maximumEntries: number,
  preserve: (url: URL) => boolean,
): Promise<void> {
  if (!Number.isSafeInteger(maximumEntries) || maximumEntries < MAX_CURRENT_LOCAL_SPEECH_ENTRIES) {
    throw new RangeError('Runtime cache maximum cannot be smaller than the fixed local-speech request set.')
  }
  let requests = await cache.keys()
  const removeNeeded = requests.length - maximumEntries
  if (removeNeeded <= 0) return

  const evictable = requests.filter((request) => !preserve(new URL(request.url)))
  await Promise.all(evictable.slice(0, removeNeeded).map((request) => cache.delete(request)))

  // Cache operations can race with other same-origin requests. If a first
  // bounded batch did not get us below the cap, fail safe by clearing every
  // still-evictable request; only the fixed, bounded preserve set remains.
  requests = await cache.keys()
  if (requests.length <= maximumEntries) return
  await Promise.all(requests
    .filter((request) => !preserve(new URL(request.url)))
    .map((request) => cache.delete(request)))
}
