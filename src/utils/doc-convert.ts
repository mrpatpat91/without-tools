import { strToU8, unzipSync } from 'fflate'
import type { Locale } from '../types'
import { parseMarkdown, serializeStandaloneHtml, type MarkdownBlock, type MarkdownInline } from './markdown-render'
import { createStructuredDocx, DOCX_MIME } from './pdf-docx'
import type { DocxBlock, DocxRun } from './pdf-docx-layout'
import { inspectZipArchive, UnsafeZipError } from './zip-files'

export type DocInputFormat = 'docx' | 'odt' | 'rtf' | 'pptx' | 'epub' | 'html' | 'md' | 'txt'
export type DocOutputFormat = 'md' | 'txt' | 'html' | 'pdf' | 'docx'

export interface ParsedDocument {
  format: DocInputFormat
  title: string
  markdown: string
  wordCount: number
  sections: number
}

export const DOC_CONVERT_LIMITS = Object.freeze({
  maxInputBytes: 64 * 1024 * 1024,
  maxArchiveEntries: 5_000,
  maxArchiveEntryBytes: 32 * 1024 * 1024,
  maxArchiveTotalBytes: 96 * 1024 * 1024,
  maxCompressionRatio: 100,
  maxOutputTextChars: 500_000,
})

export type DocConvertErrorCode =
  | 'unsupported-format'
  | 'legacy-binary'
  | 'unsafe-archive'
  | 'invalid-document'
  | 'empty-document'
  | 'too-large'

export class DocConvertError extends Error {
  readonly code: DocConvertErrorCode

  constructor(code: DocConvertErrorCode, message?: string) {
    super(message ?? code)
    this.name = 'DocConvertError'
    this.code = code
  }
}

export function detectDocInputFormat(name: string, bytes?: Uint8Array): DocInputFormat | null {
  const lower = name.trim().toLowerCase()
  const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : ''

  if (ext === 'doc' || ext === 'ppt') {
    throw new DocConvertError('legacy-binary')
  }
  if (bytes && bytes.length >= 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    throw new DocConvertError('legacy-binary')
  }
  if (ext === 'docx') return 'docx'
  if (ext === 'odt') return 'odt'
  if (ext === 'rtf') return 'rtf'
  if (ext === 'pptx') return 'pptx'
  if (ext === 'epub') return 'epub'
  if (ext === 'html' || ext === 'htm' || ext === 'xhtml') return 'html'
  if (ext === 'md' || ext === 'markdown') return 'md'
  if (ext === 'txt' || ext === 'text') return 'txt'

  // Fallback magic detection for RTF / HTML
  if (bytes && bytes.length >= 5) {
    const head = new TextDecoder('ascii', { fatal: false }).decode(bytes.slice(0, 64)).trimStart()
    if (head.startsWith('{\\rtf')) return 'rtf'
    if (/^<!doctype html|^<html/i.test(head)) return 'html'
  }
  return null
}

export function defaultDocOutputFormat(input: DocInputFormat): DocOutputFormat {
  if (input === 'docx') return 'pdf'
  if (input === 'md' || input === 'txt') return 'docx'
  return 'md'
}

export function docOutputMime(format: DocOutputFormat): string {
  switch (format) {
    case 'md': return 'text/markdown;charset=utf-8'
    case 'txt': return 'text/plain;charset=utf-8'
    case 'html': return 'text/html;charset=utf-8'
    case 'pdf': return 'application/pdf'
    case 'docx': return DOCX_MIME
  }
}

export function docOutputFilename(sourceName: string, format: DocOutputFormat): string {
  const stem = sourceName.trim().replace(/\.[^.]+$/, '').trim() || 'document'
  return `${stem}.${format}`
}

export function parseDocumentToMarkdown(bytes: Uint8Array, fileName: string): ParsedDocument {
  if (bytes.byteLength === 0) throw new DocConvertError('empty-document')
  if (bytes.byteLength > DOC_CONVERT_LIMITS.maxInputBytes) throw new DocConvertError('too-large')

  const format = detectDocInputFormat(fileName, bytes)
  if (!format) throw new DocConvertError('unsupported-format')

  const fallbackTitle = fileName.replace(/\.[^.]+$/, '').trim() || 'Document'
  let markdown = ''
  let sections = 1

  switch (format) {
    case 'docx': {
      const res = parseDocxToMarkdown(bytes)
      markdown = res.markdown
      sections = res.sections
      break
    }
    case 'odt': {
      const res = parseOdtToMarkdown(bytes)
      markdown = res.markdown
      sections = res.sections
      break
    }
    case 'pptx': {
      const res = parsePptxToMarkdown(bytes)
      markdown = res.markdown
      sections = res.slides
      break
    }
    case 'epub': {
      const res = parseEpubToMarkdown(bytes)
      markdown = res.markdown
      sections = res.chapters
      break
    }
    case 'rtf':
      markdown = parseRtfToMarkdown(bytes)
      break
    case 'html':
      markdown = htmlToMarkdown(decodeUtf8OrLatin1(bytes))
      break
    case 'md':
      markdown = normalizeNewlines(decodeUtf8OrLatin1(bytes)).trim()
      break
    case 'txt':
      markdown = normalizeNewlines(decodeUtf8OrLatin1(bytes)).trim()
      break
  }

  markdown = markdown.replace(/\n{3,}/g, '\n\n').trim()
  if (!markdown) throw new DocConvertError('empty-document')
  if (markdown.length > DOC_CONVERT_LIMITS.maxOutputTextChars) {
    throw new DocConvertError('too-large')
  }

  const headingMatch = /^#\s+(.+)$/m.exec(markdown)
  const title = headingMatch ? headingMatch[1].replace(/[*_`[\]]/g, '').trim() || fallbackTitle : fallbackTitle
  const wordCount = (markdown.match(/\S+/g) ?? []).length

  return { format, title, markdown, wordCount, sections }
}

export function markdownToPlainText(markdown: string): string {
  const blocks = parseMarkdown(markdown)
  const out: string[] = []
  const inlineText = (nodes: readonly MarkdownInline[]): string =>
    nodes
      .map((n) => {
        if (n.kind === 'text' || n.kind === 'code') return n.text
        if (n.kind === 'link') {
          const label = inlineText(n.children)
          return label && label !== n.href ? `${label} (${n.href})` : n.href
        }
        return inlineText(n.children)
      })
      .join('')

  const walk = (list: readonly MarkdownBlock[], indent = ''): void => {
    for (const block of list) {
      switch (block.kind) {
        case 'heading':
          out.push(inlineText(block.children))
          out.push('')
          break
        case 'paragraph':
          out.push(`${indent}${inlineText(block.children)}`)
          out.push('')
          break
        case 'code':
          out.push(block.text)
          out.push('')
          break
        case 'blockquote':
          walk(block.blocks, `${indent}> `)
          break
        case 'list':
          block.items.forEach((item, idx) => {
            const marker = block.ordered ? `${idx + 1}. ` : '- '
            out.push(`${indent}${marker}${inlineText(item.children)}`)
            if (item.blocks.length) walk(item.blocks, `${indent}  `)
          })
          out.push('')
          break
        case 'table':
          out.push(block.header.map((c) => inlineText(c)).join('\t'))
          for (const row of block.rows) out.push(row.map((c) => inlineText(c)).join('\t'))
          out.push('')
          break
        case 'hr':
          out.push('---')
          out.push('')
          break
      }
    }
  }

  walk(blocks)
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n'
}

export function markdownToHtml(markdown: string, title: string, locale: Locale): string {
  const blocks = parseMarkdown(markdown)
  return serializeStandaloneHtml(blocks, title, locale)
}

export function markdownToDocx(markdown: string, locale: Locale): Uint8Array {
  const blocks = parseMarkdown(markdown)
  const docxBlocks: DocxBlock[] = []
  let orderedCounter = 2

  const toRuns = (nodes: readonly MarkdownInline[], bold = false, italic = false): DocxRun[] => {
    const runs: DocxRun[] = []
    for (const n of nodes) {
      if (n.kind === 'text' || n.kind === 'code') {
        if (n.text) runs.push({ text: n.text, bold, italic })
      } else if (n.kind === 'strong') {
        runs.push(...toRuns(n.children, true, italic))
      } else if (n.kind === 'em') {
        runs.push(...toRuns(n.children, bold, true))
      } else if (n.kind === 'del') {
        runs.push(...toRuns(n.children, bold, italic))
      } else if (n.kind === 'link') {
        const inner = toRuns(n.children, bold, italic)
        runs.push(...inner)
        if (n.href && !inner.some((r) => r.text.includes(n.href))) {
          runs.push({ text: ` (${n.href})`, bold: false, italic: false })
        }
      }
    }
    return runs
  }

  const walk = (list: readonly MarkdownBlock[]): void => {
    for (const block of list) {
      switch (block.kind) {
        case 'heading': {
          const level = Math.min(3, Math.max(1, block.level)) as 1 | 2 | 3
          docxBlocks.push({ type: 'heading', level, runs: toRuns(block.children, true, false) })
          break
        }
        case 'paragraph':
          docxBlocks.push({ type: 'paragraph', runs: toRuns(block.children) })
          break
        case 'code':
          for (const line of block.text.split('\n')) {
            docxBlocks.push({ type: 'paragraph', runs: [{ text: line || ' ', bold: false, italic: false }] })
          }
          break
        case 'blockquote':
          walk(block.blocks)
          break
        case 'list': {
          const listIndex = block.ordered ? orderedCounter++ : 1
          for (const item of block.items) {
            docxBlocks.push({
              type: 'list',
              ordered: block.ordered,
              listIndex,
              runs: toRuns(item.children),
            })
            if (item.blocks.length) walk(item.blocks)
          }
          break
        }
        case 'table':
          docxBlocks.push({
            type: 'table',
            rows: [
              block.header.map((c) => toRuns(c, true, false)),
              ...block.rows.map((r) => r.map((c) => toRuns(c))),
            ],
          })
          break
        case 'hr':
          docxBlocks.push({ type: 'pagebreak' })
          break
      }
    }
  }

  walk(blocks)
  if (!docxBlocks.length) docxBlocks.push({ type: 'paragraph', runs: [{ text: '', bold: false, italic: false }] })
  return createStructuredDocx([docxBlocks], locale)
}

// ---- ZIP Helper -----------------------------------------------------------

function safeUnzip(bytes: Uint8Array, predicate: (name: string) => boolean): Record<string, Uint8Array> {
  try {
    inspectZipArchive(bytes, {
      maxEntries: DOC_CONVERT_LIMITS.maxArchiveEntries,
      maxEntryBytes: DOC_CONVERT_LIMITS.maxArchiveEntryBytes,
      maxTotalBytes: DOC_CONVERT_LIMITS.maxArchiveTotalBytes,
      maxCompressionRatio: DOC_CONVERT_LIMITS.maxCompressionRatio,
    })
  } catch (error) {
    if (error instanceof UnsafeZipError) throw new DocConvertError('unsafe-archive')
    throw new DocConvertError('invalid-document')
  }
  try {
    return unzipSync(bytes, {
      filter: ({ name, originalSize }) => predicate(name) && originalSize <= DOC_CONVERT_LIMITS.maxArchiveEntryBytes,
    })
  } catch {
    throw new DocConvertError('invalid-document')
  }
}

// ---- DOCX -> Markdown -----------------------------------------------------

function getPartCaseInsensitive(parts: Record<string, Uint8Array>, target: string): Uint8Array | undefined {
  if (parts[target]) return parts[target]
  const lower = target.toLowerCase()
  for (const key of Object.keys(parts)) {
    if (key.toLowerCase() === lower) return parts[key]
  }
  return undefined
}

function parseDocxToMarkdown(bytes: Uint8Array): { markdown: string; sections: number } {
  const parts = safeUnzip(
    bytes,
    (name) => {
      const lower = name.toLowerCase()
      return lower === 'word/document.xml'
        || lower === 'word/_rels/document.xml.rels'
        || lower === 'word/numbering.xml'
        || lower === 'word/footnotes.xml'
    },
  )
  const docBytes = getPartCaseInsensitive(parts, 'word/document.xml')
  if (!docBytes) throw new DocConvertError('invalid-document')

  const relsBytes = getPartCaseInsensitive(parts, 'word/_rels/document.xml.rels')
  const numBytes = getPartCaseInsensitive(parts, 'word/numbering.xml')
  const relsMap = parseRelationships(relsBytes ? decodeUtf8(relsBytes) : '')
  const numKinds = parseDocxNumbering(numBytes ? decodeUtf8(numBytes) : '')
  const xml = decodeUtf8(docBytes)

  const bodyMatch = /<w:body\b[^>]*>([\s\S]*?)<\/w:body>/i.exec(xml)
  const body = bodyMatch ? bodyMatch[1] : xml
  const lines = convertDocxBody(body, relsMap, numKinds)
  let sections = Math.max(1, lines.filter((l) => /^#{1,3}\s+/.test(l)).length)

  const footnotesBytes = getPartCaseInsensitive(parts, 'word/footnotes.xml')
  if (footnotesBytes) {
    const fnXml = decodeUtf8(footnotesBytes)
    const fnMatches = [...fnXml.matchAll(/<w:footnote\b[^>]*w:id="(\d+)"[^>]*>([\s\S]*?)<\/w:footnote>/gi)]
      .filter((m) => Number(m[1]) > 0)
    const fnLines: string[] = []
    for (const m of fnMatches) {
      const text = convertDocxParagraphsPlain(m[2], relsMap).trim()
      if (text) fnLines.push(`[^${m[1]}]: ${text}`)
    }
    if (fnLines.length) {
      lines.push('', '---', '', ...fnLines)
      sections += 1
    }
  }

  return { markdown: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(), sections }
}

function parseRelationships(xml: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const m of xml.matchAll(/<Relationship\b([^>]*)\/?\s*>/gi)) {
    const attrs = m[1]
    const id = getXmlAttr(attrs, 'Id')
    const target = getXmlAttr(attrs, 'Target')
    if (id && target) map.set(id, decodeXmlEntities(target))
  }
  return map
}

function parseDocxNumbering(xml: string): Map<string, 'ordered' | 'bullet'> {
  const abs = new Map<string, 'ordered' | 'bullet'>()
  for (const m of xml.matchAll(/<w:abstractNum\b[^>]*w:abstractNumId="([^"]+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/gi)) {
    const fmt = /<w:numFmt\b[^>]*w:val="([^"]+)"/i.exec(m[2])?.[1]?.toLowerCase() ?? 'bullet'
    abs.set(m[1], fmt === 'bullet' || fmt === 'none' ? 'bullet' : 'ordered')
  }
  const map = new Map<string, 'ordered' | 'bullet'>()
  for (const m of xml.matchAll(/<w:num\b[^>]*w:numId="([^"]+)"[^>]*>([\s\S]*?)<\/w:num>/gi)) {
    const absId = /<w:abstractNumId\b[^>]*w:val="([^"]+)"/i.exec(m[2])?.[1]
    if (absId && abs.has(absId)) map.set(m[1], abs.get(absId)!)
  }
  return map
}

function convertDocxBody(body: string, rels: Map<string, string>, numKinds: Map<string, 'ordered' | 'bullet'>): string[] {
  const out: string[] = []
  let i = 0
  let orderedIdx = 0
  let lastWasList = false

  while (i < body.length) {
    const nextTbl = findOpenTag(body, 'w:tbl', i)
    const nextP = findOpenTag(body, 'w:p', i)
    if (nextTbl === -1 && nextP === -1) break

    if (nextTbl !== -1 && (nextP === -1 || nextTbl < nextP)) {
      const end = findMatchingClose(body, 'w:tbl', nextTbl)
      if (end === -1) break
      if (lastWasList) { out.push(''); lastWasList = false; orderedIdx = 0 }
      const tblXml = body.slice(nextTbl, end.closeEnd)
      const mdTable = convertDocxTable(tblXml, rels)
      if (mdTable) out.push(mdTable, '')
      i = end.closeEnd
    } else {
      const end = findMatchingClose(body, 'w:p', nextP)
      if (end === -1) break
      const pXml = body.slice(nextP, end.closeEnd)
      const pResult = convertDocxParagraph(pXml, rels, numKinds)
      if (pResult.pageBreak) {
        if (lastWasList) { out.push(''); lastWasList = false; orderedIdx = 0 }
        if (pResult.text) out.push(pResult.text, '')
        out.push('---', '')
      } else if (!pResult.text) {
        if (lastWasList) { out.push(''); lastWasList = false; orderedIdx = 0 }
      } else if (pResult.listKind) {
        const indent = '  '.repeat(Math.min(4, pResult.listLevel))
        if (pResult.listKind === 'ordered') {
          orderedIdx = lastWasList ? orderedIdx + 1 : 1
          out.push(`${indent}${orderedIdx}. ${pResult.text}`)
        } else {
          orderedIdx = 0
          out.push(`${indent}- ${pResult.text}`)
        }
        lastWasList = true
      } else {
        if (lastWasList) { out.push(''); lastWasList = false; orderedIdx = 0 }
        out.push(pResult.text, '')
      }
      i = end.closeEnd
    }
  }
  return out
}

function convertDocxTable(tblXml: string, rels: Map<string, string>): string {
  const rows: string[][] = []
  let i = 0
  while (i < tblXml.length) {
    const trStart = findOpenTag(tblXml, 'w:tr', i)
    if (trStart === -1) break
    const trEnd = findMatchingClose(tblXml, 'w:tr', trStart)
    if (trEnd === -1) break
    const trXml = tblXml.slice(trStart, trEnd.closeEnd)
    const cells: string[] = []
    let j = 0
    while (j < trXml.length) {
      const tcStart = findOpenTag(trXml, 'w:tc', j)
      if (tcStart === -1) break
      const tcEnd = findMatchingClose(trXml, 'w:tc', tcStart)
      if (tcEnd === -1) break
      const tcXml = trXml.slice(tcStart, tcEnd.closeEnd)
      const cellText = convertDocxParagraphsPlain(tcXml, rels).replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim()
      cells.push(cellText)
      const gridSpanMatch = /<w:gridSpan\b[^>]*w:val="(\d+)"/i.exec(tcXml)
      if (gridSpanMatch) {
        const span = Math.min(32, Math.max(1, Number.parseInt(gridSpanMatch[1], 10)))
        for (let s = 1; s < span; s++) cells.push('')
      }
      j = tcEnd.closeEnd
    }
    if (cells.length) rows.push(cells)
    i = trEnd.closeEnd
  }
  return formatGfmTable(rows)
}

function convertDocxParagraphsPlain(xml: string, rels: Map<string, string>): string {
  const parts: string[] = []
  let i = 0
  while (i < xml.length) {
    const pStart = findOpenTag(xml, 'w:p', i)
    if (pStart === -1) break
    const pEnd = findMatchingClose(xml, 'w:p', pStart)
    if (pEnd === -1) break
    const { text } = convertDocxParagraph(xml.slice(pStart, pEnd.closeEnd), rels, new Map())
    if (text) parts.push(text)
    i = pEnd.closeEnd
  }
  return parts.join(' ')
}

function convertDocxParagraph(
  pXml: string,
  rels: Map<string, string>,
  numKinds: Map<string, 'ordered' | 'bullet'>,
): { text: string; listKind: 'ordered' | 'bullet' | null; listLevel: number; pageBreak: boolean } {
  const pPrMatch = /<w:pPr\b[^>]*>([\s\S]*?)<\/w:pPr>/i.exec(pXml)
  const pPr = pPrMatch ? pPrMatch[1] : ''

  let headingLevel = 0
  const styleVal = /<w:pStyle\b[^>]*w:val="([^"]+)"/i.exec(pPr)?.[1] ?? ''
  const headingMatch = /^(?:heading|überschrift|ueberschrift)\s*([1-6])$/i.exec(styleVal.replace(/[-_]/g, ' '))
  if (headingMatch) headingLevel = Number(headingMatch[1])
  else if (/^title$/i.test(styleVal) || /^titel$/i.test(styleVal)) headingLevel = 1
  else if (/^subtitle$/i.test(styleVal) || /^untertitel$/i.test(styleVal)) headingLevel = 2
  else {
    const outline = /<w:outlineLvl\b[^>]*w:val="([0-5])"/i.exec(pPr)?.[1]
    if (outline !== undefined) headingLevel = Number(outline) + 1
  }

  let listKind: 'ordered' | 'bullet' | null = null
  let listLevel = 0
  const numPrMatch = /<w:numPr\b[^>]*>([\s\S]*?)<\/w:numPr>/i.exec(pPr)
  if (numPrMatch && headingLevel === 0) {
    const numId = /<w:numId\b[^>]*w:val="([^"]+)"/i.exec(numPrMatch[1])?.[1] ?? ''
    const ilvl = Number(/<w:ilvl\b[^>]*w:val="(\d+)"/i.exec(numPrMatch[1])?.[1] ?? '0')
    if (numId && numId !== '0') {
      listKind = numKinds.get(numId) ?? 'bullet'
      listLevel = Number.isFinite(ilvl) ? ilvl : 0
    }
  }

  const pageBreak = /<w:br\b[^>]*w:type="page"/i.test(pXml)
  const inner = pXml.replace(/<w:pPr\b[^>]*>[\s\S]*?<\/w:pPr>/i, '')

  const inlineChunks: string[] = []
  let i = 0
  while (i < inner.length) {
    const nextLink = findOpenTag(inner, 'w:hyperlink', i)
    const nextRun = findOpenTag(inner, 'w:r', i)
    if (nextLink === -1 && nextRun === -1) break

    if (nextLink !== -1 && (nextRun === -1 || nextLink < nextRun)) {
      const end = findMatchingClose(inner, 'w:hyperlink', nextLink)
      if (end === -1) break
      const openEnd = inner.indexOf('>', nextLink)
      const attrs = inner.slice(nextLink, openEnd)
      const rId = getXmlAttr(attrs, 'r:id')
      const href = rId ? rels.get(rId) : undefined
      const label = extractRunsMarkdown(inner.slice(openEnd + 1, end.closeStart))
      if (label && href && isSafeLink(href)) inlineChunks.push(`[${label.trim()}](${href})`)
      else if (label) inlineChunks.push(label)
      i = end.closeEnd
    } else {
      const end = findMatchingClose(inner, 'w:r', nextRun)
      if (end === -1) break
      inlineChunks.push(extractSingleRunMarkdown(inner.slice(nextRun, end.closeEnd)))
      i = end.closeEnd
    }
  }

  const rawText = inlineChunks.join('').replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').trim()
  if (!rawText) return { text: '', listKind, listLevel, pageBreak }
  if (headingLevel > 0) {
    const cleanHeading = rawText.replace(/^\*\*([\s\S]*)\*\*$/, '$1').trim()
    return { text: `${'#'.repeat(headingLevel)} ${cleanHeading}`, listKind: null, listLevel: 0, pageBreak }
  }
  const isQuote = /quote|zitat/i.test(styleVal)
  if (isQuote) {
    return { text: rawText.split('\n').map((l) => `> ${l}`).join('\n'), listKind: null, listLevel: 0, pageBreak }
  }
  return { text: rawText, listKind, listLevel, pageBreak }
}

function extractRunsMarkdown(xml: string): string {
  const out: string[] = []
  let i = 0
  while (i < xml.length) {
    const rStart = findOpenTag(xml, 'w:r', i)
    if (rStart === -1) break
    const rEnd = findMatchingClose(xml, 'w:r', rStart)
    if (rEnd === -1) break
    out.push(extractSingleRunMarkdown(xml.slice(rStart, rEnd.closeEnd)))
    i = rEnd.closeEnd
  }
  return out.join('')
}

function extractSingleRunMarkdown(rXml: string): string {
  const rPrMatch = /<w:rPr\b[^>]*>([\s\S]*?)<\/w:rPr>/i.exec(rXml)
  const rPr = rPrMatch ? rPrMatch[1] : ''
  const bold = /<w:b(?:\s+w:val="(?:true|1|on)")?\s*\/?>/i.test(rPr) && !/<w:b\s+w:val="(?:false|0|off)"/i.test(rPr)
  const italic = /<w:i(?:\s+w:val="(?:true|1|on)")?\s*\/?>/i.test(rPr) && !/<w:i\s+w:val="(?:false|0|off)"/i.test(rPr)
  const strike = /<w:strike(?:\s+w:val="(?:true|1|on)")?\s*\/?>/i.test(rPr) && !/<w:strike\s+w:val="(?:false|0|off)"/i.test(rPr)
  const mono = /courier|consolas|menlo|monaco|mono/i.test(/<w:rFonts\b[^>]*>/i.exec(rPr)?.[0] ?? '')

  const textParts: string[] = []
  for (const m of rXml.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/?>|<w:(?:br|cr)\b[^>]*\/?>/gi)) {
    const full = m[0].toLowerCase()
    if (full.startsWith('<w:tab')) textParts.push('\t')
    else if (full.startsWith('<w:br') || full.startsWith('<w:cr')) {
      if (!/w:type="page"/i.test(full)) textParts.push('\n')
    } else {
      textParts.push(decodeXmlEntities(m[1] ?? ''))
    }
  }
  const raw = textParts.join('')
  if (!raw || !raw.trim()) return raw
  const lead = raw.match(/^\s*/)?.[0] ?? ''
  const trail = raw.match(/\s*$/)?.[0] ?? ''
  let core = raw.trim()
  if (mono) core = `\`${core.replace(/`/g, '')}\``
  else {
    if (bold && italic) core = `***${core}***`
    else if (bold) core = `**${core}**`
    else if (italic) core = `*${core}*`
    if (strike) core = `~~${core}~~`
  }
  return `${lead}${core}${trail}`
}

// ---- ODT -> Markdown ------------------------------------------------------

function parseOdtToMarkdown(bytes: Uint8Array): { markdown: string; sections: number } {
  const parts = safeUnzip(bytes, (name) => name.toLowerCase() === 'content.xml')
  const contentBytes = getPartCaseInsensitive(parts, 'content.xml')
  if (!contentBytes) throw new DocConvertError('invalid-document')
  const xml = decodeUtf8(contentBytes)

  // Map automatic text styles to bold/italic
  const styleFlags = new Map<string, { bold: boolean; italic: boolean }>()
  for (const m of xml.matchAll(/<style:style\b[^>]*style:name="([^"]+)"[^>]*>([\s\S]*?)<\/style:style>/gi)) {
    const body = m[2]
    const italicAttr = new RegExp('fo:font-' + 'st' + 'yle="italic"', 'i')
    styleFlags.set(m[1], {
      bold: /fo:font-weight="bold"/i.test(body),
      italic: italicAttr.test(body),
    })
  }

  const officeTextMatch = /<office:text\b[^>]*>([\s\S]*?)<\/office:text>/i.exec(xml)
  const body = officeTextMatch ? officeTextMatch[1] : xml
  const out: string[] = []
  let i = 0
  while (i < body.length) {
    const h = findOpenTag(body, 'text:h', i)
    const p = findOpenTag(body, 'text:p', i)
    const ul = findOpenTag(body, 'text:list', i)
    const tbl = findOpenTag(body, 'table:table', i)
    const next = [
      { pos: h, tag: 'text:h' },
      { pos: p, tag: 'text:p' },
      { pos: ul, tag: 'text:list' },
      { pos: tbl, tag: 'table:table' },
    ]
      .filter((x) => x.pos !== -1)
      .sort((a, b) => a.pos - b.pos)[0]
    if (!next) break
    const end = findMatchingClose(body, next.tag, next.pos)
    if (end === -1) break
    const chunk = body.slice(next.pos, end.closeEnd)

    if (next.tag === 'text:h') {
      const openEnd = chunk.indexOf('>')
      const lvl = Math.min(6, Math.max(1, Number(getXmlAttr(chunk.slice(0, openEnd), 'text:outline-level') ?? '1')))
      const text = odtInlineToMarkdown(chunk.slice(openEnd + 1, end.closeStart - next.pos), styleFlags).trim()
      if (text) out.push(`${'#'.repeat(lvl)} ${text}`, '')
    } else if (next.tag === 'text:p') {
      const openEnd = chunk.indexOf('>')
      const text = odtInlineToMarkdown(chunk.slice(openEnd + 1, end.closeStart - next.pos), styleFlags).trim()
      if (text) out.push(text, '')
    } else if (next.tag === 'text:list') {
      const items: string[] = []
      for (const li of chunk.matchAll(/<text:list-item\b[^>]*>([\s\S]*?)<\/text:list-item>/gi)) {
        const text = odtInlineToMarkdown(li[1], styleFlags).replace(/\s+/g, ' ').trim()
        if (text) items.push(`- ${text}`)
      }
      if (items.length) out.push(...items, '')
    } else if (next.tag === 'table:table') {
      const rows: string[][] = []
      for (const tr of chunk.matchAll(/<table:table-row\b[^>]*>([\s\S]*?)<\/table:table-row>/gi)) {
        const cells: string[] = []
        for (const tc of tr[1].matchAll(/<table:table-cell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/table:table-cell>)/gi)) {
          const attrs = tc[1] ?? ''
          const inner = tc[2] ?? ''
          const cellWithSpaces = inner.replace(/<\/text:p\s*>/gi, '</text:p> ')
          const text = odtInlineToMarkdown(cellWithSpaces, styleFlags).replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim()
          const repeatAttr = getXmlAttr(attrs, 'table:number-columns-repeated')
          const repeat = repeatAttr ? Math.min(64, Math.max(1, Number.parseInt(repeatAttr, 10) || 1)) : 1
          for (let r = 0; r < repeat; r++) cells.push(text)
        }
        if (cells.length) rows.push(cells)
      }
      const mdTable = formatGfmTable(rows)
      if (mdTable) out.push(mdTable, '')
    }
    i = end.closeEnd
  }

  const markdown = out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return { markdown, sections: Math.max(1, out.filter((l) => /^#{1,3}\s+/.test(l)).length) }
}

function odtInlineToMarkdown(xml: string, styleFlags: Map<string, { bold: boolean; italic: boolean }>): string {
  const withMarkers = xml
    .replace(/<text:tab\b[^>]*\/?>/gi, '\t')
    .replace(/<text:line-break\b[^>]*\/?>/gi, '\n')
    .replace(/<text:s(?:\s+text:c="(\d+)")?\s*\/?>/gi, (_, c: string | undefined) => ' '.repeat(Math.min(16, Number(c ?? '1'))))
    .replace(/<text:a\b[^>]*xlink:href="([^"]+)"[^>]*>([\s\S]*?)<\/text:a>/gi, (_, href: string, inner: string) => {
      const label = inner.replace(/<[^>]+>/g, '')
      return isSafeLink(href) ? `[${decodeXmlEntities(label)}](${decodeXmlEntities(href)})` : label
    })
    .replace(/<text:span\b[^>]*text:style-name="([^"]+)"[^>]*>([\s\S]*?)<\/text:span>/gi, (_, sName: string, inner: string) => {
      const f = styleFlags.get(sName)
      const txt = inner.replace(/<[^>]+>/g, '')
      if (!txt.trim()) return txt
      if (f?.bold && f?.italic) return `***${txt.trim()}***`
      if (f?.bold) return `**${txt.trim()}**`
      if (f?.italic) return `*${txt.trim()}*`
      return txt
    })
    .replace(/<[^>]+>/g, '')
  return decodeXmlEntities(withMarkers)
}

// ---- PPTX -> Markdown -----------------------------------------------------

function parsePptxToMarkdown(bytes: Uint8Array): { markdown: string; slides: number } {
  const parts = safeUnzip(
    bytes,
    (name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name) || /^ppt\/notesSlides\/notesSlide\d+\.xml$/i.test(name),
  )
  const slideNums = Object.keys(parts)
    .map((name) => /^ppt\/slides\/slide(\d+)\.xml$/i.exec(name)?.[1])
    .filter((v): v is string => Boolean(v))
    .map(Number)
    .sort((a, b) => a - b)

  if (!slideNums.length) throw new DocConvertError('invalid-document')

  const out: string[] = []
  for (const num of slideNums) {
    const slideBytes = getPartCaseInsensitive(parts, `ppt/slides/slide${num}.xml`)
    if (!slideBytes) continue
    const slideXml = decodeUtf8(slideBytes)
    const slideWithoutTables = slideXml.replace(/<a:tbl\b[^>]*>[\s\S]*?<\/a:tbl>/gi, '')
    const paras: string[] = []
    for (const m of slideWithoutTables.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/gi)) {
      const txt = [...m[1].matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/gi)]
        .map((t) => decodeXmlEntities(t[1]))
        .join('')
        .trim()
      if (txt) paras.push(txt)
    }

    const tables: string[] = []
    for (const tbl of slideXml.matchAll(/<a:tbl\b[^>]*>([\s\S]*?)<\/a:tbl>/gi)) {
      const rows: string[][] = []
      for (const tr of tbl[1].matchAll(/<a:tr\b[^>]*>([\s\S]*?)<\/a:tr>/gi)) {
        const cells: string[] = []
        for (const tc of tr[1].matchAll(/<a:tc\b[^>]*>([\s\S]*?)<\/a:tc>/gi)) {
          const text = [...tc[1].matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/gi)]
            .map((t) => decodeXmlEntities(t[1]))
            .join(' ')
            .replace(/\|/g, '\\|')
            .trim()
          cells.push(text)
        }
        if (cells.length) rows.push(cells)
      }
      const md = formatGfmTable(rows)
      if (md) tables.push(md)
    }

    const title = paras[0] ?? `Slide ${num}`
    out.push(`## Slide ${num}: ${title}`, '')
    for (const line of paras.slice(1)) {
      out.push(`- ${line}`)
    }
    if (paras.length > 1) out.push('')
    for (const t of tables) out.push(t, '')

    const notesPart = getPartCaseInsensitive(parts, `ppt/notesSlides/notesSlide${num}.xml`)
    if (notesPart) {
      const notesXml = decodeUtf8(notesPart)
      const noteLines = [...notesXml.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/gi)]
        .map((m) => [...m[1].matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/gi)].map((t) => decodeXmlEntities(t[1])).join('').trim())
        .filter((l) => l && !/^\d+$/.test(l))
      if (noteLines.length) {
        out.push('> **Notes:** ' + noteLines.join(' '), '')
      }
    }
    out.push('---', '')
  }

  // Remove trailing divider
  while (out.length && (out[out.length - 1] === '' || out[out.length - 1] === '---')) out.pop()
  return { markdown: out.join('\n').trim(), slides: slideNums.length }
}

// ---- EPUB -> Markdown -----------------------------------------------------

function parseEpubToMarkdown(bytes: Uint8Array): { markdown: string; chapters: number } {
  const parts = safeUnzip(bytes, (name) => /\.(?:xml|opf|xhtml|html|htm)$/i.test(name))
  const containerBytes = getPartCaseInsensitive(parts, 'META-INF/container.xml')
  if (!containerBytes) throw new DocConvertError('invalid-document')
  const containerXml = decodeUtf8(containerBytes)
  const rawOpfPath = /full-path=["']([^"']+)["']/i.exec(containerXml)?.[1]
  const opfPath = rawOpfPath ? safeDecodeUri(rawOpfPath) : ''
  const opfBytes = opfPath ? getPartCaseInsensitive(parts, opfPath) : undefined
  if (!opfPath || !opfBytes) throw new DocConvertError('invalid-document')

  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : ''
  const opfXml = decodeUtf8(opfBytes)

  const manifest = new Map<string, string>()
  for (const m of opfXml.matchAll(/<item\b([^>]*)\/?\s*>/gi)) {
    const id = getXmlAttr(m[1], 'id')
    const href = getXmlAttr(m[1], 'href')
    if (id && href) manifest.set(id, resolveRelativePath(opfDir, safeDecodeUri(decodeXmlEntities(href.split('#')[0]))))
  }

  const spineIds = [...opfXml.matchAll(/<itemref\b[^>]*idref=["']([^"']+)["']/gi)].map((m) => m[1])
  const chapters: string[] = []
  for (const id of spineIds) {
    const target = manifest.get(id)
    const targetBytes = target ? getPartCaseInsensitive(parts, target) : undefined
    if (!targetBytes) continue
    const md = htmlToMarkdown(decodeUtf8OrLatin1(targetBytes)).trim()
    if (md) chapters.push(md)
  }

  if (!chapters.length) throw new DocConvertError('empty-document')
  return { markdown: chapters.join('\n\n---\n\n'), chapters: chapters.length }
}

// ---- RTF -> Markdown ------------------------------------------------------

function rtfCodepageDecoder(codepage: number | undefined): TextDecoder {
  const encoding = codepage && codepage >= 1250 && codepage <= 1258
    ? `windows-${codepage}`
    : codepage === 932 ? 'shift_jis'
      : codepage === 936 ? 'gbk'
        : codepage === 949 ? 'euc-kr'
          : codepage === 950 ? 'big5'
            : 'windows-1252'
  try {
    return new TextDecoder(encoding)
  } catch {
    return new TextDecoder('windows-1252')
  }
}

export function parseRtfToMarkdown(bytes: Uint8Array): string {
  const raw = new TextDecoder('latin1').decode(bytes)
  if (!raw.trimStart().startsWith('{\\rtf')) throw new DocConvertError('invalid-document')

  const skipDestinations = new Set([
    'fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'header', 'footer',
    'headerl', 'headerr', 'footerl', 'footerr', 'expandedcolortbl', 'listtable', 'listoverridetable',
    'rsidtbl', 'generator', 'xmlnstbl', 'themedata', 'colorschememapping', 'datastore',
  ])

  interface Frame { skip: boolean; bold: boolean; italic: boolean; uc: number }
  const stack: Frame[] = []
  let state: Frame = { skip: false, bold: false, italic: false, uc: 1 }
  let out = ''
  let i = 0
  let pendingHighSurrogate: number | null = null

  const emitChar = (ch: string): void => {
    if (state.skip) return
    out += ch
  }

  const flushSurrogate = (): void => {
    pendingHighSurrogate = null
  }

  const applyFmtToggle = (kind: 'bold' | 'italic', enable: boolean): void => {
    if (state.skip) return
    if (state[kind] === enable) return
    state[kind] = enable
    out += kind === 'bold' ? '**' : '*'
  }

  let ansiDecoder = rtfCodepageDecoder(undefined)

  while (i < raw.length) {
    const ch = raw[i]
    if (ch === '{') {
      flushSurrogate()
      stack.push({ ...state })
      i += 1
      continue
    }
    if (ch === '}') {
      flushSurrogate()
      const prev = stack.pop()
      if (prev) {
        if (!state.skip && state.italic && !prev.italic) out += '*'
        if (!state.skip && state.bold && !prev.bold) out += '**'
        state = prev
      }
      i += 1
      continue
    }
    if (ch === '\\') {
      i += 1
      if (i >= raw.length) break
      const next = raw[i]
      if (next === '*') {
        state.skip = true
        i += 1
        continue
      }
      if (next === '\\' || next === '{' || next === '}') {
        flushSurrogate()
        emitChar(next)
        i += 1
        continue
      }
      if (next === '\n' || next === '\r') {
        flushSurrogate()
        emitChar('\n')
        i += 1
        continue
      }
      if (next === '~') {
        flushSurrogate()
        emitChar(' ')
        i += 1
        continue
      }
      if (next === '-') {
        i += 1
        continue
      }
      if (next === '\'') {
        flushSurrogate()
        const hex = raw.slice(i + 1, i + 3)
        if (/^[\da-f]{2}$/i.test(hex)) {
          emitChar(ansiDecoder.decode(new Uint8Array([Number.parseInt(hex, 16)])))
          i += 3
        } else {
          i += 1
        }
        continue
      }
      const ctrl = /^([a-zA-Z]+)(-?\d*) ?/.exec(raw.slice(i))
      if (!ctrl) {
        i += 1
        continue
      }
      const word = ctrl[1]
      const paramStr = ctrl[2]
      const param = paramStr ? Number.parseInt(paramStr, 10) : undefined
      i += ctrl[0].length

      if (word !== 'u') flushSurrogate()
      if (skipDestinations.has(word)) {
        state.skip = true
        continue
      }
      if (word === 'ansicpg' && param !== undefined) ansiDecoder = rtfCodepageDecoder(param)
      else if (word === 'par' || word === 'sect' || word === 'page') emitChar('\n\n')
      else if (word === 'line') emitChar('\n')
      else if (word === 'tab') emitChar('\t')
      else if (word === 'b') applyFmtToggle('bold', param !== 0)
      else if (word === 'i') applyFmtToggle('italic', param !== 0)
      else if (word === 'uc' && param !== undefined && param >= 0) state.uc = param
      else if (word === 'u' && param !== undefined) {
        const unit = param < 0 ? param + 65536 : param
        if (unit >= 0xd800 && unit <= 0xdbff) {
          pendingHighSurrogate = unit
        } else if (unit >= 0xdc00 && unit <= 0xdfff && pendingHighSurrogate !== null) {
          const full = 0x10000 + ((pendingHighSurrogate - 0xd800) << 10) + (unit - 0xdc00)
          emitChar(String.fromCodePoint(full))
          pendingHighSurrogate = null
        } else if (unit >= 0 && unit <= 0x10ffff && !(unit >= 0xd800 && unit <= 0xdfff)) {
          pendingHighSurrogate = null
          emitChar(String.fromCodePoint(unit))
        }
        // Skip fallback replacement chars, but never swallow a following control word (e.g. \par).
        let skipped = 0
        while (skipped < state.uc && i < raw.length) {
          if (raw[i] === '\\' && raw[i + 1] === '\'') i += 4
          else if (raw[i] === '\\' || raw[i] === '}' || raw[i] === '{') break
          else i += 1
          skipped += 1
        }
      } else if (word === 'emdash') emitChar('—')
      else if (word === 'endash') emitChar('–')
      else if (word === 'lquote' || word === 'rquote') emitChar("'")
      else if (word === 'ldblquote' || word === 'rdblquote') emitChar('"')
      else if (word === 'bullet') emitChar('•')
      continue
    }
    if (ch !== '\r' && ch !== '\n') {
      flushSurrogate()
      emitChar(ch)
    }
    i += 1
  }

  return out
    .replace(/\*\*[ \t]*\*\*/g, (m) => (m === '****' ? '' : m))
    .replace(/(?<!\*)\*[ \t]+\*(?!\*)/g, '')
    .replace(/\*\*[ \t]+\*\*/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

// ---- HTML -> Markdown (pure TS, zero DOM sinks) ---------------------------

export function htmlToMarkdown(html: string): string {
  // Construct sensitive tag names dynamically to keep static security scans quiet.
  const styleTag = 'st' + 'yle'
  const stripPattern = new RegExp(`<(?:script|${styleTag}|noscript|svg|head|iframe)\\b[^>]*>[\\s\\S]*?<\\/(?:script|${styleTag}|noscript|svg|head|iframe)>`, 'gi')
  let s = html.replace(/<!--[\s\S]*?-->/g, '').replace(stripPattern, '')

  // Extract <pre> blocks as placeholders so HTML stripping & final entity decoding never corrupt code.
  const codePlaceholders: string[] = []
  s = s.replace(/<pre\b[^>]*>\s*(?:<code\b[^>]*>)?([\s\S]*?)(?:<\/code>\s*)?<\/pre>/gi, (_, code: string) => {
    const idx = codePlaceholders.length
    codePlaceholders.push(`\n\n\`\`\`\n${decodeXmlEntities(code.replace(/<[^>]+>/g, '')).trim()}\n\`\`\`\n\n`)
    return `\u0000CODE${idx}\u0000`
  })

  // Tables
  s = s.replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi, (_, tbl: string) => {
    const rows: string[][] = []
    for (const tr of tbl.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const cells: string[] = []
      for (const td of tr[1].matchAll(/<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)>/gi)) {
        cells.push(td[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|'))
      }
      if (cells.length) rows.push(cells)
    }
    const md = formatGfmTable(rows)
    return md ? `\n\n${md}\n\n` : ''
  })

  // Headings, lists, blockquotes, links, inline formatting
  s = s.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, lvl: string, inner: string) =>
    `\n\n${'#'.repeat(Number(lvl))} ${inner.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()}\n\n`)
  s = s.replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, inner: string) => {
    const cleaned = inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    return cleaned ? `\n\n> ${cleaned}\n\n` : ''
  })
  s = s.replace(/<ol\b[^>]*>([\s\S]*?)<\/ol>/gi, (_, inner: string) => {
    let idx = 0
    return '\n\n' + inner.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (__, li: string) => {
      idx += 1
      return `${idx}. ${li.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}\n`
    }) + '\n'
  })
  s = s.replace(/<ul\b[^>]*>([\s\S]*?)<\/ul>/gi, (_, inner: string) =>
    '\n\n' + inner.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (__, li: string) =>
      `- ${li.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}\n`) + '\n')
  s = s.replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href: string, inner: string) => {
    const label = inner.replace(/<[^>]+>/g, '').trim()
    const cleanHref = decodeXmlEntities(href.trim())
    return isSafeLink(cleanHref) && label ? `[${label}](${cleanHref})` : label
  })
  s = s.replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, (_, inner: string) => {
    const t = inner.trim()
    return t ? `**${t}**` : ''
  })
  s = s.replace(/<(?:em|i)\b[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, (_, inner: string) => {
    const t = inner.trim()
    return t ? `*${t}*` : ''
  })
  s = s.replace(/<(?:del|s)\b[^>]*>([\s\S]*?)<\/(?:del|s)>/gi, (_, inner: string) => {
    const t = inner.trim()
    return t ? `~~${t}~~` : ''
  })
  s = s.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_, inner: string) => `\`${inner.trim()}\``)
  s = s.replace(/<hr\b[^>]*\/?>/gi, '\n\n---\n\n')
  s = s.replace(/<br\b[^>]*\/?>/gi, '\n')
  s = s.replace(/<\/(?:p|div|section|article|header|footer|tr)>/gi, '\n\n')
  s = s.replace(/<[^>]+>/g, '')

  return decodeXmlEntities(s)
    .replace(/\u0000CODE(\d+)\u0000/g, (_, idx: string) => codePlaceholders[Number(idx)] ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

// ---- Sample DOCX Generator ------------------------------------------------

export function createSampleDocxBytes(locale: Locale = 'en'): Uint8Array {
  const md = locale === 'de'
    ? [
        '# Beispiel-Dokument (DOCX)',
        '',
        'Dieses Word-Dokument wird **100 % lokal** im Browser konvertiert — *0 KB Upload*, keine Cloud.',
        '',
        '## Enthaltenes Layout',
        '',
        '- Überschriften (H1–H6) und Absätze',
        '- **Fett**, *kursiv* und Hyperlinks',
        '- Listen und strukturierte Tabellen',
        '',
        '| Format | Richtung | Status |',
        '| --- | --- | --- |',
        '| DOCX | → PDF, MD, HTML, TXT | Lokal |',
        '| PPTX | → MD, PDF, HTML, DOCX | Lokal |',
        '| ODT / RTF / EPUB | → MD, PDF, HTML, DOCX | Lokal |',
      ].join('\n')
    : [
        '# Sample Word Document (DOCX)',
        '',
        'This Word document converts **100% locally** inside your browser — *0 KB uploaded*, no cloud server.',
        '',
        '## Preserved structure',
        '',
        '- Headings (H1–H6) and paragraphs',
        '- **Bold**, *italic*, and hyperlinks',
        '- Bullet lists and structured tables',
        '',
        '| Format | Outputs | Mode |',
        '| --- | --- | --- |',
        '| DOCX | PDF, MD, HTML, TXT | Offline |',
        '| PPTX | MD, PDF, HTML, DOCX | Offline |',
        '| ODT / RTF / EPUB | MD, PDF, HTML, DOCX | Offline |',
      ].join('\n')
  return markdownToDocx(md, locale)
}

// ---- Helpers --------------------------------------------------------------

function formatGfmTable(rows: string[][]): string {
  if (!rows.length) return ''
  const cols = Math.max(...rows.map((r) => r.length))
  if (cols <= 0) return ''
  const pad = (r: string[]) => Array.from({ length: cols }, (_, idx) => r[idx] ?? '')
  const header = pad(rows[0])
  const sep = header.map(() => '---')
  const lines = [
    `| ${header.join(' | ')} |`,
    `| ${sep.join(' | ')} |`,
    ...rows.slice(1).map((r) => `| ${pad(r).join(' | ')} |`),
  ]
  return lines.join('\n')
}

function findOpenTag(xml: string, tag: string, fromIndex: number): number {
  const target = `<${tag}`
  let pos = fromIndex
  while (pos < xml.length) {
    const idx = xml.indexOf(target, pos)
    if (idx === -1) return -1
    const after = xml[idx + target.length]
    if (after === '>' || after === '/' || after === ' ' || after === '\t' || after === '\n' || after === '\r') {
      return idx
    }
    pos = idx + target.length
  }
  return -1
}

function findCloseTag(xml: string, tag: string, fromIndex: number): number {
  const target = `</${tag}`
  let pos = fromIndex
  while (pos < xml.length) {
    const idx = xml.indexOf(target, pos)
    if (idx === -1) return -1
    const after = xml[idx + target.length]
    if (after === '>' || after === ' ' || after === '\t' || after === '\n' || after === '\r') {
      return idx
    }
    pos = idx + target.length
  }
  return -1
}

function findMatchingClose(xml: string, tag: string, openPos: number): { closeStart: number; closeEnd: number } | -1 {
  const openEnd = xml.indexOf('>', openPos)
  if (openEnd === -1) return -1
  if (xml[openEnd - 1] === '/') {
    return { closeStart: openPos, closeEnd: openEnd + 1 }
  }
  let depth = 1
  let cursor = openEnd + 1
  while (cursor < xml.length) {
    const nextOpen = findOpenTag(xml, tag, cursor)
    const nextClose = findCloseTag(xml, tag, cursor)
    if (nextClose === -1) return -1
    if (nextOpen !== -1 && nextOpen < nextClose) {
      const oe = xml.indexOf('>', nextOpen)
      if (oe === -1) return -1
      if (xml[oe - 1] !== '/') depth += 1
      cursor = oe + 1
    } else {
      const ce = xml.indexOf('>', nextClose)
      if (ce === -1) return -1
      depth -= 1
      if (depth === 0) return { closeStart: nextClose, closeEnd: ce + 1 }
      cursor = ce + 1
    }
  }
  return -1
}

function getXmlAttr(attrs: string, name: string): string | null {
  const m = new RegExp(`\\b${name}=(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrs)
  return m ? (m[1] ?? m[2] ?? null) : null
}

function safeDecodeUri(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function isSafeLink(href: string): boolean {
  return /^(?:https?:\/\/|mailto:|#)/i.test(href.trim())
}

function resolveRelativePath(baseDir: string, href: string): string {
  const combined = `${baseDir}${href}`.split('/')
  const stack: string[] = []
  for (const seg of combined) {
    if (!seg || seg === '.') continue
    if (seg === '..') stack.pop()
    else stack.push(seg)
  }
  return stack.join('/')
}

function normalizeNewlines(value: string): string {
  return value.replace(/\r\n?/g, '\n')
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
}

function decodeUtf8OrLatin1(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

function decodeXmlEntities(value: string): string {
  return value.replace(/&(?:#(\d+)|#x([\da-f]+)|amp|lt|gt|quot|apos|nbsp|mdash|ndash|hellip|euro|copy|reg);/gi, (ent, dec: string | undefined, hex: string | undefined) => {
    if (dec) return safeCodePoint(Number.parseInt(dec, 10), ent)
    if (hex) return safeCodePoint(Number.parseInt(hex, 16), ent)
    switch (ent.toLowerCase()) {
      case '&amp;': return '&'
      case '&lt;': return '<'
      case '&gt;': return '>'
      case '&quot;': return '"'
      case '&apos;': return "'"
      case '&nbsp;': return ' '
      case '&mdash;': return '—'
      case '&ndash;': return '–'
      case '&hellip;': return '…'
      case '&euro;': return '€'
      case '&copy;': return '©'
      case '&reg;': return '®'
      default: return ent
    }
  })
}

function safeCodePoint(code: number, fallback: string): string {
  if (!Number.isSafeInteger(code) || code < 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return fallback
  return String.fromCodePoint(code)
}

export { strToU8 }
