import { afterEach, describe, expect, it, vi } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import {
  PDF_IMAGE_KIND,
  PDF_EMBEDDED_IMAGE_LIMITS,
  PdfEmbeddedImageBudget,
  assertPdfEmbeddedImageWorkBytes,
  embeddedImageFilename,
  embeddedImagesZipFilename,
  findPdfPageRasterObjects,
  pdfRasterObjectReference,
  pdfRasterToRgba,
  settlePdfEmbeddedReaderCancellation,
  waitForPdfEmbeddedTask,
} from './pdf-embedded-images'

afterEach(() => vi.useRealTimers())

describe('pdfRasterToRgba', () => {
  it('wandelt RGB-Pixel in deckendes RGBA um', () => {
    expect(Array.from(pdfRasterToRgba({
      width: 2,
      height: 1,
      kind: PDF_IMAGE_KIND.rgb24Bit,
      data: new Uint8Array([255, 0, 0, 0, 128, 255]),
    }))).toEqual([255, 0, 0, 255, 0, 128, 255, 255])
  })

  it('behält den Alphakanal von RGBA-Daten', () => {
    expect(Array.from(pdfRasterToRgba({
      width: 1,
      height: 1,
      kind: PDF_IMAGE_KIND.rgba32Bit,
      data: new Uint8ClampedArray([10, 20, 30, 40]),
    }))).toEqual([10, 20, 30, 40])
  })

  it('entpackt 1-Bit-Graustufen zeilenweise', () => {
    const rgba = pdfRasterToRgba({
      width: 3,
      height: 1,
      kind: PDF_IMAGE_KIND.grayscale1Bit,
      data: new Uint8Array([0b1010_0000]),
    })
    expect(Array.from(rgba)).toEqual([
      255, 255, 255, 255,
      0, 0, 0, 255,
      255, 255, 255, 255,
    ])
  })

  it('weist übergroße Rasterbilder vor der RGBA-Allokation ab', () => {
    expect(() => pdfRasterToRgba({
      width: 4_097,
      height: 4_096,
      data: new Uint8Array(1),
    })).toThrow(/Verarbeitungslimit/)
  })

  it('weist unvollständige große Rasterdaten vor der RGBA-Allokation ab', () => {
    expect(() => pdfRasterToRgba({
      width: 4_000,
      height: 3_000,
      kind: PDF_IMAGE_KIND.rgb24Bit,
      data: new Uint8Array(1),
    })).toThrow(/Rasterbilddatenlänge/)
  })
})

describe('Dateinamen für eingebettete Bilder', () => {
  it('sind stabil sortierbar und an das Quelldokument gebunden', () => {
    expect(embeddedImageFilename(2, 7)).toBe('seite-0002-bild-007.png')
    expect(embeddedImageFilename(1_000, 1)).toBe('seite-1000-bild-001.png')
    expect(embeddedImagesZipFilename('Katalog.pdf')).toBe('Katalog-bilder.zip')
  })

  it('verwendet nur plausible stabile PDF-Referenzen zur dokumentweiten Deduplizierung', () => {
    expect(pdfRasterObjectReference({ ref: '4R' })).toBe('4R')
    expect(pdfRasterObjectReference({ ref: '4R2' })).toBe('4R2')
    expect(pdfRasterObjectReference({ ref: 'g_d0_img_p1_1' })).toBeNull()
    expect(pdfRasterObjectReference({ ref: '../../gleich.png' })).toBeNull()
  })
})

describe('PDF.js Bildobjekte', () => {
  it('begrenzt auch eine nie erfüllte Stream-Cancellation und gibt die UI frei', async () => {
    vi.useFakeTimers()
    const releaseLock = vi.fn()
    const reader = {
      cancel: vi.fn(() => new Promise<void>(() => {})),
      releaseLock,
    }
    const cleanup = settlePdfEmbeddedReaderCancellation(reader)
    const cleanupExpectation = expect(cleanup).resolves.toBeUndefined()

    await vi.advanceTimersByTimeAsync(PDF_EMBEDDED_IMAGE_LIMITS.cleanupTimeoutMs)
    await cleanupExpectation
    expect(reader.cancel).toHaveBeenCalledTimes(1)
    expect(releaseLock).toHaveBeenCalledTimes(1)
  })

  it('begrenzt ungelöste Objektcallbacks und beachtet expliziten Abbruch', async () => {
    vi.useFakeTimers()
    const page = fakePage({ fnArray: [85], argsArray: [['img_pending']] })
    const pending = findPdfPageRasterObjects(page as never, { objectTimeoutMs: 25 })
    const timeoutExpectation = expect(pending).rejects.toMatchObject({ name: 'PdfEmbeddedImageTimeoutError', stage: 'object' })
    await vi.advanceTimersByTimeAsync(25)
    await timeoutExpectation

    const controller = new AbortController()
    controller.abort()
    await expect(findPdfPageRasterObjects(page as never, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('begrenzt eine ungelöste Operatorliste und ignoriert späte Taskwerte sicher', async () => {
    vi.useFakeTimers()
    let resolveLate: ((value: { close: () => void }) => void) | undefined
    const close = vi.fn()
    const pending = waitForPdfEmbeddedTask(new Promise<{ close: () => void }>((resolve) => { resolveLate = resolve }), {
      timeoutMs: 20,
      stage: 'fixture',
      disposeLateValue: (value) => value.close(),
    })
    const timeoutExpectation = expect(pending).rejects.toMatchObject({ name: 'PdfEmbeddedImageTimeoutError', stage: 'fixture' })
    await vi.advanceTimersByTimeAsync(20)
    await timeoutExpectation
    resolveLate?.({ close })
    await Promise.resolve()
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('zählt Inline-Gruppen, exportiert aber keinen PDF.js-Rendereratlas', async () => {
    const budget = { operators: 0, imageOperations: 0, objectLoads: 0 }
    const atlas = { width: 50, height: 50, data: new Uint8Array(10_000) }
    const page = fakePage({
      fnArray: [87],
      argsArray: [[atlas, [{}, {}, {}]]],
    })
    await expect(findPdfPageRasterObjects(page as never, { budget })).resolves.toEqual([])
    expect(budget).toEqual({ operators: 1, imageOperations: 3, objectLoads: 0 })
  })

  it('deaktiviert Annotationen nur für den explizit begrenzten Extraktionspfad', async () => {
    const getOperatorList = vi.fn(() => Promise.resolve({ fnArray: [], argsArray: [] }))
    const page = {
      ...fakePage({ fnArray: [], argsArray: [] }),
      getOperatorList,
    }
    await findPdfPageRasterObjects(page as never, { disableAnnotations: true })
    expect(getOperatorList).toHaveBeenCalledWith({ annotationMode: 0 })

    getOperatorList.mockClear()
    await findPdfPageRasterObjects(page as never)
    expect(getOperatorList).toHaveBeenCalledWith()
  })

  it('erzwingt dokumentweite Operator- und Rasterreferenzgrenzen vor dem Objektzugriff', async () => {
    const operatorPage = fakePage({ fnArray: [1], argsArray: [[]] })
    await expect(findPdfPageRasterObjects(operatorPage as never, {
      budget: { operators: PDF_EMBEDDED_IMAGE_LIMITS.maxOperators, imageOperations: 0, objectLoads: 0 },
    })).rejects.toMatchObject({ name: 'PdfEmbeddedImageLimitError', code: 'operators' })

    const objectPage = fakePage({ fnArray: [85], argsArray: [['img_limit']] })
    await expect(findPdfPageRasterObjects(objectPage as never, {
      budget: { operators: 0, imageOperations: 0, objectLoads: PDF_EMBEDDED_IMAGE_LIMITS.maxObjectLoads },
    })).rejects.toMatchObject({ name: 'PdfEmbeddedImageLimitError', code: 'objects' })
  })

  it('findet ein wiederverwendetes Mehrseitenbild über page.objs und commonObjs', async () => {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const source = await PDFDocument.create()
    const png = await source.embedPng(base64Bytes('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nXQAAAAASUVORK5CYII='))
    for (let pageNumber = 0; pageNumber < 3; pageNumber += 1) {
      const page = source.addPage()
      page.drawImage(png, { x: 20, y: 20, width: 50, height: 50 })
      if (pageNumber === 0) page.drawImage(png, { x: 90, y: 20, width: 50, height: 50 })
    }

    const task = getDocument({ data: await source.save(), isEvalSupported: false })
    const pdf = await task.promise
    try {
      const references: string[] = []
      for (let pageNumber = 1; pageNumber <= 3; pageNumber += 1) {
        const pdfPage = await pdf.getPage(pageNumber)
        const images = await findPdfPageRasterObjects(pdfPage)
        expect(images).toHaveLength(1)
        expect(images[0]).toMatchObject({ width: 1, height: 1 })
        references.push(pdfRasterObjectReference(images[0]) ?? '')
        pdfPage.cleanup()
        await pdf.cleanup()
      }
      expect(references).toEqual(['4R', '4R', '4R'])
    } finally {
      await pdf.destroy()
    }
  }, 30_000)
})

describe('dokumentweites Bildbudget', () => {
  it('begrenzt Kanten, Einzel-/Gesamtpixel und Bildzahl bei n−1/n/n+1', () => {
    const budget = new PdfEmbeddedImageBudget()
    expect(() => budget.consumeImage(PDF_EMBEDDED_IMAGE_LIMITS.maxEdge + 1, 1)).toThrow(/safe local limit/)
    for (let index = 0; index < PDF_EMBEDDED_IMAGE_LIMITS.maxImages; index += 1) budget.consumeImage(1, 1)
    expect(budget.images).toBe(PDF_EMBEDDED_IMAGE_LIMITS.maxImages)
    expect(() => budget.consumeImage(1, 1)).toThrow(/safe local limit/)

    const pixels = new PdfEmbeddedImageBudget()
    for (let index = 0; index < 3; index += 1) pixels.consumeImage(4_000, 2_000)
    expect(pixels.totalPixels).toBe(PDF_EMBEDDED_IMAGE_LIMITS.maxTotalPixels)
    expect(() => pixels.consumeImage(1, 1)).toThrow(/safe local limit/)
  })

  it('begrenzt PNG-Einzel- und Summenbytes bei n/n+1', () => {
    const exact = new PdfEmbeddedImageBudget()
    exact.consumePng(PDF_EMBEDDED_IMAGE_LIMITS.maxTotalPngBytes)
    expect(exact.totalPngBytes).toBe(PDF_EMBEDDED_IMAGE_LIMITS.maxTotalPngBytes)
    expect(() => exact.consumePng(1)).toThrow(/safe local limit/)

    const oversized = new PdfEmbeddedImageBudget()
    expect(() => oversized.consumePng(PDF_EMBEDDED_IMAGE_LIMITS.maxPngBytes + 1)).toThrow(/safe local limit/)
  })

  it('begrenzt den transienten Bild-Workset bei n/n+1', () => {
    const exactSourceBytes = PDF_EMBEDDED_IMAGE_LIMITS.maxImageWorkBytes - 8_000_000 * 12
    expect(assertPdfEmbeddedImageWorkBytes(8_000_000, exactSourceBytes)).toBe(PDF_EMBEDDED_IMAGE_LIMITS.maxImageWorkBytes)
    expect(() => assertPdfEmbeddedImageWorkBytes(8_000_000, exactSourceBytes + 1)).toThrow(/safe local limit/)
  })

  it('begrenzt aufgelöste eindeutige Raster bei n/n+1', () => {
    const budget = new PdfEmbeddedImageBudget()
    for (let index = 0; index < PDF_EMBEDDED_IMAGE_LIMITS.maxUniqueRasters; index += 1) budget.consumeUniqueRaster()
    expect(budget.uniqueRasters).toBe(PDF_EMBEDDED_IMAGE_LIMITS.maxUniqueRasters)
    expect(() => budget.consumeUniqueRaster()).toThrow(/safe local limit/)
  })
})

function base64Bytes(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0))
}

function fakePage(operatorList: { fnArray: number[]; argsArray: unknown[][] }): object {
  return {
    getOperatorList: () => Promise.resolve(operatorList),
    objs: { has: () => false, get: (_reference: string, _callback?: (value: unknown) => void) => undefined },
    commonObjs: { has: () => false, get: (_reference: string, _callback?: (value: unknown) => void) => undefined },
  }
}
