/// <reference lib="webworker" />

import {
  clip,
  degrees,
  endPath,
  PDFDocument,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
} from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import type { PdfSignWorkerRequest, PdfSignWorkerResponse } from '../utils/pdf-sign-worker'
import {
  isValidPdfSignTextOverlays,
  pdfSignFontBytes,
  pdfSignFontMetrics,
  previewTextToPdfPlacement,
} from '../utils/pdf-sign-text'
import {
  fitSignaturePlacement,
  hasProportionalSignatureAspect,
  isNormalizedSignatureRect,
  previewRectToPdfImagePlacement,
  type SignaturePosition,
} from '../utils/signature-placement'

const scope = self as DedicatedWorkerGlobalScope
const MAX_PDF_BYTES = 150 * 1024 * 1024
const MAX_PAGES = 1_000

scope.addEventListener('message', ({ data }: MessageEvent<PdfSignWorkerRequest>) => {
  void sign(data).then(
    (response) => scope.postMessage(response, response.ok ? [response.bytes] : []),
    (error) => {
      console.error('Local PDF signing worker failed.', error)
      scope.postMessage({ ok: false, code: 'parse-failed' } satisfies PdfSignWorkerResponse)
    },
  )
})

async function sign(request: PdfSignWorkerRequest): Promise<PdfSignWorkerResponse> {
  if (
    !request
    || !(request.pdf instanceof ArrayBuffer)
    || !(request.signature instanceof ArrayBuffer)
    || request.pdf.byteLength < 5
    || request.pdf.byteLength > MAX_PDF_BYTES
    || request.signature.byteLength < 8
    || request.signature.byteLength > 20 * 1024 * 1024
    || !Number.isSafeInteger(request.page)
    || !hasValidPlacement(request)
    || !isValidPdfSignTextOverlays(request.textOverlays)
  ) return { ok: false, code: 'invalid-input' }

  let pdf: PDFDocument
  try { pdf = await PDFDocument.load(request.pdf, { updateMetadata: false }) }
  catch (error) {
    console.error('Local PDF parser rejected the signing document.', error)
    return { ok: false, code: 'parse-failed' }
  }
  if (pdf.getPageCount() < 1 || pdf.getPageCount() > MAX_PAGES) return { ok: false, code: 'parse-failed' }
  if (request.page < 1 || request.page > pdf.getPageCount()) return { ok: false, code: 'invalid-input' }
  const pageIndex = request.page - 1
  const page = pdf.getPage(pageIndex)
  try {
    const embedded = await pdf.embedPng(request.signature)
    if (request.placement) {
      if (!hasProportionalSignatureAspect(request.placement, embedded.width / embedded.height, page.getCropBox(), page.getRotation().angle)) {
        return { ok: false, code: 'invalid-input' }
      }
      const placement = previewRectToPdfImagePlacement(request.placement, page.getCropBox(), page.getRotation().angle)
      page.drawImage(embedded, { ...placement, rotate: degrees(placement.rotate) })
    } else {
      page.drawImage(embedded, fitSignaturePlacement(
        embedded.width,
        embedded.height,
        page.getWidth(),
        page.getHeight(),
        request.position!,
        request.sizePercent!,
      ))
    }
    if (request.textOverlays?.length) {
      pdf.registerFontkit(fontkit)
      const font = await pdf.embedFont(pdfSignFontBytes(), { subset: true })
      const crop = page.getCropBox()
      const rotation = page.getRotation().angle
      page.pushOperators(
        pushGraphicsState(),
        rectangle(crop.x, crop.y, crop.width, crop.height),
        clip(),
        endPath(),
      )
      try {
        for (const overlay of request.textOverlays) {
          const metrics = pdfSignFontMetrics(overlay.text)
          if (!metrics) return { ok: false, code: 'invalid-input' }
          if (Math.abs(font.widthOfTextAtSize(overlay.text, 1) - metrics.advanceWidthAtSizeOne) > 1e-7) {
            return { ok: false, code: 'invalid-input' }
          }
          let placement
          try { placement = previewTextToPdfPlacement(overlay, crop, rotation, metrics) }
          catch (error) {
            console.error('Local PDF text placement was rejected.', error)
            return { ok: false, code: 'invalid-input' }
          }
          page.drawText(overlay.text, {
            font,
            size: placement.size,
            x: placement.x,
            y: placement.y,
            rotate: degrees(placement.rotate),
          })
        }
      } finally {
        page.pushOperators(popGraphicsState())
      }
    }
  } catch (error) {
    console.error('Local signature image could not be embedded.', error)
    return { ok: false, code: 'signature-failed' }
  }
  try {
    const bytes = await pdf.save({ useObjectStreams: true })
    return { ok: true, bytes: ownedBuffer(bytes), pageIndex }
  } catch (error) {
    console.error('Local signed PDF could not be saved.', error)
    return { ok: false, code: 'save-failed' }
  }
}

function isPosition(value: unknown): value is SignaturePosition {
  return value === 'br' || value === 'bl' || value === 'bc'
}

function hasValidPlacement(request: PdfSignWorkerRequest): boolean {
  if (request.placement !== undefined) return isNormalizedSignatureRect(request.placement)
  return isPosition(request.position)
    && Number.isFinite(request.sizePercent)
    && request.sizePercent! > 0
    && request.sizePercent! <= 100
}

function ownedBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

export {}
