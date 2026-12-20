import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, stat } from 'node:fs/promises'
import { LEGACY_IMPLEMENTATION_PATHS, RESTORED_WEB_TOOL_IDS, legacyOutputError } from './legacy-runtime-policy.mjs'

test('all ten restored web tools including person background removal stay enabled', async () => {
  const catalog = JSON.parse(await readFile(new URL('../public/tools.json', import.meta.url), 'utf8'))
  const restored = catalog.filter((tool) => RESTORED_WEB_TOOL_IDS.includes(tool.id))
  assert.deepEqual(restored.map((tool) => tool.id).sort(), [...RESTORED_WEB_TOOL_IDS].sort())
  assert.ok(restored.every((tool) => tool.platforms?.ios === true && tool.platforms?.web === true && tool.status === 'ready'))
  const background = catalog.find((tool) => tool.id === 'background')
  assert.deepEqual(background?.platforms, { web: true, ios: true })
  assert.equal(background?.status, 'ready')
})

test('the old FFmpeg and IMG.LY source closure is absent without banning the new Voice implementation', async () => {
  for (const path of LEGACY_IMPLEMENTATION_PATHS) {
    await assert.rejects(stat(new URL(`../${path}`, import.meta.url)), (error) => error?.code === 'ENOENT', path)
  }
  assert.ok((await stat(new URL('../src/utils/voice.ts', import.meta.url))).isFile())
  assert.ok((await stat(new URL('../src/utils/voice-worker.ts', import.meta.url))).isFile())
})

test('legacy validator allows active restored routes but rejects disabled background output, old runtimes, source offers and maps', () => {
  for (const path of [
    'en/voice-memo-to-text/index.html',
    'video-in-gif/index.html', 'en/convert-trim-audio/index.html', 'en/remove-background/index.html', 'hintergrund-entfernen/index.html',
  ]) assert.equal(legacyOutputError(path, `href="/${path}"`), null)
  for (const [name, content] of [
    ['source-offer/without-web-source.tar.gz', ''], ['quellcode/index.html', ''],
    ['assets/hidden.js', 'href="/en/source/"'], ['assets/hidden.js', '@imgly/background-removal'],
    ['assets/hidden.js', 'vendor/ffmpeg/ffmpeg-core.wasm'], ['assets/leak.js.map', ''],
    ['assets/legacy.css', 'body{background:url("/vendor/ffmpeg/ffmpeg-core.wasm")}'],
    ['sitemap.xml', '<loc>https://without.tools/source-offer/without-web-source.tar.gz</loc>'],
  ]) assert.ok(legacyOutputError(name, content), `${name} must be rejected`)
})

test('service-worker exemption allows only exact legacy cache-eviction markers', () => {
  const cacheEviction = String.raw`const retired=[/\/vendor\/(?:background-removal|ffmpeg|whisper)\//u,/ffmpeg-core-/u]`
  assert.equal(legacyOutputError('sw.js', cacheEviction, { allowServiceWorkerEviction: true }), null)
  assert.ok(legacyOutputError('assets/runtime.js', cacheEviction), 'legacy eviction markers are allowed only in sw.js')
  for (const content of [
    `${cacheEviction};fetch('/source-offer/')`,
    `${cacheEviction};fetch('/en/source/')`,
    `${cacheEviction};import('@imgly/background-removal')`,
    String.raw`const retired=[/\/vendor\/(?:ffmpeg|background-removal|whisper)\//u,/ffmpeg-core-/u]`,
  ]) assert.ok(legacyOutputError('sw.js', content, { allowServiceWorkerEviction: true }), 'sw.js leak must be rejected')
})
