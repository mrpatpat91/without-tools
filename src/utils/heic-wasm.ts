/**
 * Cross-browser HEIC/HEIF decoding with the pinned LGPL-3.0 libheif-js 1.19.8
 * single-thread WebAssembly build. It is imported lazily inside the image
 * decode worker only when the browser has no native HEIC codec, so Safari and
 * all non-HEIC inputs never download it. The build contains no dynamic code
 * generation, no SharedArrayBuffer and no network fetch other than the
 * same-origin WASM asset resolved by the bundler.
 */
import { hasSafeImageSourceDimensions } from './image-protocol'

interface HeifDisplayTarget {
  data: Uint8ClampedArray<ArrayBuffer>
  width: number
  height: number
}

interface HeifImage {
  get_width(): number
  get_height(): number
  display(target: HeifDisplayTarget, callback: (result: HeifDisplayTarget | null) => void): void
  free?(): void
}

interface HeifDecoder {
  decode(bytes: Uint8Array): HeifImage[]
}

interface LibHeifModule {
  HeifDecoder: new () => HeifDecoder
}

type LibHeifFactory = (options: Record<string, unknown>) => LibHeifModule

let modulePromise: Promise<LibHeifModule> | undefined

async function loadLibHeif(): Promise<LibHeifModule> {
  modulePromise ??= (async () => {
    const [{ default: factoryExport }, { default: wasmUrl }] = await Promise.all([
      import('libheif-js/libheif-wasm/libheif.js'),
      import('libheif-js/libheif-wasm/libheif.wasm?url'),
    ])
    const factory = (typeof factoryExport === 'function'
      ? factoryExport
      : (factoryExport as { default: unknown }).default) as LibHeifFactory
    const response = await fetch(wasmUrl, { credentials: 'same-origin' })
    if (!response.ok) throw new Error('HEIC decoder could not be loaded locally.')
    const wasmBinary = await response.arrayBuffer()
    return await new Promise<LibHeifModule>((resolve, reject) => {
      let instance: LibHeifModule | undefined
      let initialized = false
      const timer = setTimeout(() => reject(new Error('HEIC decoder initialisation timed out.')), 30_000)
      const settle = (): void => {
        if (!initialized || !instance) return
        clearTimeout(timer)
        resolve(instance)
      }
      try {
        instance = factory({
          wasmBinary,
          locateFile: () => wasmUrl,
          onRuntimeInitialized: () => {
            initialized = true
            settle()
          },
          onAbort: (reason: unknown) => {
            clearTimeout(timer)
            reject(new Error(`HEIC decoder aborted: ${String(reason)}`))
          },
        })
        settle()
      } catch (error) {
        clearTimeout(timer)
        reject(error)
      }
    })
  })()
  modulePromise.catch(() => {
    modulePromise = undefined
  })
  return modulePromise
}

/** Decode the primary HEIC image to RGBA pixels. Throws on unsafe geometry. */
export async function decodeHeicToImageData(bytes: ArrayBuffer): Promise<ImageData> {
  const libheif = await loadLibHeif()
  const decoder = new libheif.HeifDecoder()
  const images = decoder.decode(new Uint8Array(bytes))
  const image = images[0]
  if (!image) throw new Error('No HEIC image found.')
  try {
    const width = image.get_width()
    const height = image.get_height()
    if (!hasSafeImageSourceDimensions(width, height)) throw new Error('HEIC dimensions exceed the local safety limit.')
    const target: HeifDisplayTarget = { data: new Uint8ClampedArray(width * height * 4), width, height }
    const result = await new Promise<HeifDisplayTarget | null>((resolve) => image.display(target, resolve))
    if (!result) throw new Error('HEIC image could not be decoded.')
    return new ImageData(result.data, width, height)
  } finally {
    for (const entry of images) entry.free?.()
  }
}
