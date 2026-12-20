import { describe, expect, it } from 'vitest'
import { routesByLocale } from '../catalog'
import {
  detectExtensionOrMimeKind,
  detectMagicKind,
  dropKindLabel,
  inspectDroppedFiles,
  inspectPastedText,
  routeToolsForDrop,
  suggestToolsForDrop,
} from './drop-router'

describe('drop-router magic byte detection', () => {
  it('detects PDF, PNG, JPEG, WebP, GIF, BMP, HEIC, AVIF, MP4, M4A, ZIP/XLSX/DOCX, WAV, MP3, OGG, FLAC, WebM', () => {
    expect(detectMagicKind(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]))).toBe('pdf')
    expect(detectMagicKind(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image')
    expect(detectMagicKind(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image')
    expect(detectMagicKind(bytesFromAscii('RIFF1234WEBP'))).toBe('image')
    expect(detectMagicKind(bytesFromAscii('GIF89a'))).toBe('image')
    expect(detectMagicKind(bytesFromAscii('BM12'))).toBe('image')
    expect(detectMagicKind(bytesFromAscii('\x00\x00\x00\x18ftypheic'))).toBe('heic')
    expect(detectMagicKind(bytesFromAscii('\x00\x00\x00\x18ftypavif'))).toBe('image')
    expect(detectMagicKind(bytesFromAscii('\x00\x00\x00\x18ftypisom'))).toBe('video')
    expect(detectMagicKind(bytesFromAscii('\x00\x00\x00\x18ftypM4A '))).toBe('audio')
    expect(detectMagicKind(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), 'archive.zip')).toBe('zip')
    expect(detectMagicKind(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), 'sheet.xlsx')).toBe('xlsx')
    expect(detectMagicKind(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), 'letter.docx')).toBe('docx')
    expect(detectMagicKind(bytesFromAscii('RIFF1234WAVE'))).toBe('audio')
    expect(detectMagicKind(bytesFromAscii('ID3\x03\x00'))).toBe('audio')
    expect(detectMagicKind(bytesFromAscii('OggS'))).toBe('audio')
    expect(detectMagicKind(bytesFromAscii('OggS'), 'clip.ogv', 'video/ogg')).toBe('video')
    expect(detectMagicKind(bytesFromAscii('fLaC'))).toBe('audio')
    expect(detectMagicKind(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]), 'clip.webm', 'video/webm')).toBe('video')
    expect(detectMagicKind(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]), 'note.webm', 'audio/webm')).toBe('audio')
  })

  it('falls back to extension and MIME type cleanly', () => {
    expect(detectExtensionOrMimeKind('data.csv', '')).toBe('csv')
    expect(detectExtensionOrMimeKind('report.PDF', '')).toBe('pdf')
    expect(detectExtensionOrMimeKind('photo.HEIC', '')).toBe('heic')
    expect(detectExtensionOrMimeKind('unknown.bin', 'audio/mpeg')).toBe('audio')
    expect(detectExtensionOrMimeKind('unknown.bin', 'application/json')).toBe('json')
    expect(detectExtensionOrMimeKind('README.md', '')).toBe('markdown')
    expect(detectExtensionOrMimeKind('notes.txt', '')).toBe('text')
    expect(detectExtensionOrMimeKind('mystery.xyz', '')).toBe('unknown')
  })
})

describe('drop-router inspection & tool suggestions', () => {
  it('inspects a single PDF using magic bytes even with an opaque filename', async () => {
    const file = new File([bytesFromAscii('%PDF-1.7\n')], 'document.bin', { type: 'application/octet-stream' })
    const inspection = await inspectDroppedFiles([file])
    expect(inspection.kind).toBe('pdf')
    expect(inspection.mixed).toBe(false)
    const suggestions = suggestToolsForDrop(inspection, routesByLocale.en, 'en')
    expect(suggestions.length).toBeGreaterThanOrEqual(4)
    expect(suggestions.length).toBeLessThanOrEqual(6)
    expect(suggestions.map((s) => s.route.id)).toEqual(expect.arrayContaining(['redact', 'pdfcompress', 'sign', 'ocr']))
  })

  it('prioritizes merge and compare when multiple PDFs are dropped', async () => {
    const f1 = new File([bytesFromAscii('%PDF-1.7\n')], 'a.pdf', { type: 'application/pdf' })
    const f2 = new File([bytesFromAscii('%PDF-1.7\n')], 'b.pdf', { type: 'application/pdf' })
    const inspection = await inspectDroppedFiles([f1, f2])
    const suggestions = suggestToolsForDrop(inspection, routesByLocale.de, 'de')
    expect(suggestions[0]?.route.id).toBe('merge')
    expect(suggestions[1]?.route.id).toBe('pdfcompare')
  })

  it('prioritizes convert for HEIC photos and img2pdf for multiple images', async () => {
    const heic = new File([bytesFromAscii('\x00\x00\x00\x18ftypheic')], 'IMG_001.heic')
    const heicSuggestions = suggestToolsForDrop(await inspectDroppedFiles([heic]), routesByLocale.en, 'en')
    expect(heicSuggestions[0]?.route.id).toBe('convert')

    const jpg1 = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], '1.jpg', { type: 'image/jpeg' })
    const jpg2 = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], '2.jpg', { type: 'image/jpeg' })
    const multiSuggestions = suggestToolsForDrop(await inspectDroppedFiles([jpg1, jpg2]), routesByLocale.en, 'en')
    expect(multiSuggestions[0]?.route.id).toBe('img2pdf')
  })

  it('routes audio to voice transcription and CSV to local SQL/CSV analysis', async () => {
    const audio = new File([bytesFromAscii('ID3\x03\x00')], 'memo.mp3', { type: 'audio/mpeg' })
    const audioSuggestions = suggestToolsForDrop(await inspectDroppedFiles([audio]), routesByLocale.en, 'en')
    expect(audioSuggestions[0]?.route.id).toBe('voice')
    expect(audioSuggestions[1]?.route.id).toBe('audioprocess')

    const csv = new File(['name,value\na,1\n'], 'sales.csv', { type: 'text/csv' })
    const csvSuggestions = suggestToolsForDrop(await inspectDroppedFiles([csv]), routesByLocale.en, 'en')
    expect(csvSuggestions[0]?.route.id).toBe('csv')
    expect(csvSuggestions[1]?.route.id).toBe('tableconvert')
  })

  it('routes JSON, Markdown, JWT, URLs and plain text to the new dev & text tools', async () => {
    const urlInspection = inspectPastedText('https://without.tools')
    expect(urlInspection.kind).toBe('url')
    expect(suggestToolsForDrop(urlInspection, routesByLocale.en, 'en')[0]?.route.id).toBe('qr')

    const jsonInspection = inspectPastedText('[{"a":1}]')
    expect(jsonInspection.kind).toBe('json')
    expect(suggestToolsForDrop(jsonInspection, routesByLocale.en, 'en')[0]?.route.id).toBe('jsonformat')
    expect(dropKindLabel('json', 'de')).toBe('JSON-Daten')

    const jwtInspection = inspectPastedText('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.signature123')
    expect(jwtInspection.kind).toBe('jwt')
    expect(suggestToolsForDrop(jwtInspection, routesByLocale.en, 'en')[0]?.route.id).toBe('jwtbase64')

    const mdFile = new File(['# Hello World\n\nBody text'], 'notes.md', { type: 'text/markdown' })
    const mdInspection = await inspectDroppedFiles([mdFile])
    expect(mdInspection.kind).toBe('markdown')
    expect(suggestToolsForDrop(mdInspection, routesByLocale.en, 'en')[0]?.route.id).toBe('mdpdf')

    const textInspection = inspectPastedText('A short paragraph for counting words and testing patterns.')
    expect(textInspection.kind).toBe('text')
    expect(suggestToolsForDrop(textInspection, routesByLocale.en, 'en').map((s) => s.route.id)).toEqual(
      expect.arrayContaining(['wordcount', 'mdpdf', 'regextester', 'diff']),
    )
  })

  it('routes SQL, YAML/TOML, cron, UUID, and HEX colors to the 5 new dev tools', async () => {
    const sqlFile = new File(['SELECT * FROM users WHERE active = 1;'], 'query.sql', { type: 'application/sql' })
    expect((await inspectDroppedFiles([sqlFile])).kind).toBe('sql')
    expect(suggestToolsForDrop(inspectPastedText('SELECT id, name FROM orders WHERE total > 100'), routesByLocale.en, 'en')[0]?.route.id).toBe('sqlformat')

    const yamlFile = new File(['name: app\nport: 8080\n'], 'config.yaml', { type: 'text/yaml' })
    expect((await inspectDroppedFiles([yamlFile])).kind).toBe('yaml')
    expect(detectExtensionOrMimeKind('Cargo.toml', '')).toBe('yaml')
    expect(suggestToolsForDrop(inspectPastedText('service: api\nreplicas: 3'), routesByLocale.en, 'en')[0]?.route.id).toBe('yamljson')

    const cronInspection = inspectPastedText('*/15 9-17 * * 1-5')
    expect(cronInspection.kind).toBe('cron')
    expect(suggestToolsForDrop(cronInspection, routesByLocale.en, 'en')[0]?.route.id).toBe('cronparse')

    const uuidInspection = inspectPastedText('550e8400-e29b-41d4-a716-446655440000')
    expect(uuidInspection.kind).toBe('uuid')
    expect(suggestToolsForDrop(uuidInspection, routesByLocale.en, 'en')[0]?.route.id).toBe('uuidgen')

    const colorInspection = inspectPastedText('#0f766e')
    expect(colorInspection.kind).toBe('color')
    expect(suggestToolsForDrop(colorInspection, routesByLocale.en, 'en')[0]?.route.id).toBe('colorconvert')

    const xmlFile = new File(['<?xml version="1.0"?><Invoice/>'], 'xrechnung.xml', { type: 'application/xml' })
    expect((await inspectDroppedFiles([xmlFile])).kind).toBe('xml')
    expect(suggestToolsForDrop(await inspectDroppedFiles([xmlFile]), routesByLocale.de, 'de')[0]?.route.id).toBe('erechnung')

    const plainTextSuggestions = suggestToolsForDrop(inspectPastedText('Contact alice@example.com with IBAN DE89370400440532013000'), routesByLocale.en, 'en')
    expect(plainTextSuggestions.map((s) => s.route.id)).toContain('promptmask')
    expect(plainTextSuggestions.map((s) => s.route.id)).toContain('unicodestrip')
  })

  it('returns 6 top suggestions and >=10 additional compatible photo tools with zero duplicates for HEIC and JPG', async () => {
    const heic = new File([bytesFromAscii('\x00\x00\x00\x18ftypheic')], 'IMG_1234.heic')
    const heicRouted = routeToolsForDrop(await inspectDroppedFiles([heic]), routesByLocale.en, 'en')
    expect(heicRouted.suggestions.map((s) => s.route.id)).toEqual([
      'convert',
      'shrink',
      'exif',
      'imageresize',
      'imageedit',
      'background',
    ])
    expect(heicRouted.moreSuggestions.length).toBeGreaterThanOrEqual(10)
    const heicAllIds = [...heicRouted.suggestions, ...heicRouted.moreSuggestions].map((s) => s.route.id)
    expect(new Set(heicAllIds).size).toBe(heicAllIds.length)

    const jpg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'photo.jpg', { type: 'image/jpeg' })
    const jpgRouted = routeToolsForDrop(await inspectDroppedFiles([jpg]), routesByLocale.de, 'de')
    expect(jpgRouted.suggestions).toHaveLength(6)
    expect(jpgRouted.moreSuggestions.length).toBeGreaterThanOrEqual(10)
    const jpgAllIds = [...jpgRouted.suggestions, ...jpgRouted.moreSuggestions].map((s) => s.route.id)
    expect(new Set(jpgAllIds).size).toBe(jpgAllIds.length)
  })
})

function bytesFromAscii(value: string): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array(new ArrayBuffer(value.length))
  for (let i = 0; i < value.length; i += 1) {
    result[i] = value.charCodeAt(i) & 0xff
  }
  return result
}
