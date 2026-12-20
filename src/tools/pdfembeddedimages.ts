import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { PDFDocument } from 'pdf-lib'
import { dctImageFilename, extractDctImages } from '../utils/pdfpolish-dct'
import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults } from '../utils/files'
import { canvasBlob, releaseCanvas } from '../utils/image'
import { probeImageHeaderDimensions } from '../utils/image-header'
import {
  PDF_EMBEDDED_IMAGE_LIMITS,
  PdfEmbeddedImageBudget,
  PdfEmbeddedImageLimitError,
  PdfEmbeddedImageTimeoutError,
  assertPdfEmbeddedImageDimensions,
  assertPdfEmbeddedImageWorkBytes,
  embeddedImageFilename,
  embeddedImagesZipFilename,
  findPdfPageRasterObjects,
  pdfRasterObjectReference,
  pdfRasterToRgba,
  settlePdfEmbeddedReaderCancellation,
  waitForPdfEmbeddedTask,
} from '../utils/pdf-embedded-images'
import { loadPdf, PdfLoadTimeoutError } from '../utils/pdfjs'
import { inspectZipArchive } from '../utils/zip-files'
import { processZipInWorker, ZipWorkerError, type ZipWorkerEntry, type ZipWorkerPackLimits } from '../utils/zip-worker'

interface PdfImageObject {
  width?: unknown
  height?: unknown
  kind?: unknown
  data?: unknown
  bitmap?: unknown
}

interface ExtractedImage {
  blob: Blob
  name: string
  width: number
  height: number
  format?: 'PNG' | 'JPG'
}

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    choose: 'Choose PDF',
    drop: 'embedded raster images',
    notice: 'JPEG images are saved byte-for-byte as .jpg without re-encoding; other rasters decoded by PDF.js are saved as PNG. Complete pages, annotations, vector graphics, text, image masks and ambiguous grouped inline-image atlases are skipped. If one image fails, the others are still delivered with a note. Web limits: 250 pages, 2,000 image operations, 100 outputs, 4,096 px / 8 MP per PNG, 24 MP combined PNG and 64 MiB total; processing stops after five minutes.',
    action: 'Extract images',
    reading: 'Reading PDF …',
    page: 'Checking page',
    encoding: 'Creating PNG files …',
    ready: 'Embedded images extracted locally.',
    empty: 'No standalone raster image was found in this PDF.',
    encrypted: 'The PDF is password-protected. Remove the password first.',
    failed: 'Images could not be extracted from this PDF.',
    limit: 'The PDF exceeds the safe local image, pixel or output limits. No partial result was created.',
    timeout: 'Local extraction exceeded a safety deadline (five minutes overall). No partial result was created.',
    memory: 'The browser does not have enough free memory for one of the embedded images.',
    cancel: 'Cancel',
    cancelled: 'Extraction cancelled.',
    zip: 'ZIP · all extracted image files',
    skippedNote: (count: number) => `Note: ${count} ${count === 1 ? 'image' : 'images'} could not be extracted and ${count === 1 ? 'was' : 'were'} skipped.`,
  } : {
    choose: 'PDF auswählen',
    drop: 'eingebettete Rasterbilder',
    notice: 'JPEG-Bilder werden unverändert (Byte für Byte, ohne Neukodierung) als .jpg gespeichert; andere von PDF.js dekodierte Rasterbilder als PNG. Vollständige Seiten, Anmerkungen, Vektorgrafiken, Text, Bildmasken und uneindeutige zusammengefasste Inline-Bildatlanten werden ausgelassen. Schlägt ein Bild fehl, werden die übrigen trotzdem mit Hinweis geliefert. Web-Grenzen: 250 Seiten, 2.000 Bildoperationen, 100 Ausgaben, je PNG 4.096 px / 8 MP, zusammen 24 MP PNG und 64 MiB; nach fünf Minuten stoppt die Verarbeitung.',
    action: 'Bilder extrahieren',
    reading: 'Lese PDF …',
    page: 'Prüfe Seite',
    encoding: 'Erstelle PNG-Dateien …',
    ready: 'Eingebettete Bilder lokal extrahiert.',
    empty: 'In dieser PDF wurde kein eigenständiges Rasterbild gefunden.',
    encrypted: 'Die PDF ist passwortgeschützt. Bitte zuerst das Passwort entfernen.',
    failed: 'Bilder konnten aus dieser PDF nicht extrahiert werden.',
    limit: 'Die PDF überschreitet die sicheren lokalen Bild-, Pixel- oder Ausgabegrenzen. Es wurde kein Teilergebnis erstellt.',
    timeout: 'Die lokale Extraktion hat ein Zeitlimit überschritten (insgesamt höchstens fünf Minuten). Es wurde kein Teilergebnis erstellt.',
    memory: 'Der Browser hat nicht genug freien Speicher für eines der eingebetteten Bilder.',
    cancel: 'Abbrechen',
    cancelled: 'Extraktion abgebrochen.',
    zip: 'ZIP · alle extrahierten Bilddateien',
    skippedNote: (count: number) => `Hinweis: ${count} ${count === 1 ? 'Bild konnte' : 'Bilder konnten'} nicht extrahiert werden und ${count === 1 ? 'wurde' : 'wurden'} übersprungen.`,
  }

  setTrustedMarkup(root, `
    <label class="drop" for="pdfembedded-file"><b>${copy.choose}</b>${copy.drop}</label>
    <input class="visually-hidden" id="pdfembedded-file" type="file" accept="application/pdf,.pdf">
    <div class="filelist" id="pdfembedded-list"></div>
    <p class="license-note">${copy.notice}</p>
    <div class="btn-row"><button class="btn" id="pdfembedded-go" type="button" disabled>${copy.action}</button><button class="btn ghost" id="pdfembedded-cancel" type="button" hidden>${copy.cancel}</button></div>
    <div class="status" id="pdfembedded-status" role="status"></div>
    <div class="result" id="pdfembedded-result"></div>
  `)

  const input = required<HTMLInputElement>(root, '#pdfembedded-file')
  const list = required<HTMLElement>(root, '#pdfembedded-list')
  const button = required<HTMLButtonElement>(root, '#pdfembedded-go')
  const cancelButton = required<HTMLButtonElement>(root, '#pdfembedded-cancel')
  const status = required<HTMLElement>(root, '#pdfembedded-status')
  const result = required<HTMLElement>(root, '#pdfembedded-result')
  let file: File | null = null
  let disposed = false
  let operation = 0
  let activeController: AbortController | null = null

  input.addEventListener('change', () => {
    activeController?.abort()
    activeController = null
    operation += 1
    file = input.files?.[0] ?? null
    renderFileList(list, file ? [file] : [])
    clearResults(result)
    setStatus(status, '')
    button.disabled = !file
  })
  cancelButton.addEventListener('click', () => {
    if (!activeController) return
    operation += 1
    activeController.abort()
    activeController = null
    cancelButton.disabled = true
    setStatus(status, copy.cancelled)
  })

  button.addEventListener('click', async () => {
    if (!file) return
    const source = file
    const token = ++operation
    const controller = new AbortController()
    activeController = controller
    let pdf: PDFDocumentProxy | null = null
    let deadlineExpired = false
    const deadlineAt = performance.now() + PDF_EMBEDDED_IMAGE_LIMITS.jobTimeoutMs
    const deadline = window.setTimeout(() => {
      deadlineExpired = true
      controller.abort()
    }, PDF_EMBEDDED_IMAGE_LIMITS.jobTimeoutMs)
    setBusy(root, button, true)
    input.disabled = true
    cancelButton.hidden = false
    cancelButton.disabled = false
    clearResults(result)

    try {
      setStatus(status, copy.reading)
      if (source.size < 5 || source.size > PDF_EMBEDDED_IMAGE_LIMITS.maxInputBytes) {
        throw new PdfEmbeddedImageLimitError('input')
      }
      const sourceBytes = await readPdfFile(source, controller.signal, deadlineAt)
      throwIfAborted(controller.signal)
      pdf = await loadPdf(sourceBytes, {
        signal: controller.signal,
        timeoutMs: remainingTimeout(deadlineAt, 120_000),
        maxPages: PDF_EMBEDDED_IMAGE_LIMITS.maxPages,
        maxImageSize: PDF_EMBEDDED_IMAGE_LIMITS.maxPixelsPerImage,
        stopAtErrors: true,
      })
      throwIfAborted(controller.signal)
      const images: ExtractedImage[] = []
      const outputBudget = new PdfEmbeddedImageBudget()
      const seenReferences = new Set<string>()
      const seenObjects = new WeakSet<object>()
      try {
        const rawDocument = await PDFDocument.load(sourceBytes)
        const counters = new Map<number, number>()
        for (const raw of extractDctImages(rawDocument)) {
          if (images.length >= PDF_EMBEDDED_IMAGE_LIMITS.maxImages) throw new PdfEmbeddedImageLimitError('images')
          outputBudget.consumePng(raw.bytes.byteLength)
          const index = (counters.get(raw.page) ?? 0) + 1
          counters.set(raw.page, index)
          if (raw.ref) seenReferences.add(raw.ref)
          images.push({ blob: new Blob([raw.bytes as BlobPart], { type: 'image/jpeg' }), name: dctImageFilename(raw.page, index), width: raw.width, height: raw.height, format: 'JPG' })
        }
      } catch (error) {
        if (error instanceof PdfEmbeddedImageLimitError) throw error
        // The raw pass is best-effort; PDF.js extraction below still runs.
      }
      let skipped = 0
      const searchBudget = { operators: 0, imageOperations: 0, objectLoads: 0 }
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        if (disposed || token !== operation) return
        setStatus(status, `${copy.page} ${pageNumber} ${english ? 'of' : 'von'} ${pdf.numPages} …`)
        const page = await waitForPdfEmbeddedTask(pdf.getPage(pageNumber), {
          signal: controller.signal,
          timeoutMs: remainingTimeout(deadlineAt, PDF_EMBEDDED_IMAGE_LIMITS.pageTimeoutMs),
          stage: 'page',
        })
        try {
          const pageResult = await extractPageImages(
            page,
            pageNumber,
            controller.signal,
            outputBudget,
            searchBudget,
            seenReferences,
            seenObjects,
            deadlineAt,
          )
          skipped += pageResult.skipped
          for (const image of pageResult.images) images.push(image)
        } finally {
          page.cleanup()
        }
        await waitForPdfEmbeddedTask(pdf.cleanup(), {
          signal: controller.signal,
          timeoutMs: remainingTimeout(deadlineAt, PDF_EMBEDDED_IMAGE_LIMITS.pageTimeoutMs),
          stage: 'cleanup',
        })
        await nextTask()
      }

      const completedPdf = pdf
      await destroyPdfForPublish(completedPdf, controller.signal, deadlineAt)
      pdf = null
      if (disposed || token !== operation) return
      throwIfAborted(controller.signal)
      remainingTimeout(deadlineAt, 1)

      if (!images.length) {
        setStatus(status, copy.empty, true)
        return
      }
      setStatus(status, copy.encoding)
      const outputs = images.map(({ blob, name, width, height, format }) => ({
        blob,
        name,
        description: `${format ?? 'PNG'} · ${width} × ${height} px · ${fmtKB(blob.size)}`,
      }))
      if (images.length > 1) {
        const entries: ZipWorkerEntry[] = []
        for (const image of images) {
          const data = await waitForPdfEmbeddedTask(image.blob.arrayBuffer(), {
            signal: controller.signal,
            timeoutMs: remainingTimeout(deadlineAt, PDF_EMBEDDED_IMAGE_LIMITS.pageTimeoutMs),
            stage: 'png-readback',
          })
          if (data.byteLength !== image.blob.size) throw new PdfEmbeddedImageLimitError('png-bytes')
          entries.push({ name: image.name, data })
        }
        throwIfAborted(controller.signal)
        const zipLimits: ZipWorkerPackLimits = {
          maxEntries: PDF_EMBEDDED_IMAGE_LIMITS.maxImages,
          maxEntryBytes: PDF_EMBEDDED_IMAGE_LIMITS.maxPngBytes,
          maxTotalBytes: PDF_EMBEDDED_IMAGE_LIMITS.maxTotalPngBytes,
          maxArchiveBytes: PDF_EMBEDDED_IMAGE_LIMITS.maxZipBytes,
          store: true,
        }
        const response = await processZipInWorker({ operation: 'pack', entries, limits: zipLimits }, controller.signal)
        remainingTimeout(deadlineAt, 1)
        if (!response.ok || response.operation !== 'pack') {
          throw new ZipWorkerError(response.ok ? 'processing-failed' : response.code)
        }
        if (response.archive.byteLength > PDF_EMBEDDED_IMAGE_LIMITS.maxZipBytes) {
          throw new PdfEmbeddedImageLimitError('zip-bytes')
        }
        const archive = new Uint8Array(response.archive)
        const summary = inspectZipArchive(archive, {
          maxEntries: PDF_EMBEDDED_IMAGE_LIMITS.maxImages,
          maxEntryBytes: PDF_EMBEDDED_IMAGE_LIMITS.maxPngBytes,
          maxTotalBytes: PDF_EMBEDDED_IMAGE_LIMITS.maxTotalPngBytes,
          maxCompressionRatio: Number.MAX_SAFE_INTEGER,
        })
        if (summary.entries !== images.length || summary.totalUncompressedBytes !== outputBudget.totalPngBytes) {
          throw new PdfEmbeddedImageLimitError('zip-bytes')
        }
        outputs.unshift({
          blob: new Blob([response.archive], { type: 'application/zip' }),
          name: embeddedImagesZipFilename(source.name),
          description: `${copy.zip} · ${fmtKB(response.archive.byteLength)}`,
        })
      }
      if (disposed || token !== operation) return
      throwIfAborted(controller.signal)
      remainingTimeout(deadlineAt, 1)
      renderResults(result, outputs)
      setStatus(status, skipped > 0 ? `${copy.ready} ${copy.skippedNote(skipped)}` : copy.ready)
    } catch (error) {
      if (disposed || token !== operation) return
      if (deadlineExpired || isTimeoutError(error)) {
        setStatus(status, copy.timeout, true)
        return
      }
      if (isAbortError(error)) {
        setStatus(status, copy.cancelled)
        return
      }
      if (isPasswordError(error)) setStatus(status, copy.encrypted, true)
      else if (isLimitError(error)) setStatus(status, copy.limit, true)
      else if (isMemoryError(error)) setStatus(status, copy.memory, true)
      else setStatus(status, copy.failed, true)
    } finally {
      window.clearTimeout(deadline)
      try {
        if (pdf) await settlePdfDestroy(pdf)
      } finally {
        if (!disposed) {
          if (activeController === controller) activeController = null
          setBusy(root, button, false)
          input.disabled = false
          button.disabled = !file
          cancelButton.hidden = true
          cancelButton.disabled = false
        }
      }
    }
  })

  return () => {
    disposed = true
    operation += 1
    activeController?.abort()
    activeController = null
    file = null
    clearResults(result)
    root.removeAttribute('aria-busy')
  }
}

async function extractPageImages(
  page: PDFPageProxy,
  pageNumber: number,
  signal: AbortSignal,
  outputBudget: PdfEmbeddedImageBudget,
  searchBudget: { operators: number; imageOperations: number; objectLoads: number },
  seenReferences: Set<string>,
  seenObjects: WeakSet<object>,
  deadlineAt: number,
): Promise<{ images: ExtractedImage[]; skipped: number }> {
  const candidates = await findPdfPageRasterObjects(page, {
    signal,
    budget: searchBudget,
    operatorTimeoutMs: remainingTimeout(deadlineAt, PDF_EMBEDDED_IMAGE_LIMITS.pageTimeoutMs),
    objectTimeoutMs: remainingTimeout(deadlineAt, PDF_EMBEDDED_IMAGE_LIMITS.objectTimeoutMs),
    disableAnnotations: true,
  })
  const images: ExtractedImage[] = []
  let skipped = 0
  for (const candidate of candidates) {
    throwIfAborted(signal)
    if (!acceptUniqueRasterObject(candidate, seenReferences, seenObjects)) continue
    outputBudget.consumeUniqueRaster()
    try {
      const image = await imageObjectToPng(candidate, signal, outputBudget, deadlineAt)
      if (!image) continue
      images.push({ ...image, name: embeddedImageFilename(pageNumber, images.length + 1) })
    } catch (error) {
      if (isAbortError(error) || isTimeoutError(error) || error instanceof PdfEmbeddedImageLimitError) throw error
      skipped += 1
    }
  }
  return { images, skipped }
}

async function imageObjectToPng(
  value: unknown,
  signal: AbortSignal,
  budget: PdfEmbeddedImageBudget,
  deadlineAt: number,
): Promise<Omit<ExtractedImage, 'name'> | null> {
  throwIfAborted(signal)
  if (!value || typeof value !== 'object') return null
  const image = value as PdfImageObject
  const width = Number(image.width)
  const height = Number(image.height)
  const pixels = assertPdfEmbeddedImageDimensions(width, height)
  const bitmapSource = isCanvasSource(image.bitmap) ? image.bitmap : null
  const directSource = isCanvasSource(value) ? value : null
  const imageData = typeof ImageData !== 'undefined' && value instanceof ImageData ? value : null
  const rasterData = isRasterBytes(image.data) ? image.data : null
  if (!bitmapSource && !directSource && !imageData && !rasterData) return null
  assertCanvasSourceDimensions(bitmapSource ?? directSource, width, height)
  if (imageData && (imageData.width !== width || imageData.height !== height)) {
    throw new Error('Embedded ImageData dimensions are inconsistent.')
  }
  assertPdfEmbeddedImageWorkBytes(pixels, rasterData?.byteLength ?? pixels * 4)
  budget.consumeImage(width, height)

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const drawing = canvas.getContext('2d')
  if (!drawing) throw new Error('Canvas unavailable.')
  try {
    if (bitmapSource) drawing.drawImage(bitmapSource, 0, 0, width, height)
    else if (imageData) drawing.putImageData(imageData, 0, 0)
    else if (rasterData) {
      const rgba = pdfRasterToRgba({ width, height, kind: Number(image.kind) || undefined, data: rasterData })
      drawing.putImageData(new ImageData(rgba, width, height), 0, 0)
    } else if (directSource) drawing.drawImage(directSource, 0, 0, width, height)
    const blob = await waitForPdfEmbeddedTask(canvasBlob(canvas, 'image/png'), {
      signal,
      timeoutMs: remainingTimeout(deadlineAt, PDF_EMBEDDED_IMAGE_LIMITS.outputDecodeTimeoutMs),
      stage: 'png-encode',
    })
    throwIfAborted(signal)
    budget.consumePng(blob.size)
    await verifyPngBlob(blob, width, height, signal, deadlineAt)
    return { blob, width, height }
  } finally {
    releaseCanvas(canvas)
  }
}

function acceptUniqueRasterObject(value: unknown, references: Set<string>, objects: WeakSet<object>): boolean {
  if (!value || typeof value !== 'object') return true
  const reference = pdfRasterObjectReference(value)
  if (reference) {
    if (references.has(reference)) return false
    references.add(reference)
  }
  if (objects.has(value)) return false
  objects.add(value)
  return true
}

async function verifyPngBlob(blob: Blob, width: number, height: number, signal: AbortSignal, deadlineAt: number): Promise<void> {
  const headerBuffer = await waitForPdfEmbeddedTask(blob.slice(0, 32).arrayBuffer(), {
    signal,
    timeoutMs: remainingTimeout(deadlineAt, PDF_EMBEDDED_IMAGE_LIMITS.outputDecodeTimeoutMs),
    stage: 'png-header',
  })
  const dimensions = probeImageHeaderDimensions(new Uint8Array(headerBuffer), 'image/png', 'raster')
  if (!dimensions || dimensions.width !== width || dimensions.height !== height) {
    throw new Error('PNG output dimensions could not be verified.')
  }
  if (typeof createImageBitmap !== 'function') throw new Error('PNG output decoder is unavailable.')
  const bitmap = await waitForPdfEmbeddedTask(createImageBitmap(blob), {
    signal,
    timeoutMs: remainingTimeout(deadlineAt, PDF_EMBEDDED_IMAGE_LIMITS.outputDecodeTimeoutMs),
    stage: 'png-decode',
    disposeLateValue: (lateBitmap) => lateBitmap.close(),
  })
  try {
    if (bitmap.width !== width || bitmap.height !== height) throw new Error('PNG output dimensions changed after decoding.')
  } finally {
    bitmap.close()
  }
}

function assertCanvasSourceDimensions(source: CanvasImageSource | null, width: number, height: number): void {
  if (!source) return
  const dimensions = canvasSourceDimensions(source)
  if (!dimensions) return
  assertPdfEmbeddedImageDimensions(dimensions.width, dimensions.height)
  if (dimensions.width !== width || dimensions.height !== height) throw new Error('Embedded image dimensions are inconsistent.')
}

function canvasSourceDimensions(source: CanvasImageSource): { width: number; height: number } | null {
  if (typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement) {
    return { width: source.naturalWidth, height: source.naturalHeight }
  }
  if ('width' in source && 'height' in source) {
    const width = Number(source.width)
    const height = Number(source.height)
    if (Number.isFinite(width) && Number.isFinite(height)) return { width, height }
  }
  return null
}

function isRasterBytes(value: unknown): value is Uint8Array | Uint8ClampedArray {
  return ArrayBuffer.isView(value)
    && !(value instanceof DataView)
    && typeof (value as { length?: unknown }).length === 'number'
    && typeof (value as { byteLength?: unknown }).byteLength === 'number'
}

function isCanvasSource(value: unknown): value is CanvasImageSource {
  if (!value || typeof value !== 'object') return false
  if (typeof ImageBitmap !== 'undefined' && value instanceof ImageBitmap) return true
  if (typeof HTMLCanvasElement !== 'undefined' && value instanceof HTMLCanvasElement) return true
  if (typeof HTMLImageElement !== 'undefined' && value instanceof HTMLImageElement) return true
  if (typeof OffscreenCanvas !== 'undefined' && value instanceof OffscreenCanvas) return true
  return false
}

function isPasswordError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'PasswordException' || /password/i.test(error.message))
}

function isMemoryError(error: unknown): boolean {
  return error instanceof RangeError || (error instanceof Error && /memory|allocation|canvas|array buffer/i.test(error.message))
}

function isLimitError(error: unknown): boolean {
  return error instanceof PdfEmbeddedImageLimitError
    || (error instanceof ZipWorkerError && error.code === 'unsafe-archive')
    || (error instanceof Error && /safe local limit|page count exceeds|maximum allowed size|invalid for bounded decoding/i.test(error.message))
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof PdfEmbeddedImageTimeoutError
    || error instanceof PdfLoadTimeoutError
    || (error instanceof ZipWorkerError && error.code === 'timed-out')
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException('Operation aborted.', 'AbortError')
}

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

async function settlePdfDestroy(pdf: PDFDocumentProxy): Promise<void> {
  try {
    await waitForPdfEmbeddedTask(pdf.destroy(), {
      timeoutMs: PDF_EMBEDDED_IMAGE_LIMITS.cleanupTimeoutMs,
      stage: 'document-cleanup',
    })
  } catch {
    // Cleanup is initiated before the timeout. A stuck PDF.js teardown must not
    // keep the UI busy indefinitely, and no output is published from this path.
  }
}

async function destroyPdfForPublish(pdf: PDFDocumentProxy, signal: AbortSignal, deadlineAt: number): Promise<void> {
  await waitForPdfEmbeddedTask(pdf.destroy(), {
    signal,
    timeoutMs: remainingTimeout(deadlineAt, PDF_EMBEDDED_IMAGE_LIMITS.cleanupTimeoutMs),
    stage: 'document-cleanup',
  })
}

async function readPdfFile(file: File, signal: AbortSignal, deadlineAt: number): Promise<Uint8Array> {
  const output = new Uint8Array(file.size)
  const reader = file.stream().getReader()
  let cancellation: Promise<void> | undefined
  const startCancellation = (): Promise<void> => {
    cancellation ??= Promise.resolve().then(() => reader.cancel()).catch(() => undefined)
    return cancellation
  }
  const abort = (): void => { void startCancellation() }
  signal.addEventListener('abort', abort, { once: true })
  let offset = 0
  try {
    while (true) {
      const result = await waitForPdfEmbeddedTask(reader.read(), {
        signal,
        timeoutMs: remainingTimeout(deadlineAt, PDF_EMBEDDED_IMAGE_LIMITS.jobTimeoutMs),
        stage: 'file-read',
      })
      if (result.done) break
      if (!(result.value instanceof Uint8Array) || offset + result.value.byteLength > output.byteLength) {
        throw new PdfEmbeddedImageLimitError('input')
      }
      output.set(result.value, offset)
      offset += result.value.byteLength
    }
    if (offset !== output.byteLength) throw new PdfEmbeddedImageLimitError('input')
    return output
  } finally {
    signal.removeEventListener('abort', abort)
    await settlePdfEmbeddedReaderCancellation(reader, startCancellation())
  }
}

function remainingTimeout(deadlineAt: number, stageMaximum: number): number {
  const remaining = Math.ceil(deadlineAt - performance.now())
  if (remaining <= 0) throw new PdfEmbeddedImageTimeoutError('job')
  return Math.max(1, Math.min(stageMaximum, remaining))
}
