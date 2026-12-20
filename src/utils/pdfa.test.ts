import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFStream,
  PDFString,
  decodePDFRawStream,
} from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import rgbProfileUrl from '../vendor/icc/sRGB2014.icc?inline'
import {
  addPdfaRasterPage,
  createPdfaPreparationDocument,
  createPdfaXmp,
  inspectRgbIccProfile,
  preparedPdfFilename,
} from './pdfa'

const ONE_PIXEL_JPEG = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAEf/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPwF//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPwF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9oADAMBAAIAAwAAABD/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEDAQE/EB//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAECAQE/EB//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAE/EB//2Q=='

describe('PDF/A-2b best-effort preparation', () => {
  it('installs the checked local RGB profile and the required PDF/A identification metadata', async () => {
    const profile = await localProfileBytes()
    expect(inspectRgbIccProfile(profile)).toEqual({
      byteLength: 3024,
      colorSpace: 'RGB ',
      profileConnectionSpace: 'XYZ ',
      majorVersion: 2,
    })

    const timestamp = new Date('2026-08-08T12:34:56.000Z')
    const document = await createPdfaPreparationDocument(profile, timestamp)
    await addPdfaRasterPage(document, base64Bytes(ONE_PIXEL_JPEG), 595.28, 841.89)
    const saved = await document.save({ useObjectStreams: true })
    const reopened = await PDFDocument.load(saved, { updateMetadata: false })

    const metadata = reopened.catalog.lookup(PDFName.of('Metadata'), PDFStream)
    expect(metadata).toBeInstanceOf(PDFRawStream)
    const xmp = new TextDecoder().decode((metadata as PDFRawStream).getContents())
    expect(xmp).toContain('<pdfaid:part>2</pdfaid:part>')
    expect(xmp).toContain('<pdfaid:conformance>B</pdfaid:conformance>')
    expect(xmp).toContain('<dc:format>application/pdf</dc:format>')
    expect(xmp).toContain('<xmp:CreateDate>2026-08-08T12:34:56.000Z</xmp:CreateDate>')

    const intents = reopened.catalog.lookup(PDFName.of('OutputIntents'), PDFArray)
    expect(intents.size()).toBe(1)
    const intent = intents.lookup(0, PDFDict)
    expect(intent.lookup(PDFName.of('S'), PDFName).decodeText()).toBe('GTS_PDFA1')
    expect(intent.lookup(PDFName.of('OutputConditionIdentifier'), PDFString).decodeText()).toBe('sRGB2014')
    const embeddedProfile = intent.lookup(PDFName.of('DestOutputProfile'), PDFStream)
    expect(embeddedProfile).toBeInstanceOf(PDFRawStream)
    const rawProfile = embeddedProfile as PDFRawStream
    expect(rawProfile.dict.lookup(PDFName.of('N'), PDFNumber).asNumber()).toBe(3)
    expect(decodePDFRawStream(rawProfile).decode()).toEqual(profile)
  })

  it('builds an image-only page without carrying interactive source structures', async () => {
    const document = await createPdfaPreparationDocument(await localProfileBytes())
    await addPdfaRasterPage(document, base64Bytes(ONE_PIXEL_JPEG), 300, 400)
    const saved = await document.save({ useObjectStreams: true })
    const reopened = await PDFDocument.load(saved, { updateMetadata: false })

    expect(reopened.getPageCount()).toBe(1)
    expect(reopened.getPage(0).getSize()).toEqual({ width: 300, height: 400 })
    expect(reopened.context.trailerInfo.Encrypt).toBeUndefined()
    expect(reopened.context.trailerInfo.Info).toBeUndefined()
    const identifiers = reopened.context.lookup(reopened.context.trailerInfo.ID, PDFArray)
    expect(identifiers.size()).toBe(2)
    expect(identifiers.get(0).toString()).toBe(identifiers.get(1).toString())
    expect(identifiers.get(0).toString()).toMatch(/^<[0-9A-Fa-f]{32}>$/)
    for (const key of ['AcroForm', 'Names', 'OpenAction', 'AA']) {
      expect(reopened.catalog.has(PDFName.of(key))).toBe(false)
    }
    const page = reopened.getPage(0).node
    expect(page.Annots()).toBeUndefined()
    expect(page.has(PDFName.of('AA'))).toBe(false)
    const fonts = page.Resources()?.lookupMaybe(PDFName.Font, PDFDict)
    expect(fonts?.keys() ?? []).toHaveLength(0)
  })

  it('rejects malformed profiles and empty raster data', async () => {
    expect(() => inspectRgbIccProfile(new Uint8Array(127))).toThrow(/incomplete/)
    const profile = await localProfileBytes()
    const altered = profile.slice()
    altered[36] = 0
    expect(() => inspectRgbIccProfile(altered)).toThrow(/signature/)

    const document = await createPdfaPreparationDocument(profile)
    await expect(addPdfaRasterPage(document, new Uint8Array(), 300, 400)).rejects.toThrow(/empty/)
    await expect(addPdfaRasterPage(document, base64Bytes(ONE_PIXEL_JPEG), 0, 400)).rejects.toThrow(/positive/)
  })

  it('keeps filenames and XMP wording explicit and deterministic', () => {
    expect(preparedPdfFilename('bericht.final.pdf', 'de')).toBe('bericht.final-pdfa-vorbereitet.pdf')
    expect(preparedPdfFilename('report.pdf', 'en')).toBe('report-pdfa-prepared.pdf')
    expect(preparedPdfFilename('.pdf', 'de')).toBe('dokument-pdfa-vorbereitet.pdf')

    const xmp = createPdfaXmp(new Date('2026-08-08T00:00:00.000Z'))
    expect(xmp).toContain('xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/"')
    expect(xmp).toContain('<?xpacket end="w"?>')
  })
})

async function localProfileBytes(): Promise<Uint8Array> {
  const response = await fetch(rgbProfileUrl)
  if (!response.ok) throw new Error(`ICC fixture could not be loaded (${response.status}).`)
  return new Uint8Array(await response.arrayBuffer())
}

function base64Bytes(value: string): Uint8Array {
  const binary = atob(value)
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}

describe('invisible text layer', () => {
  it('draws invisible, extractable text over a raster page', async () => {
    const { addPdfaInvisibleText, embedPdfaTextFont } = await import('./pdfa')
    const doc = await createPdfaPreparationDocument(await localProfileBytes())
    const textFont = await embedPdfaTextFont(doc)
    const page = await addPdfaRasterPage(doc, Uint8Array.from(atob(ONE_PIXEL_JPEG), (c) => c.charCodeAt(0)), 200, 100)
    const n = addPdfaInvisibleText(page, textFont, [
      { str: 'Grüße Welt', transform: [12, 0, 0, 12, 10, 50] },
      { str: '   ', transform: [12, 0, 0, 12, 10, 50] },
    ], [1, 0, 0, -1, 0, 100])
    expect(n).toBe(1)
    const bytes = await doc.save({ useObjectStreams: false })
    expect(bytes.byteLength).toBeGreaterThan(1000)
  })
})
