import { PDFDocument, PDFName } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { PDF_IMAGE_LEVELS, reencodePdfImages, unpredictPng } from './pdf-compress-images'
import { planStructureCompression } from './pdf-compress-plan'

const bytes = (n: number): Uint8Array => new Uint8Array(n)

describe('planStructureCompression', () => {
  it('stops after the lossless pass when the target is met', async () => {
    let imageCalls = 0
    const r = await planStructureCompression(bytes(1000), 800, {
      qpdf: async () => bytes(700),
      images: async (b) => { imageCalls += 1; return { bytes: b, replaced: 1 } },
    })
    expect(r).toMatchObject({ level: -1, reached: true, savedBytes: 300 })
    expect(imageCalls).toBe(0)
  })

  it('escalates to the mildest level meeting the target', async () => {
    const sizes = [900, 700, 500, 300, 100]
    const r = await planStructureCompression(bytes(1000), 600, {
      qpdf: async (b) => b,
      images: async (_b, level) => ({ bytes: bytes(sizes[PDF_IMAGE_LEVELS.indexOf(level)]), replaced: 2 }),
    })
    expect(r.level).toBe(2)
    expect(r.reached).toBe(true)
  })

  it('never fails: returns the best result even if the target is missed', async () => {
    const r = await planStructureCompression(bytes(1000), 10, {
      qpdf: async () => { throw new Error('boom') },
      images: async () => { throw new Error('boom') },
    })
    expect(r.bytes.byteLength).toBe(1000)
    expect(r.reached).toBe(false)
    expect(r.savedBytes).toBe(0)
  })

  it('returns the smallest candidate when no level reaches the target', async () => {
    const r = await planStructureCompression(bytes(1000), 10, {
      qpdf: async (b) => b,
      images: async () => ({ bytes: bytes(400), replaced: 1 }),
    })
    expect(r.bytes.byteLength).toBe(400)
    expect(r.reached).toBe(false)
  })
})

describe('unpredictPng', () => {
  it('reverses the Up and Sub filters', () => {
    const out = unpredictPng(new Uint8Array([1, 1, 1, 1, 2, 1, 1, 1]), 3, 1, 2)
    expect(Array.from(out ?? [])).toEqual([1, 2, 3, 2, 3, 4])
  })
  it('rejects truncated data', () => {
    expect(unpredictPng(new Uint8Array(3), 3, 1, 2)).toBeNull()
  })
})

describe('reencodePdfImages', () => {
  it('re-encodes a flate image and keeps the smaller result', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage([100, 100])
    const width = 64
    const height = 64
    const pixels = new Uint8Array(width * height * 3)
    for (let i = 0; i < pixels.length; i += 1) pixels[i] = Math.imul(i + 1, 2654435761) >>> 24 ^ (Math.imul(i, 40503) >>> 7)
    const image = doc.context.flateStream(pixels, {
      Type: 'XObject', Subtype: 'Image', Width: width, Height: height,
      ColorSpace: 'DeviceRGB', BitsPerComponent: 8,
    })
    const ref = doc.context.register(image)
    page.node.setXObject(PDFName.of('Im0'), ref)
    const input = await doc.save()
    let seen = 0
    const out = await reencodePdfImages(input, PDF_IMAGE_LEVELS[0], async (source) => {
      expect(source.kind).toBe('raw')
      expect(source.data.byteLength).toBe(width * height * 3)
      seen += 1
      return { jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), width: 8, height: 8 }
    })
    expect(seen).toBe(1)
    expect(out.replaced).toBe(1)
    const reloaded = await PDFDocument.load(out.bytes)
    expect(reloaded.getPageCount()).toBe(1)
  })
})
