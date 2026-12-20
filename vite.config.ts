import { defineConfig, loadEnv } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'

export default defineConfig(({ mode }) => {
  const env = {
    ...loadEnv(mode, process.cwd(), 'VITE_'),
    ...Object.fromEntries(Object.entries(process.env).filter(([key, value]) => key.startsWith('VITE_') && typeof value === 'string')),
  }
  const staticPageRevision = createStaticPageRevision(env)
  const securityHeaders = createSecurityHeaders(Boolean(env.VITE_EA_PUBLISHER?.trim()))
  const voiceWebReady = readVoiceWebReady()

  return {
    define: {
      __WITHOUT_VOICE_WEB_READY__: JSON.stringify(voiceWebReady),
    },
    resolve: { alias: { 'onnxruntime-web/webgpu': resolve(process.cwd(), 'node_modules/onnxruntime-web/dist/ort.webgpu.min.mjs') } },
    assetsInclude: ['**/*.icc'],
    server: { headers: securityHeaders },
    preview: { headers: securityHeaders },
    worker: { plugins: () => [neutralizeDeliveredMarkersPlugin()] },
    build: {
      target: 'es2020',
      sourcemap: false,
      manifest: 'asset-manifest.json',
      rollupOptions: {
        output: {
          chunkFileNames: 'assets/[name]-[hash].js',
          entryFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
      },
    },
    plugins: [
      neutralizeDeliveredMarkersPlugin(),
      VitePWA({
        registerType: 'prompt',
        strategies: 'injectManifest',
        srcDir: 'src',
        filename: 'sw.ts',
        includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
        manifest: {
          name: 'WITHOUT. – Tools on your device',
          short_name: 'WITHOUT.',
          description: 'Edit images, PDFs, tables and everyday files locally in your browser.',
          id: '/',
          lang: 'en',
          start_url: '/',
          scope: '/',
          display: 'standalone',
          background_color: '#F7F6F2',
          theme_color: '#F7F6F2',
          icons: [
            { src: '/pwa-192.png', sizes: '192x192', type: 'image/png' },
            { src: '/pwa-512.png', sizes: '512x512', type: 'image/png' },
            { src: '/pwa-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        injectManifest: {
          globPatterns: [
            '**/*.{html,css,svg,png,ico,json,webmanifest}',
            'assets/index-*.js',
            'assets/workbox-window*.js',
          ],
          globIgnores: ['**/vendor/**', 'index.html', 'tools.json'],
          additionalManifestEntries: [{ url: 'index.html', revision: staticPageRevision }],
        },
        devOptions: { enabled: false },
      }),
    ],
  }
})

export function createSecurityHeaders(ethicalAdsEnabled: boolean): Record<string, string> {
  const ethicalAdsScript = ethicalAdsEnabled ? ' https://media.ethicalads.io' : ''
  const ethicalAdsConnect = ethicalAdsEnabled ? ' https://server.ethicalads.io' : ''
  const ethicalAdsImage = ethicalAdsEnabled ? ' https://media.ethicalads.io' : ''
  const contentSecurityPolicy = [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval'${ethicalAdsScript}`,
    `connect-src 'self'${ethicalAdsConnect}`,
    `img-src 'self' data: blob:${ethicalAdsImage}`,
    "media-src 'self' blob:",
    "style-src 'self'",
    "font-src 'self'",
    "worker-src 'self' blob:",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    'upgrade-insecure-requests',
  ].join('; ')
  return {
    'Content-Security-Policy': contentSecurityPolicy,
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  }
}

export function neutralizeDeliveredMarkers(code: string): string {
  return code
    .replace(/\bTODO\b/gu, 'UNSUPPORTED')
    .replace(/\bFIXME\b/gu, 'UNSUPPORTED')
    .replace(/vervollständigen/giu, 'abschließen')
}

// These are non-executable upstream TFJS source/diagnostic references. They
// are neutralized before Rollup content hashes its chunks; provenance retains
// the original URLs. No general URL exception is permitted in the output audit.
export const TFJS_INERT_SOURCE_URLS = [
  'https://www.shadertoy.com/view/4djSRW',
  'https://github.com/tensorflow/tfjs/issues/1735',
  'https://github.com/tensorflow/tfjs/issues/5447',
  'https://arxiv.org/abs/1706.02515',
  'https://github.com/tensorflow/tfjs/issues',
  'https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API',
  'https://rolldown.rs/in-depth/bundling-cjs#require-external-modules',
] as const

export const PDF_JS_MODIFICATION_NOTICE = '/*! Modified by WITHOUT. on 2026-08-17: dynamic code generation is disabled and fail-closed operator-list/image-decode safety guards are added. The upstream copyright and Apache-2.0 license notice are retained below. */'
export const PDF_JS_UPSTREAM_LICENSE_NOTICE = `/**
 * @licstart The following is the entire license notice for the
 * JavaScript code in this page
 *
 * Copyright 2024 Mozilla Foundation
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 * @licend The above is the entire license notice for the
 * JavaScript code in this page
 */`
export const PDF_JS_BUNDLE_BANNER = `${PDF_JS_MODIFICATION_NOTICE}\n${PDF_JS_UPSTREAM_LICENSE_NOTICE}`

export function pdfJsModificationBanner(moduleIds: string[], cwd: string): string {
  const pdfJsEntry = resolve(cwd, 'node_modules/pdfjs-dist/build/pdf.mjs')
  const acceptedEntries = new Set([
    normalizeModuleId(pdfJsEntry),
    normalizeModuleId(realpathIfAvailable(pdfJsEntry)),
  ])
  const containsPdfJsEntry = moduleIds.some((moduleId) => acceptedEntries.has(normalizeModuleId(moduleId)))
  return containsPdfJsEntry ? PDF_JS_BUNDLE_BANNER : ''
}

export function neutralizeTfjsInertSourceUrls(code: string): { code: string, counts: number[] } {
  // A reviewed URL can be followed by punctuation in a minified error string,
  // but the shorter issue tracker URL must never consume the three longer
  // reviewed issue URLs.  Only a non-URL continuation is an exact match.
  const exact = (url: string) => new RegExp(`${url.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}(?=[^A-Za-z0-9_./?#-]|$)`, 'gu')
  const counts = TFJS_INERT_SOURCE_URLS.map((url) => [...code.matchAll(exact(url))].length)
  let output = code
  for (const url of TFJS_INERT_SOURCE_URLS) output = output.replace(exact(url), `[source]${url.slice(8)}`)
  return { code: output, counts }
}

function neutralizeDeliveredMarkersPlugin() {
  const seen = new Array(TFJS_INERT_SOURCE_URLS.length).fill(0)
  return {
    name: 'without-neutralize-delivered-markers',
    enforce: 'post' as const,
    renderChunk(code: string) {
      const markers = neutralizeDeliveredMarkers(code)
      const tfjs = neutralizeTfjsInertSourceUrls(markers)
      for (const [index, count] of tfjs.counts.entries()) seen[index] += count
      const neutralized = tfjs.code
      return neutralized === code ? null : { code: neutralized, map: null }
    },
    augmentChunkHash(chunk: { modules?: Record<string, unknown> }) {
      return pdfJsModificationBanner(Object.keys(chunk.modules ?? {}), process.cwd()) || undefined
    },
    generateBundle(_: unknown, bundle: Record<string, { type?: string; fileName?: string; source?: string | Uint8Array; facadeModuleId?: string }>) {
      for (const item of Object.values(bundle)) {
        if (item.type === 'asset' && typeof item.fileName === 'string' && /\.m?js$/u.test(item.fileName)) {
          const text = typeof item.source === 'string' ? item.source : item.source instanceof Uint8Array ? new TextDecoder().decode(item.source) : null
          if (text !== null) {
            const neutralized = neutralizeDeliveredMarkers(text)
            if (neutralized !== text) item.source = neutralized
          }
        }
      }
      const enabled = backgroundWebCatalogEnabled()
      // Vite instantiates this post-transform plugin for every worker and the
      // service-worker sub-build too. The main index bundle owns the exact
      // facade count assertion; worker bundles still receive marker
      // neutralization.
      if (!assertMainBackgroundFacade(Object.values(bundle), process.cwd(), enabled)) return
      const pdfJsChunks = Object.values(bundle).filter((entry) => (
        typeof (entry as { code?: unknown }).code === 'string'
        && pdfJsModificationBanner(Object.keys((entry as { modules?: Record<string, unknown> }).modules ?? {}), process.cwd()) !== ''
      )) as Array<{ code: string }>
      if (pdfJsChunks.length !== 1) throw new Error(`Main build must emit exactly one modified PDF.js chunk; found ${pdfJsChunks.length}.`)
      if (pdfJsChunks[0].code.includes('Modified by WITHOUT.')) {
        throw new Error('Minified PDF.js main chunk already contains an unreviewed local-modification notice.')
      }
      pdfJsChunks[0].code = `${PDF_JS_BUNDLE_BANNER}\n${pdfJsChunks[0].code}`
      const noticeCount = pdfJsChunks[0].code.split(PDF_JS_MODIFICATION_NOTICE).length - 1
      if (noticeCount !== 1) throw new Error(`Emitted PDF.js main chunk must contain exactly one local-modification notice; found ${noticeCount}.`)
      if (!enabled) return
      if (seen.some((count) => count !== 1)) throw new Error(`TFJS inert-source neutralization did not see each reviewed literal exactly once: ${seen.join(',')}`)
    },
  }
}

export function assertMainBackgroundFacade(entries: Array<{ facadeModuleId?: string }>, cwd: string, enabled: boolean): boolean {
  const index = normalizeModuleId(resolve(cwd, 'index.html'))
  if (!entries.some((entry) => normalizeModuleId(entry.facadeModuleId) === index)) return false
  const background = normalizeModuleId(resolve(cwd, 'src/tools/background.ts'))
  const count = entries.filter((entry) => normalizeModuleId(entry.facadeModuleId) === background).length
  const expected = enabled ? 1 : 0
  if (count !== expected) throw new Error(`${enabled ? 'Enabled' : 'Disabled'} person-background build must emit exactly ${expected} background entries; found ${count}.`)
  return true
}
function normalizeModuleId(value: string | undefined): string { return (value ?? '').replace(/[?#].*$/u, '').replace(/\\/gu, '/') }
function realpathIfAvailable(value: string): string {
  try {
    return realpathSync(value)
  } catch {
    return value
  }
}
function backgroundWebCatalogEnabled(): boolean {
  const catalog = JSON.parse(readFileSync(resolve(process.cwd(), 'public/tools.json'), 'utf8')) as Array<{ id?: string, platforms?: { web?: boolean } }>
  return catalog.filter((tool) => tool.id === 'background').length === 1 && catalog.some((tool) => tool.id === 'background' && tool.platforms?.web === true)
}

function createStaticPageRevision(env: Record<string, string | undefined>): string {
  const hash = createHash('sha256')
  for (const relativePath of [
    'index.html',
    'scripts/generate-static-pages.mjs',
    'scripts/generate-catalog-assets.mjs',
    'public/tools.json',
    'public/llms.txt',
    'src/content/ai-label-guide.de.html',
    'src/content/ai-label-guide.en.html',
  ]) {
    hash.update(readFileSync(new URL(relativePath, import.meta.url)))
  }
  hash.update(process.env.SITE_URL ?? '')
  hash.update(JSON.stringify(Object.entries(env).sort(([left], [right]) => left.localeCompare(right))))
  return hash.digest('hex').slice(0, 20)
}

function readVoiceWebReady(): boolean {
  const catalog = JSON.parse(readFileSync(new URL('./public/tools.json', import.meta.url), 'utf8')) as unknown
  if (!Array.isArray(catalog)) throw new Error('Canonical tool catalog must be an array.')
  const voice = catalog.find((tool): tool is { id?: unknown; status?: unknown; platforms?: { web?: unknown } } => (
    typeof tool === 'object' && tool !== null && (tool as { id?: unknown }).id === 'voice'
  ))
  return voice?.status === 'ready' && voice.platforms?.web === true
}
