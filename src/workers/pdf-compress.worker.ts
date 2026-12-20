/// <reference lib="webworker" />

import { PDFDocument } from 'pdf-lib'
import {
  listDirectPdfImages,
  matchPdfImages,
  replacePdfImageWithJpeg,
} from '../utils/pdf-compress'
import type {
  PdfCompressImageCandidate,
  PdfCompressWorkerRequest,
  PdfCompressWorkerResponse,
} from '../utils/pdf-compress-worker'

const MAX_CANDIDATES = 10_000
const MAX_JPEG_BYTES = 500 * 1024 * 1024
const scope = self as DedicatedWorkerGlobalScope

scope.addEventListener('message', ({ data }: MessageEvent<PdfCompressWorkerRequest>) => {
  void replace(data).then(
    (response) => scope.postMessage(response, response.ok ? [response.bytes] : []),
    (error) => {
      console.error('Local PDF compression worker failed.', error)
      scope.postMessage({ ok: false, code: 'parse-failed' } satisfies PdfCompressWorkerResponse)
    },
  )
})

async function replace(request: PdfCompressWorkerRequest): Promise<PdfCompressWorkerResponse> {
  if (!(request?.source instanceof ArrayBuffer) || !Array.isArray(request.candidates) || request.candidates.length > MAX_CANDIDATES) {
    return { ok: false, code: 'invalid-input' }
  }
  let total = 0
  for (const candidate of request.candidates) {
    if (!validCandidate(candidate)) return { ok: false, code: 'invalid-input' }
    total += candidate.jpeg.byteLength
    if (!Number.isSafeInteger(total) || total > MAX_JPEG_BYTES) return { ok: false, code: 'invalid-input' }
  }
  let pdf: PDFDocument
  try { pdf = await PDFDocument.load(request.source, { updateMetadata: false }) }
  catch (error) {
    console.error('Local PDF parser rejected the compression document.', error)
    return { ok: false, code: 'parse-failed' }
  }
  const byPage = new Map<number, PdfCompressImageCandidate[]>()
  for (const candidate of request.candidates) {
    if (candidate.pageIndex >= pdf.getPageCount()) return { ok: false, code: 'invalid-input' }
    const page = byPage.get(candidate.pageIndex) ?? []
    page.push(candidate)
    byPage.set(candidate.pageIndex, page)
  }
  const replaced = new Set<string>()
  let matched = 0
  try {
    for (const [pageIndex, candidates] of byPage) {
      const resources = listDirectPdfImages(pdf, pageIndex)
      const matches = matchPdfImages(resources, candidates.map((value) => ({
        value,
        width: value.width,
        height: value.height,
      })))
      matched += matches.length
      for (const match of matches) {
        if (replaced.has(match.resource.refKey) || match.candidate.value.jpeg.byteLength + 128 >= match.resource.encodedBytes) continue
        await replacePdfImageWithJpeg(pdf, match.resource, new Uint8Array(match.candidate.value.jpeg))
        replaced.add(match.resource.refKey)
      }
    }
    const bytes = await pdf.save({ useObjectStreams: true, addDefaultPage: false })
    return { ok: true, bytes: ownedBuffer(bytes), replaced: replaced.size, matched }
  } catch (error) {
    console.error('Local compressed PDF could not be saved.', error)
    return { ok: false, code: 'save-failed' }
  }
}

function validCandidate(candidate: PdfCompressImageCandidate): boolean {
  return Boolean(
    candidate
    && Number.isSafeInteger(candidate.pageIndex)
    && candidate.pageIndex >= 0
    && Number.isSafeInteger(candidate.width)
    && candidate.width > 0
    && Number.isSafeInteger(candidate.height)
    && candidate.height > 0
    && candidate.jpeg instanceof ArrayBuffer
    && candidate.jpeg.byteLength >= 4,
  )
}

function ownedBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

export {}
