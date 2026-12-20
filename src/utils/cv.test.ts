import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { COPY_DE, createCvPdf, type CvData, type CvFontAssets, type TemplateId, type TimelineEntry } from '../tools/cv'

const CV_FONT_FILES = {
  regular: readFileSync(new URL('../vendor/cv/fonts/NotoSans-Regular.ttf', import.meta.url)),
  bold: readFileSync(new URL('../vendor/cv/fonts/NotoSans-Bold.ttf', import.meta.url)),
} satisfies CvFontAssets

function station(index: number, kind: 'work' | 'education'): TimelineEntry {
  return {
    title: `${kind === 'work' ? 'Position' : 'Abschluss'} ${index + 1}`,
    place: `${kind === 'work' ? 'Unternehmen' : 'Hochschule'} ${index + 1}`,
    from: String(2000 + index),
    to: String(2001 + index),
    description: `Beschreibung der Station ${index + 1} mit mehreren Angaben für den automatischen Seitenumbruch.`,
  }
}

const manyEntries: CvData = {
  name: 'Erika Mustermann',
  professionalTitle: 'Projektleitung',
  email: 'erika@example.test',
  phone: '',
  location: 'Berlin',
  website: '',
  profile: 'Kurzprofil für den mehrseitigen Lebenslauf.',
  work: Array.from({ length: 12 }, (_, index) => station(index, 'work')),
  education: Array.from({ length: 12 }, (_, index) => station(index, 'education')),
  skills: Array.from({ length: 40 }, (_, index) => `Kenntnis ${index + 1}`),
  languages: Array.from({ length: 40 }, (_, index) => `Sprache ${index + 1}`),
}

describe('CV timeline entries', () => {
  it.each(['clear', 'line', 'compact'] satisfies TemplateId[])('flows more than four work and education entries across %s PDF pages', async (template) => {
    const bytes = await createCvPdf(manyEntries, template, COPY_DE, false, CV_FONT_FILES)
    const document = await PDFDocument.load(bytes, { updateMetadata: false })

    expect(document.getPageCount()).toBeGreaterThan(1)
  })

  it('preserves common Unicode CV text instead of replacing it with question marks', async () => {
    const data: CvData = {
      name: 'Łukasz Żółć',
      professionalTitle: 'Développeur · Αθήνα',
      email: 'lukasz@example.test',
      phone: '+49 30 123456',
      location: 'Київ',
      website: 'example.test',
      profile: 'Crème brûlée — Straße „größer“; český, Türkçe.',
      work: [{
        title: 'Ingénieur R&D',
        place: 'Société Łódź',
        from: '2021',
        to: 'heute',
        description: 'Résumé: naïve façade, 42 €.',
      }],
      education: [],
      skills: ['Koordination', 'Příprava'],
      languages: ['Deutsch', 'Ελληνικά', 'Українська'],
    }

    const bytes = await createCvPdf(data, 'clear', COPY_DE, false, CV_FONT_FILES)
    const text = await extractPdfText(bytes)

    for (const expected of [
      'Łukasz Żółć',
      'Développeur · Αθήνα',
      'Київ',
      'Crème brûlée — Straße „größer“; český, Türkçe.',
      'Ingénieur R&D',
      'Société Łódź',
      'Résumé: naïve façade, 42 €.',
      'Ελληνικά',
      'Українська',
    ]) {
      expect(text).toContain(expected)
    }
    expect(text).not.toContain('?')
  }, 30_000)

  it('rejects a character outside the bundled font instead of silently corrupting it', async () => {
    await expect(createCvPdf({ ...manyEntries, name: 'Erika 😀' }, 'clear', COPY_DE, false, CV_FONT_FILES))
      .rejects.toThrow(/U\+1F600/)
  })

  it('pins the exact local Noto Sans font files', () => {
    expect(sha256(CV_FONT_FILES.regular)).toBe('b85c38ecea8a7cfb39c24e395a4007474fa5a4fc864f6ee33309eb4948d232d5')
    expect(sha256(CV_FONT_FILES.bold)).toBe('c976e4b1b99edc88775377fcc21692ca4bfa46b6d6ca6522bfda505b28ff9d6a')
  })

  it('contains no station-count guard or four-entry product message', () => {
    const source = readFileSync(new URL('../tools/cv.ts', import.meta.url), 'utf8')

    expect(source).not.toContain('MAX_ENTRIES')
    expect(source).not.toMatch(/childElementCount\s*>=/)
    expect(source).not.toContain('bis zu vier Stationen')
    expect(source).not.toContain('Up to four entries')
    expect(source).not.toContain('maxlength=')
    expect(source).not.toMatch(/\.slice\(0,\s*24\)/)
    expect(source).not.toContain('truncateText')
  })

  it.each(['clear', 'line', 'compact'] satisfies TemplateId[])('embeds a PNG and JPEG photo cleanly in the %s PDF header', async (template) => {
    const pngBytes = new Uint8Array(Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    ))
    const jpgBytes = new Uint8Array(Buffer.from(
      '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
      'base64',
    ))

    const baseCv: CvData = {
      ...manyEntries,
      work: [station(0, 'work')],
      education: [station(0, 'education')],
      skills: ['TypeScript'],
      languages: ['Deutsch'],
    }
    const pngPdf = await createCvPdf({ ...baseCv, photo: { format: 'png', bytes: pngBytes, width: 300, height: 400 } }, template, COPY_DE, false, CV_FONT_FILES)
    const jpgPdf = await createCvPdf({ ...baseCv, photo: { format: 'jpeg', bytes: jpgBytes, width: 300, height: 300 } }, template, COPY_DE, false, CV_FONT_FILES)
    expect((await PDFDocument.load(pngPdf, { updateMetadata: false })).getPageCount()).toBe(1)
    expect((await PDFDocument.load(jpgPdf, { updateMetadata: false })).getPageCount()).toBe(1)
  })
})

async function extractPdfText(bytes: Uint8Array): Promise<string> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = getDocument({ data: bytes.slice(), isEvalSupported: false })
  const document = await task.promise
  const parts: string[] = []
  try {
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber)
      try {
        const content = await page.getTextContent()
        parts.push(content.items.flatMap((item) => 'str' in item ? [item.str] : []).join(' '))
      } finally {
        page.cleanup()
      }
    }
  } finally {
    await document.destroy()
  }
  return parts.join('\n')
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}
