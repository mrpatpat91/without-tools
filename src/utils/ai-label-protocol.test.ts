import { writeFileSync } from 'node:fs'
import { PDFDocument, PDFName } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { createAiLabelProtocolPdf, type AiLabelProtocolData } from './ai-label-protocol'

const baseData: AiLabelProtocolData = {
  locale: 'de',
  createdAt: new Date('2026-08-08T12:34:56.000Z'),
  answers: { authenticity: 'unclear', technicalEdit: 'no', context: 'public' },
  level: 2,
  metadataTypeLabel: 'KI-generiert',
  metadataTypeUri: 'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia',
  contextTextProvided: true,
  visibleLabelApplied: false,
  visibleLabelDetails: 'Aus - vom Anwender abweichend von der Empfehlung gewählt',
  files: [{ sourceName: 'entwurf.jpg', outputName: 'entwurf-ki.jpg' }],
}

describe('AI self-assessment protocol PDF', () => {
  it('creates a loadable A4 record with metadata in both languages', async () => {
    for (const locale of ['de', 'en'] as const) {
      const bytes = await createAiLabelProtocolPdf({ ...baseData, locale })
      const document = await PDFDocument.load(bytes, { updateMetadata: false })
      expect(document.getTitle()).toBe(locale === 'de'
        ? 'Verarbeitungsprotokoll zur Selbsteinschätzung'
        : 'Processing record of self-assessment')
      expect(document.catalog.get(PDFName.of('Lang'))?.toString()).toBe(`(${locale})`)
      expect(document.getPageCount()).toBe(1)
      expect(document.getPages()[0].getSize()).toEqual({ width: 595.28, height: 841.89 })
    }
  })

  it('keeps every file in an unlimited multipage batch and accepts Unicode names', async () => {
    const files = Array.from({ length: 180 }, (_, index) => ({
      sourceName: `${index + 1}-作品-${'sehr-langer-dateiname-'.repeat(8)}📄.jpg`,
      outputName: `${index + 1}-作品-ausgabe.jpg`,
    }))
    const bytes = await createAiLabelProtocolPdf({ ...baseData, files })
    const document = await PDFDocument.load(bytes, { updateMetadata: false })
    expect(document.getPageCount()).toBeGreaterThan(10)
    for (const page of document.getPages()) expect(page.getSize()).toEqual({ width: 595.28, height: 841.89 })
  })

  it('can write a deterministic visual-QA fixture when requested', async () => {
    const output = process.env.WRITE_AI_PROTOCOL_FIXTURE
    if (!output) return
    const bytes = await createAiLabelProtocolPdf(baseData)
    writeFileSync(output, bytes)
    expect(bytes.byteLength).toBeGreaterThan(1_000)
  })

  it('rejects an invalid date or an empty file list', async () => {
    await expect(createAiLabelProtocolPdf({ ...baseData, createdAt: new Date(Number.NaN) })).rejects.toThrow(RangeError)
    await expect(createAiLabelProtocolPdf({ ...baseData, files: [] })).rejects.toThrow(RangeError)
  })
})
