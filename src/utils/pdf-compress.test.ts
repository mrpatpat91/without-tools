import { describe, expect, it } from 'vitest'
import { PDFBool, PDFDocument, PDFName, PDFStream } from 'pdf-lib'
import {
  listDirectPdfImages,
  matchPdfImages,
  rasterCandidate,
  replacePdfImageWithJpeg,
} from './pdf-compress'

const PNG = base64Bytes('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nXQAAAAASUVORK5CYII=')
const JPEG = base64Bytes('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAEf/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPwF//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPwF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9oADAMBAAIAAwAAABAf/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPxB//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPxB//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxB//9k=')

describe('structure-preserving PDF image compression', () => {
  it('lists direct opaque images and replaces the original indirect object', async () => {
    const document = await PDFDocument.create()
    const page = document.addPage([300, 200])
    page.drawText('Text bleibt erhalten', { x: 20, y: 160 })
    const image = await document.embedPng(PNG)
    page.drawImage(image, { x: 20, y: 20, width: 100, height: 100 })
    await image.embed()
    document.context.lookup(image.ref, PDFStream).dict.set(PDFName.of('ImageMask'), PDFBool.False)

    const resources = listDirectPdfImages(document, 0)
    expect(resources).toHaveLength(1)
    await replacePdfImageWithJpeg(document, resources[0], JPEG)

    const stream = document.context.lookup(resources[0].ref, PDFStream)
    expect(stream.dict.lookup(PDFName.of('Filter'), PDFName)).toBe(PDFName.of('DCTDecode'))

    const saved = await document.save({ useObjectStreams: true })
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const loaded = await getDocument({ data: saved, isEvalSupported: false }).promise
    try {
      const loadedPage = await loaded.getPage(1)
      const text = await loadedPage.getTextContent()
      expect(text.items.map((item) => 'str' in item ? item.str : '').join(' ')).toContain('Text bleibt erhalten')
    } finally {
      await loaded.destroy()
    }
  }, 30_000)

  it('matches only unambiguous dimensions', () => {
    const ref = { tag: '1 0 R' }
    const resources = [
      { ref, refKey: ref.tag, width: 800, height: 600, encodedBytes: 10_000 },
      { ref, refKey: '2 0 R', width: 100, height: 100, encodedBytes: 1_000 },
      { ref, refKey: '3 0 R', width: 100, height: 100, encodedBytes: 1_000 },
    ] as never
    const candidates = [
      { value: 'large', width: 800, height: 600 },
      { value: 'square-a', width: 100, height: 100 },
      { value: 'square-b', width: 100, height: 100 },
    ]
    expect(matchPdfImages(resources, candidates)).toEqual([
      { resource: resources[0], candidate: candidates[0] },
    ])
  })

  it('rejects invalid decoded image dimensions', () => {
    expect(rasterCandidate({ width: 10, height: 20 })).toMatchObject({ width: 10, height: 20 })
    expect(rasterCandidate({ width: 0, height: 20 })).toBeNull()
    expect(rasterCandidate({ width: Number.NaN, height: 20 })).toBeNull()
  })
})

function base64Bytes(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0))
}
