export interface ManifestEntry {
  file: string
  imports?: string[]
  dynamicImports?: string[]
  assets?: string[]
  css?: string[]
}

export type BuildManifest = Record<string, ManifestEntry>

export interface OfflinePreparationOptions {
  /**
   * Large model/runtime assets must never be fetched merely because a route
   * mounted. An explicit processing action may opt in after the user asks to
   * run that tool.
   */
  includeRuntimeAssets?: boolean
}

const CACHE_NAME = 'lokal-tools-v5'
const EXPLICIT_RUNTIME_TOOL_IDS = new Set(['upscale', 'voice', 'background'])

export function defersRuntimeAssetsUntilAction(id: string): boolean {
  return EXPLICIT_RUNTIME_TOOL_IDS.has(id)
}

export async function prepareToolOffline(
  id: string,
  slug: string,
  onProgress: (done: number, total: number) => void,
  params: Readonly<Record<string, unknown>> = {},
  options: OfflinePreparationOptions = {},
): Promise<void> {
  if (!('caches' in window)) throw new Error('Offline-Speicher ist nicht verfügbar.')
  const cache = await window.caches.open(CACHE_NAME)
  const manifestRequest = new Request(new URL('/asset-manifest.json', window.location.origin), { credentials: 'same-origin' })
  const manifestResponse = await fetch(manifestRequest, { cache: 'no-cache' })
  if (!manifestResponse.ok) throw new Error('Asset-Liste fehlt.')
  await cache.put(manifestRequest, manifestResponse.clone())
  const manifest = await manifestResponse.json() as BuildManifest
  const urls = new Set<string>(['/', `/${slug}/`, '/asset-manifest.json'])
  // Deferred tools cache their shell and static dependencies at route mount,
  // but never traverse a dynamic runtime edge until the explicit processing
  // action asks for its runtime assets.
  collectManifestUrls(manifest, `src/tools/${id}.ts`, urls, new Set(), {
    includeDynamicImports: options.includeRuntimeAssets !== false,
  })
  if (options.includeRuntimeAssets !== false) {
    toolRuntimeAssets(id, params).forEach((url) => urls.add(url))
  }
  const paths = [...urls]
  let done = 0
  onProgress(done, paths.length)
  for (const path of paths) {
    const url = new URL(path, window.location.origin)
    if (url.origin !== window.location.origin) throw new Error('Nur lokale Assets dürfen gespeichert werden.')
    const request = new Request(url, { method: 'GET', credentials: 'same-origin' })
    if (await cache.match(request, { ignoreVary: true })) {
      done += 1
      onProgress(done, paths.length)
      continue
    }
    if (await replacementServiceWorkerPending()) {
      throw new Error('Eine neue App-Version muss vor der Offline-Vorbereitung aktiviert werden.')
    }
    const response = await fetch(request)
    if (!response.ok) throw new Error(`Offline-Asset fehlt: ${url.pathname}`)
    await cache.put(request, response.clone())
    if (!await cache.match(request, { ignoreVary: true })) throw new Error(`Offline-Asset wurde nicht gespeichert: ${url.pathname}`)
    done += 1
    onProgress(done, paths.length)
  }
}

export function toolRuntimeAssets(id: string, _params: Readonly<Record<string, unknown>>): readonly string[] {
  if (id === 'ocr') return [
    '/vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/worker.min.js',
    '/vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/tesseract-core-lstm.js',
    '/vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/tesseract-core-lstm.wasm',
    '/vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/lang/deu.traineddata.gz',
    '/vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/lang/eng.traineddata.gz',
  ]
  if (id === 'upscale') return [
    '/vendor/upscale/sesr_nchw_fp32.onnx',
    '/vendor/onnxruntime/v1.21.0-jsep-single-thread/ort-wasm-simd.jsep.mjs',
    '/vendor/onnxruntime/v1.21.0-jsep-single-thread/ort-wasm-simd.jsep.wasm',
  ]
  if (id === 'background') return [
    '/vendor/person-background/general-a5d7ce9e/model.json',
    '/vendor/person-background/general-a5d7ce9e/group1-shard1of1.bin',
  ]
  return []
}

async function replacementServiceWorkerPending(): Promise<boolean> {
  if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) return false
  const registration = await navigator.serviceWorker.getRegistration()
  return Boolean(registration?.installing || registration?.waiting)
}

export function collectManifestUrls(
  manifest: BuildManifest,
  key: string,
  urls: Set<string>,
  visited: Set<string>,
  options: { includeDynamicImports?: boolean } = {},
): void {
  if (visited.has(key)) return
  visited.add(key)
  const entry = manifest[key]
  if (!entry) return
  urls.add(`/${entry.file}`)
  entry.css?.forEach((file) => urls.add(`/${file}`))
  entry.assets?.forEach((file) => urls.add(`/${file}`))
  entry.imports?.forEach((dependency) => collectManifestUrls(manifest, dependency, urls, visited, options))
  if (options.includeDynamicImports !== false && key !== 'index.html') {
    entry.dynamicImports?.forEach((dependency) => collectManifestUrls(manifest, dependency, urls, visited, options))
  }
}
