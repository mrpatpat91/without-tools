import { afterEach, describe, expect, it, vi } from 'vitest'
import { collectManifestUrls, defersRuntimeAssetsUntilAction, prepareToolOffline, toolRuntimeAssets } from './offline'
import type { BuildManifest } from './offline'
import { readFileSync } from 'node:fs'

describe('Offline-Assetauflösung', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('does not eagerly enumerate action-gated speech or retired media runtime assets', () => {
    expect(toolRuntimeAssets('voice', {})).toEqual([])
    expect(toolRuntimeAssets('convert', {})).toEqual([])
  })

  it('adds only the pinned single-thread OCR worker, core and local language data', () => {
    expect(toolRuntimeAssets('ocr', {})).toEqual([
      '/vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/worker.min.js',
      '/vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/tesseract-core-lstm.js',
      '/vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/tesseract-core-lstm.wasm',
      '/vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/lang/deu.traineddata.gz',
      '/vendor/tesseract/v6.0.1-csp-d057159e-note-0ac16e79/lang/eng.traineddata.gz',
    ])
    expect(toolRuntimeAssets('ocr', {}).join(' ')).not.toMatch(/simd|thread|pthread/i)
  })

  it('adds only the pinned local, non-threaded upscaling model and runtime', () => {
    expect(toolRuntimeAssets('upscale', {})).toEqual([
      '/vendor/upscale/sesr_nchw_fp32.onnx',
      '/vendor/onnxruntime/v1.21.0-jsep-single-thread/ort-wasm-simd.jsep.mjs',
      '/vendor/onnxruntime/v1.21.0-jsep-single-thread/ort-wasm-simd.jsep.wasm',
    ])
    expect(toolRuntimeAssets('upscale', {}).join(' ')).not.toMatch(/threaded|pthread/i)
  })

  it('does not eagerly prepare large model runtimes merely because a Ready route mounted', () => {
    const main = readFileSync(new URL('../main.ts', import.meta.url), 'utf8')
    const upscale = readFileSync(new URL('../tools/upscale.ts', import.meta.url), 'utf8')

    expect(['upscale', 'voice'].every(defersRuntimeAssetsUntilAction)).toBe(true)
    expect(defersRuntimeAssetsUntilAction('background')).toBe(true)
    expect(['ocr', 'convert', 'audioprocess'].some(defersRuntimeAssetsUntilAction)).toBe(false)
    expect(main).toContain('{ includeRuntimeAssets: !defersRuntime }')
    expect(main).toContain('Tool shell ready. The local model downloads only after you start.')
    expect(main).toContain('Werkzeugoberfläche bereit. Das lokale Modell wird erst nach dem Start geladen.')
    expect(upscale).toContain('const client = await getWorkerClient()')
    expect(upscale).toContain("button.addEventListener('click', handleUpscale)")
    const fileChangeHandler = upscale.slice(
      upscale.indexOf('async function handleFileChange()'),
      upscale.indexOf('function handleOptionChange()'),
    )
    expect(fileChangeHandler).not.toContain('getRuntime(')
    expect(upscale).not.toContain('void getRuntime(')
  })

  it('prepares the upscaler shell without model bytes until runtime assets are explicitly requested', async () => {
    const prepare = async (includeRuntimeAssets: boolean): Promise<string[]> => {
      const stored = new Set<string>()
      const requested: string[] = []
      const cache = {
        match: vi.fn(async (request: Request) => stored.has(request.url) ? new Response('cached') : undefined),
        put: vi.fn(async (request: Request) => { stored.add(request.url) }),
      }
      vi.stubGlobal('window', {
        location: { origin: 'https://without.test' },
        caches: { open: vi.fn(async () => cache) },
      })
      vi.stubGlobal('navigator', {})
      vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
        const url = input instanceof Request ? input.url : String(input)
        requested.push(url)
        if (url.endsWith('/asset-manifest.json')) {
          return new Response(JSON.stringify({
            'src/tools/upscale.ts': { file: 'assets/upscale.js' },
          }), { headers: { 'content-type': 'application/json' } })
        }
        return new Response('asset')
      }))

      await prepareToolOffline('upscale', 'en/upscale-image', () => undefined, {}, { includeRuntimeAssets })
      vi.unstubAllGlobals()
      return requested
    }

    const shellRequests = await prepare(false)
    expect(shellRequests.some((url) => url.includes('/assets/upscale.js'))).toBe(true)
    expect(shellRequests.some((url) => url.includes('/vendor/upscale/'))).toBe(false)
    expect(shellRequests.some((url) => url.includes('/vendor/onnxruntime/'))).toBe(false)

    const explicitRequests = await prepare(true)
    expect(explicitRequests.some((url) => url.endsWith('/vendor/upscale/sesr_nchw_fp32.onnx'))).toBe(true)
    expect(explicitRequests.some((url) => url.endsWith('/vendor/onnxruntime/v1.21.0-jsep-single-thread/ort-wasm-simd.jsep.wasm'))).toBe(true)
  })

  it('reuses versioned cached assets instead of forcing every model chunk to reload', () => {
    const source = readFileSync(new URL('./offline.ts', import.meta.url), 'utf8')
    const worker = readFileSync(new URL('../sw.ts', import.meta.url), 'utf8')
    expect(source).toContain("const CACHE_NAME = 'lokal-tools-v5'")
    expect(worker).toContain("const RUNTIME_CACHE = 'lokal-tools-v5'")
    expect(worker).toContain('RETIRED_RUNTIME_PATHS')
    expect(worker).toContain('background-removal|ffmpeg|whisper')
    expect(source).toContain('if (await cache.match(request, { ignoreVary: true }))')
    expect(source).toContain('if (await replacementServiceWorkerPending())')
    expect(source).toContain('registration?.installing || registration?.waiting')
    expect(source).not.toContain("cache: 'reload'")
    expect(worker).toContain('await storeRuntimeResponse(runtime, request, response)')
    expect(worker).toContain('A full or restricted cache must not turn a valid online response')
  })

  it('retires the complete known background closure without evicting unrelated v5 model caches', () => {
    const worker = readFileSync(new URL('../sw.ts', import.meta.url), 'utf8')
    const priorV5Closure = {
      cache: 'lokal-tools-v5',
      files: [
        'background-BHmvihvP.js',
        'dist-Csuq55zc.js',
        'dist-BggoT4i5.js',
        'dist-Ccc0XKJx.js',
      ],
    }
    const currentCache = worker.match(/const RUNTIME_CACHE = '([^']+)'/u)?.[1]

    expect(priorV5Closure.files).toHaveLength(4)
    expect(currentCache).toBe(priorV5Closure.cache)
    expect(worker).toContain("const RUNTIME_CACHE = 'lokal-tools-v5'")
    expect(worker).toContain("name.startsWith('lokal-tools-') && name !== RUNTIME_CACHE")
    expect(worker).toContain('staleShell || staleToolCache || staleWorkboxCache ? caches.delete(name)')
    for (const file of priorV5Closure.files.slice(1)) expect(worker).toContain(file.replace('.js', ''))
    expect(worker).toContain('isStaleLocalSpeechRequest(url)')
    expect(worker).toContain('isProtectedLocalSpeechRequest')
  })

  it('keeps the bounded table-merge worker inside its route chunk for complete offline preparation', () => {
    const client = readFileSync(new URL('./table-merge-worker.ts', import.meta.url), 'utf8')
    const tool = readFileSync(new URL('../tools/tablemerge.ts', import.meta.url), 'utf8')
    expect(client).toContain("table-merge.worker.ts?worker&inline")
    expect(tool).not.toContain('@duckdb/duckdb-wasm')
    expect(toolRuntimeAssets('tablemerge', {})).toEqual([])
  })

  it('nimmt Abhängigkeiten eines Werkzeugs auf, aber nicht alle Routen des App-Einstiegs', () => {
    const manifest: BuildManifest = {
      'index.html': {
        file: 'assets/index.js',
        css: ['assets/index.css'],
        dynamicImports: ['src/tools/anderes.ts'],
      },
      'src/tools/convert.ts': {
        file: 'assets/convert.js',
        imports: ['_image.js'],
      },
      '_image.js': {
        file: 'assets/image.js',
        imports: ['index.html'],
        dynamicImports: ['avif-decoder'],
      },
      'avif-decoder': { file: 'assets/avif-decoder.js' },
      'src/tools/anderes.ts': { file: 'assets/anderes.js' },
    }
    const urls = new Set<string>()

    collectManifestUrls(manifest, 'src/tools/convert.ts', urls, new Set())

    expect([...urls]).toEqual([
      '/assets/convert.js',
      '/assets/image.js',
      '/assets/index.js',
      '/assets/index.css',
      '/assets/avif-decoder.js',
    ])
  })

  it('nimmt beim Datei-Diff den lokalen DOCX-Code sowie PDF- und PDF-Worker-Assets auf', () => {
    const manifest: BuildManifest = {
      'index.html': {
        file: 'assets/index.js',
        css: ['assets/index.css'],
        dynamicImports: ['src/tools/anderes.ts'],
      },
      'src/tools/diff.ts': {
        file: 'assets/diff.js',
        imports: ['index.html'],
        dynamicImports: ['src/utils/pdfjs.ts'],
      },
      'src/utils/pdfjs.ts': {
        file: 'assets/pdfjs.js',
        assets: ['assets/pdf.worker.js'],
      },
      'src/tools/anderes.ts': { file: 'assets/anderes.js' },
    }
    const urls = new Set<string>()

    collectManifestUrls(manifest, 'src/tools/diff.ts', urls, new Set())

    expect([...urls]).toEqual([
      '/assets/diff.js',
      '/assets/index.js',
      '/assets/index.css',
      '/assets/pdfjs.js',
      '/assets/pdf.worker.js',
    ])
  })
})
