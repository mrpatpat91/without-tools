/**
 * Cross-browser HEIC/HEIF decoding with a vendored LGPL-3.0 single-thread
 * WebAssembly build of libheif 1.23.7 + libde265 1.1.3 (DYNAMIC_EXECUTION=0).
 * Replaces npm libheif-js because npm builds still bundle libde265 1.0.15,
 * which corrupts 4:4:4 Range Extensions iPhone HDR screenshots into red/green
 * grid tiles. Loaded lazily inside the image decode worker only when the
 * browser has no native HEIC codec, with zero network fetch other than the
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
  is_primary?(): boolean
  display(target: HeifDisplayTarget, callback: (result: HeifDisplayTarget | null) => void): void
  free?(): void
}

interface HeifDecoder {
  decode(bytes: Uint8Array): HeifImage[]
}

interface LibHeifModule {
  HeifDecoder: new () => HeifDecoder
}

type LibHeifFactory = (options: Record<string, unknown>) => LibHeifModule | Promise<LibHeifModule>

let modulePromise: Promise<LibHeifModule> | undefined

async function loadLibHeif(): Promise<LibHeifModule> {
  modulePromise ??= (async () => {
    const [{ default: factoryExport }, { default: wasmUrl }] = await Promise.all([
      import('../vendor/libheif/libheif.js'),
      import('../vendor/libheif/libheif.wasm?url'),
    ])
    const factory = (typeof factoryExport === 'function'
      ? factoryExport
      : (factoryExport as { default: unknown }).default) as LibHeifFactory
    const response = await fetch(wasmUrl, { credentials: 'same-origin' })
    if (!response.ok) throw new Error('HEIC decoder could not be loaded locally.')
    const wasmBinary = await response.arrayBuffer()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('HEIC decoder initialisation timed out.')), 30_000)
      })
      const instance = await Promise.race([
        Promise.resolve(factory({
          wasmBinary,
          locateFile: () => wasmUrl,
        })),
        timeoutPromise,
      ])
      return instance
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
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
  const image = images.find((entry) => {
    try { return Boolean(entry.is_primary?.()) } catch { return false }
  }) ?? images[0]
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
