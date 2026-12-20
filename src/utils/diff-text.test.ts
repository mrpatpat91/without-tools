import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  detectDiffFileKind,
  extractDiffText,
  isLikelyBinaryText,
  pdfTextItemsToString,
  validateDocxArchive,
} from './diff-text'

beforeAll(() => vi.stubGlobal('Worker', FakeParserWorker))
afterAll(() => vi.unstubAllGlobals())

describe('diff text file safeguards', () => {
  it('detects the supported text, DOCX and PDF formats', () => {
    expect(detectDiffFileKind({ name: 'notiz.txt', type: '' })).toBe('text')
    expect(detectDiffFileKind({ name: 'brief.bin', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })).toBe('docx')
    expect(detectDiffFileKind({ name: 'scan.pdf', type: '' })).toBe('pdf')
    expect(detectDiffFileKind({ name: 'bild.jpg', type: 'image/jpeg' })).toBeNull()
  })

  it('rejects binary content presented as text', async () => {
    expect(isLikelyBinaryText(Uint8Array.from([0x41, 0, 0x42]))).toBe(true)
    const file = new File([Uint8Array.from([0x41, 0, 0x42])], 'fake.txt', { type: 'text/plain' })
    await expect(extractDiffText(file)).rejects.toMatchObject({ code: 'binary-text' })
  })

  it('accepts and decodes UTF-16 text instead of treating its NUL bytes as binary', async () => {
    const text = 'Grüße\r\naus Köln'
    const littleEndian = encodeUtf16(text, 'le', true)
    const bigEndian = encodeUtf16(text, 'be', true)
    const withoutBom = encodeUtf16(text, 'le', false)

    expect(isLikelyBinaryText(littleEndian)).toBe(false)
    expect(isLikelyBinaryText(bigEndian)).toBe(false)
    expect(isLikelyBinaryText(withoutBom)).toBe(false)
    await expect(extractDiffText(new File([littleEndian], 'le.txt', { type: 'text/plain' }))).resolves.toMatchObject({ text })
    await expect(extractDiffText(new File([bigEndian], 'be.txt', { type: 'text/plain' }))).resolves.toMatchObject({ text })
    await expect(extractDiffText(new File([withoutBom], 'no-bom.txt', { type: 'text/plain' }))).resolves.toMatchObject({ text })
  })

  it('extracts text beyond the former file and character product limits', async () => {
    const text = 'a'.repeat(4 * 1024 * 1024 + 1)
    const file = new File([text], 'large.txt', { type: 'text/plain' })
    await expect(extractDiffText(file)).resolves.toMatchObject({ kind: 'text', text })
  })

  it('honours an explicit cancellation without imposing a runtime limit', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(extractDiffText(new File(['text'], 'file.txt'), controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('joins PDF text items while ignoring non-text marked-content items', () => {
    expect(pdfTextItemsToString([
      { str: 'Erste', hasEOL: false },
      { type: 'beginMarkedContent' },
      { str: 'Zeile', hasEOL: true },
      { str: 'Zweite' },
    ])).toBe('Erste Zeile\nZweite')
  })

  it('uses PDF glyph positions to avoid whitespace diffs caused by split text runs', () => {
    const splitRuns = pdfTextItemsToString([
      { str: 'Daten', width: 25, height: 10, transform: [10, 0, 0, 10, 0, 100] },
      { str: 'bank', width: 20, height: 10, transform: [10, 0, 0, 10, 25.1, 100] },
      { str: 'ist', width: 12, height: 10, transform: [10, 0, 0, 10, 50, 100] },
      { str: 'lokal', width: 22, height: 10, transform: [10, 0, 0, 10, 0, 84] },
    ])
    const wholeRuns = pdfTextItemsToString([
      { str: 'Datenbank\u00a0\u00a0ist', width: 57, height: 10, transform: [10, 0, 0, 10, 0, 100], hasEOL: true },
      { str: 'lokal', width: 22, height: 10, transform: [10, 0, 0, 10, 0, 84] },
    ])

    expect(splitRuns).toBe('Datenbank ist\nlokal')
    expect(splitRuns).toBe(wholeRuns)
  })

  it('checks PDF magic before loading the PDF parser', async () => {
    const file = new File(['not a PDF'], 'fake.pdf', { type: 'application/pdf' })
    await expect(extractDiffText(file)).rejects.toMatchObject({ code: 'invalid-file' })
  })

  it('rejects DOCX archives with unsafe expanded sizes, ratios or entry counts', () => {
    expect(() => validateDocxArchive(makeStoredZip([
      { name: '[Content_Types].xml', compressed: 10, uncompressed: 10 },
      { name: 'word/document.xml', compressed: 10, uncompressed: 20 },
    ]))).not.toThrow()

    expect(() => validateDocxArchive(makeStoredZip([
      { name: '[Content_Types].xml', compressed: 1, uncompressed: 1 },
      { name: 'word/document.xml', compressed: 1, uncompressed: 70 * 1024 * 1024 },
    ]))).toThrowError(expect.objectContaining({ code: 'unsafe-archive' }))

    const manyEntries: ZipEntry[] = [
      { name: '[Content_Types].xml', compressed: 1, uncompressed: 1 },
      { name: 'word/document.xml', compressed: 1, uncompressed: 1 },
      ...Array.from({ length: 2_050 }, (_, index) => ({
        name: `custom/item-${index}.xml`,
        compressed: 0,
        uncompressed: 0,
      })),
    ]
    expect(() => validateDocxArchive(makeStoredZip(manyEntries))).toThrowError(expect.objectContaining({ code: 'unsafe-archive' }))
  })
})

interface ZipEntry {
  name: string
  compressed: number
  uncompressed: number
}

function makeStoredZip(entries: ZipEntry[]): Uint8Array {
  const encoder = new TextEncoder()
  const localChunks: Uint8Array[] = []
  const centralChunks: Uint8Array[] = []
  let localOffset = 0

  for (const entry of entries) {
    const name = encoder.encode(entry.name)
    const local = new Uint8Array(30 + name.length + entry.compressed)
    write32(local, 0, 0x04034b50)
    write16(local, 4, 20)
    write32(local, 18, entry.compressed)
    write32(local, 22, entry.uncompressed)
    write16(local, 26, name.length)
    local.set(name, 30)
    localChunks.push(local)

    const central = new Uint8Array(46 + name.length)
    write32(central, 0, 0x02014b50)
    write16(central, 4, 20)
    write16(central, 6, 20)
    write32(central, 20, entry.compressed)
    write32(central, 24, entry.uncompressed)
    write16(central, 28, name.length)
    write32(central, 42, localOffset)
    central.set(name, 46)
    centralChunks.push(central)
    localOffset += local.length
  }

  const centralSize = centralChunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const output = new Uint8Array(localOffset + centralSize + 22)
  let cursor = 0
  for (const chunk of localChunks) {
    output.set(chunk, cursor)
    cursor += chunk.length
  }
  for (const chunk of centralChunks) {
    output.set(chunk, cursor)
    cursor += chunk.length
  }
  write32(output, cursor, 0x06054b50)
  write16(output, cursor + 8, entries.length)
  write16(output, cursor + 10, entries.length)
  write32(output, cursor + 12, centralSize)
  write32(output, cursor + 16, localOffset)
  return output
}

function write16(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff
  bytes[offset + 1] = (value >>> 8) & 0xff
}

function write32(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff
  bytes[offset + 1] = (value >>> 8) & 0xff
  bytes[offset + 2] = (value >>> 16) & 0xff
  bytes[offset + 3] = (value >>> 24) & 0xff
}

function encodeUtf16(text: string, endian: 'le' | 'be', withBom: boolean): Uint8Array<ArrayBuffer> {
  const byteOffset = withBom ? 2 : 0
  const bytes = new Uint8Array(byteOffset + text.length * 2)
  if (withBom) {
    bytes[0] = endian === 'le' ? 0xff : 0xfe
    bytes[1] = endian === 'le' ? 0xfe : 0xff
  }
  const view = new DataView(bytes.buffer)
  for (let index = 0; index < text.length; index += 1) {
    view.setUint16(byteOffset + index * 2, text.charCodeAt(index), endian === 'le')
  }
  return bytes
}

class FakeParserWorker {
  private readonly listeners = new Map<string, Array<(event: MessageEvent) => void>>()

  addEventListener(type: string, listener: (event: MessageEvent) => void): void {
    const listeners = this.listeners.get(type) ?? []
    listeners.push(listener)
    this.listeners.set(type, listeners)
  }

  postMessage(request: { kind: string; bytes: ArrayBuffer }): void {
    queueMicrotask(() => {
      const bytes = new Uint8Array(request.bytes)
      let response: { ok: true; text: string } | { ok: false; code: string }
      if (request.kind !== 'text' || isLikelyBinaryText(bytes.subarray(0, 16_384))) {
        response = { ok: false, code: 'binary-text' }
      } else {
        const encoding = bytes[0] === 0xff && bytes[1] === 0xfe
          ? 'utf-16le'
          : bytes[0] === 0xfe && bytes[1] === 0xff
            ? 'utf-16be'
            : hasUtf16LeShape(bytes)
              ? 'utf-16le'
              : 'utf-8'
        response = { ok: true, text: new TextDecoder(encoding).decode(bytes) }
      }
      this.listeners.get('message')?.forEach((listener) => listener({ data: response } as MessageEvent))
    })
  }

  terminate(): void {}
}

function hasUtf16LeShape(bytes: Uint8Array): boolean {
  const pairs = Math.floor(bytes.length / 2)
  if (pairs < 2) return false
  let zeros = 0
  for (let index = 0; index < pairs; index += 1) if (bytes[index * 2 + 1] === 0) zeros += 1
  return zeros / pairs >= 0.6
}
