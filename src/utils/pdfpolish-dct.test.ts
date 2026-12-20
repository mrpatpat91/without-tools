import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { dctImageFilename, extractDctImages } from './pdfpolish-dct'

function tinyJpeg(): Uint8Array {
  // SOI, SOF0 (8-bit, 2x3, 3 components), EOI — enough for pdf-lib to embed.
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x03, 0x00, 0x02, 0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00,
    0xff, 0xd9,
  ])
}

describe('raw DCT extraction', () => {
  it('returns the embedded JPEG bytes unchanged and assigns them to pages', async () => {
    const document = await PDFDocument.create()
    const source = tinyJpeg()
    const image = await document.embedJpg(source)
    const page = document.addPage([100, 100])
    page.drawImage(image, { x: 0, y: 0, width: 10, height: 10 })
    document.addPage([100, 100])
    const reloaded = await PDFDocument.load(await document.save())
    const images = extractDctImages(reloaded)
    expect(images).toHaveLength(1)
    expect(images[0].page).toBe(1)
    expect(images[0].width).toBe(2)
    expect(images[0].height).toBe(3)
    expect(images[0].ref).toMatch(/^[1-9]\d*R(?:[1-9]\d*)?$/)
    expect(Array.from(images[0].bytes)).toEqual(Array.from(source))
  })

  it('names files by page and index', () => {
    expect(dctImageFilename(2, 1)).toBe('seite-0002-bild-001.jpg')
    expect(dctImageFilename(0, 4)).toBe('bild-004.jpg')
  })
})
