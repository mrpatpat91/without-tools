import createQpdfModule from '../vendor/qpdf/qpdf.js'
import { reencodePdfImages, type PdfImageEncoder } from '../utils/pdf-compress-images'
import { planStructureCompression } from '../utils/pdf-compress-plan'
import type {
  PdfCompressStructureRequest,
  PdfCompressStructureResponse,
} from '../utils/pdf-compress-structure-protocol'
import { sameOriginWorkerURL } from '../utils/worker-url'

interface Scope {
  onmessage: ((event: MessageEvent<PdfCompressStructureRequest>) => void) | null
  postMessage(message: PdfCompressStructureResponse, transfer?: Transferable[]): void
}
const scope = globalThis as unknown as Scope

scope.onmessage = ({ data }) => { void run(data) }

async function run(request: PdfCompressStructureRequest): Promise<void> {
  try {
    if (!(request.input instanceof ArrayBuffer) || request.input.byteLength < 8) throw new Error('invalid')
    const source = new Uint8Array(request.input)
    const wasmURL = sameOriginWorkerURL(request.wasmUrl, globalThis.location)
    const result = await planStructureCompression(source, request.targetBytes, {
      qpdf: (bytes) => runQpdf(bytes, wasmURL),
      images: (bytes, level) => reencodePdfImages(bytes, level, encodeJpeg),
    }, (step, total) => scope.postMessage({ type: 'progress', step, total }))
    const copy = new Uint8Array(result.bytes.byteLength)
    copy.set(result.bytes)
    scope.postMessage({
      type: 'done', bytes: copy.buffer, level: result.level, replaced: result.replaced,
      reached: result.reached, savedBytes: result.savedBytes,
    }, [copy.buffer])
  } catch {
    scope.postMessage({ type: 'error' })
  }
}

async function runQpdf(input: Uint8Array, wasmURL: string): Promise<Uint8Array> {
  const qpdf = await createQpdfModule({ locateFile: (name) => name.endsWith('.wasm') ? wasmURL : name })
  const fs = qpdf.FS
  fs.writeFile('/input.pdf', input)
  try {
    const code = qpdf.callMain([
      '--recompress-flate', '--compression-level=9', '--object-streams=generate',
      '--coalesce-contents', '/input.pdf', '/output.pdf',
    ])
    if (code !== 0 && code !== 3) throw new Error('qpdf failed')
    const view = fs.readFile('/output.pdf')
    const out = new Uint8Array(view.byteLength)
    out.set(view)
    if (out.byteLength < 8 || String.fromCharCode(...out.subarray(0, 5)) !== '%PDF-') throw new Error('bad output')
    return out
  } finally {
    for (const path of ['/input.pdf', '/output.pdf']) { try { fs.unlink(path) } catch { /* absent */ } }
  }
}

const encodeJpeg: PdfImageEncoder = async (source, level) => {
  const scale = Math.min(1, level.maxDimension / Math.max(source.width, source.height))
  const width = Math.max(1, Math.round(source.width * scale))
  const height = Math.max(1, Math.round(source.height * scale))
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, height)
  let bitmap: ImageBitmap
  if (source.kind === 'jpeg') {
    // PDF viewers ignore EXIF Orientation inside embedded DCTDecode JPEGs.
    bitmap = await createImageBitmap(new Blob([source.data as BlobPart], { type: 'image/jpeg' }), { imageOrientation: 'none' })
  } else {
    const rgba = new Uint8ClampedArray(source.width * source.height * 4)
    for (let i = 0, p = 0; i < rgba.length; i += 4, p += source.channels) {
      rgba[i] = source.data[p]
      rgba[i + 1] = source.data[p + (source.channels === 3 ? 1 : 0)]
      rgba[i + 2] = source.data[p + (source.channels === 3 ? 2 : 0)]
      rgba[i + 3] = 255
    }
    bitmap = await createImageBitmap(new ImageData(rgba, source.width, source.height))
  }
  try { ctx.drawImage(bitmap, 0, 0, width, height) } finally { bitmap.close() }
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: level.quality })
  return { jpeg: new Uint8Array(await blob.arrayBuffer()), width, height }
}
