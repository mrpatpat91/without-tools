import { unzipSync } from 'fflate'

const MAX_EXTRACTED_XML_BYTES = 96 * 1024 * 1024
const TEXT_PART = /^word\/(?:document|footnotes|endnotes|comments|header\d+|footer\d+)\.xml$/u

export function extractDocxTextFromBytes(bytes: Uint8Array): string {
  let extracted: Record<string, Uint8Array>
  try {
    extracted = unzipSync(bytes, {
      filter: ({ name, originalSize }) => TEXT_PART.test(name) && originalSize <= MAX_EXTRACTED_XML_BYTES,
    })
  } catch {
    throw new Error('DOCX archive could not be decompressed.')
  }

  const names = Object.keys(extracted).filter((name) => TEXT_PART.test(name))
  if (!names.includes('word/document.xml')) throw new Error('DOCX document part is missing.')
  names.sort((left, right) => {
    if (left === 'word/document.xml') return -1
    if (right === 'word/document.xml') return 1
    return left.localeCompare(right, 'en')
  })

  let totalBytes = 0
  const parts: string[] = []
  for (const name of names) {
    const part = extracted[name]
    if (!part) continue
    totalBytes += part.byteLength
    if (totalBytes > MAX_EXTRACTED_XML_BYTES) throw new Error('DOCX text parts exceed the safe limit.')
    let xml: string
    try {
      xml = new TextDecoder('utf-8', { fatal: true }).decode(part)
    } catch {
      throw new Error('DOCX text part is not valid UTF-8.')
    }
    const text = wordprocessingXmlToText(xml)
    if (text) parts.push(text)
  }
  return parts.join('\n\n').trim()
}

export function wordprocessingXmlToText(xml: string): string {
  const structural = xml
    .replace(/<w:tab\b[^>]*\/?\s*>/giu, '\t')
    .replace(/<w:(?:br|cr)\b[^>]*\/?\s*>/giu, '\n')
    .replace(/<\/w:tc\s*>/giu, '\t')
    .replace(/<\/w:(?:p|tr)\s*>/giu, '\n')
    .replace(/<[^>]+>/gu, '')

  return decodeXmlEntities(structural)
    .replace(/\r\n?/gu, '\n')
    .replace(/[ \t]+\n/gu, '\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim()
}

function decodeXmlEntities(value: string): string {
  return value.replace(/&(?:#(\d+)|#x([\da-f]+)|amp|lt|gt|quot|apos);/giu, (entity, decimal: string | undefined, hex: string | undefined) => {
    if (decimal) return safeCodePoint(Number.parseInt(decimal, 10), entity)
    if (hex) return safeCodePoint(Number.parseInt(hex, 16), entity)
    switch (entity.toLowerCase()) {
      case '&amp;': return '&'
      case '&lt;': return '<'
      case '&gt;': return '>'
      case '&quot;': return '"'
      case '&apos;': return "'"
      default: return entity
    }
  })
}

function safeCodePoint(value: number, fallback: string): string {
  if (!Number.isSafeInteger(value) || value < 0 || value > 0x10ffff || value >= 0xd800 && value <= 0xdfff) return fallback
  return String.fromCodePoint(value)
}
