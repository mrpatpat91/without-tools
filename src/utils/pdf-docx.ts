import { strToU8, zipSync } from 'fflate'
import type { Locale } from '../types'
import type { DocxBlock, DocxRun } from './pdf-docx-layout'

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const PACKAGE_RELATIONSHIPS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const WORD_NAMESPACE = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'

export function createTextDocx(pages: readonly string[], locale: Locale): Uint8Array {
  const entries: Record<string, Uint8Array> = Object.create(null) as Record<string, Uint8Array>
  entries['[Content_Types].xml'] = strToU8(contentTypesXml())
  entries['_rels/.rels'] = strToU8(packageRelationshipsXml())
  entries['docProps/core.xml'] = strToU8(corePropertiesXml(locale))
  entries['docProps/app.xml'] = strToU8(appPropertiesXml())
  entries['word/document.xml'] = strToU8(buildWordDocumentXml(pages, locale))
  entries['word/styles.xml'] = strToU8(stylesXml(locale))
  entries['word/_rels/document.xml.rels'] = strToU8(documentRelationshipsXml())
  return zipSync(entries, { level: 6 })
}

export function buildWordDocumentXml(pages: readonly string[], locale: Locale): string {
  const safePages = pages.length ? pages : ['']
  const language = locale === 'en' ? 'en-GB' : 'de-DE'
  const body: string[] = []

  safePages.forEach((page, pageIndex) => {
    const lines = normaliseXmlText(page).replace(/\r\n?/g, '\n').split('\n')
    if (!lines.length) lines.push('')
    lines.forEach((line) => body.push(paragraphXml(line)))
    if (pageIndex < safePages.length - 1) body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>')
  })

  body.push([
    '<w:sectPr>',
    '<w:pgSz w:w="11906" w:h="16838"/>',
    '<w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/>',
    '</w:sectPr>',
  ].join(''))

  return `${XML_HEADER}<w:document xmlns:w="${WORD_NAMESPACE}" xml:lang="${language}"><w:body>${body.join('')}</w:body></w:document>`
}

export function pdfToDocxFilename(filename: string): string {
  const base = filename.replace(/\.[^.]+$/, '').trim() || 'document'
  return `${base}.docx`
}

function paragraphXml(text: string): string {
  if (!text) return '<w:p/>'
  return `<w:p><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr><w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`
}

function normaliseXmlText(value: string): string {
  let output = ''
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0
    if (code === 0x09) {
      output += '    '
      continue
    }
    if (
      code === 0x0a
      || code === 0x0d
      || (code >= 0x20 && code <= 0xd7ff)
      || (code >= 0xe000 && code <= 0xfffd)
      || (code >= 0x10000 && code <= 0x10ffff)
    ) output += character
  }
  return output
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function contentTypesXml(): string {
  return `${XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    + '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
    + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
    + '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'
    + '</Types>'
}

function packageRelationshipsXml(): string {
  return `${XML_HEADER}<Relationships xmlns="${PACKAGE_RELATIONSHIPS}">`
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
    + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
    + '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>'
    + '</Relationships>'
}

function documentRelationshipsXml(): string {
  return `${XML_HEADER}<Relationships xmlns="${PACKAGE_RELATIONSHIPS}">`
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
    + '</Relationships>'
}

function corePropertiesXml(locale: Locale): string {
  const title = locale === 'en' ? 'Text extracted from PDF' : 'Aus PDF extrahierter Text'
  return `${XML_HEADER}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">`
    + `<dc:title>${title}</dc:title><dc:creator>WITHOUT.</dc:creator><cp:lastModifiedBy>WITHOUT.</cp:lastModifiedBy>`
    + '<dcterms:created xsi:type="dcterms:W3CDTF">2000-01-01T00:00:00Z</dcterms:created>'
    + '<dcterms:modified xsi:type="dcterms:W3CDTF">2000-01-01T00:00:00Z</dcterms:modified>'
    + '</cp:coreProperties>'
}

function appPropertiesXml(): string {
  return `${XML_HEADER}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">`
    + '<Application>WITHOUT.</Application><AppVersion>1.0</AppVersion>'
    + '</Properties>'
}

function stylesXml(locale: Locale): string {
  const language = locale === 'en' ? 'en-GB' : 'de-DE'
  return `${XML_HEADER}<w:styles xmlns:w="${WORD_NAMESPACE}">`
    + '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial"/>'
    + `<w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="${language}"/></w:rPr></w:rPrDefault>`
    + '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
    + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
    + '</w:styles>'
}

// ---- Structured DOCX (headings, lists, tables, images) --------------------

const EMU_PER_POINT = 12700
const MAX_IMAGE_WIDTH_PT = 451 // text width of A4 with 2 cm margins

export function createStructuredDocx(pages: readonly (readonly DocxBlock[])[], locale: Locale): Uint8Array {
  const images: { name: string; data: Uint8Array; mime: string }[] = []
  const body = structuredBodyXml(pages, images)
  const numberedIds = new Set<number>()
  for (const page of pages) for (const block of page) if (block.type === 'list' && block.ordered) numberedIds.add(block.listIndex)
  const entries: Record<string, Uint8Array> = Object.create(null) as Record<string, Uint8Array>
  const hasPng = images.some((image) => image.mime === 'image/png')
  const hasJpeg = images.some((image) => image.mime === 'image/jpeg')
  entries['[Content_Types].xml'] = strToU8(contentTypesXml().replace('<Default Extension="xml"',
    `${hasPng ? '<Default Extension="png" ContentType="image/png"/>' : ''}${hasJpeg ? '<Default Extension="jpeg" ContentType="image/jpeg"/>' : ''}<Default Extension="xml"`)
    .replace('</Types>', '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>'))
  entries['_rels/.rels'] = strToU8(packageRelationshipsXml())
  entries['docProps/core.xml'] = strToU8(corePropertiesXml(locale))
  entries['docProps/app.xml'] = strToU8(appPropertiesXml())
  entries['word/document.xml'] = strToU8(
    `${XML_HEADER}<w:document xmlns:w="${WORD_NAMESPACE}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xml:lang="${locale === 'en' ? 'en-GB' : 'de-DE'}"><w:body>${body}`
    + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>',
  )
  entries['word/styles.xml'] = strToU8(stylesXml(locale).replace('</w:styles>', structuredStylesXml() + '</w:styles>'))
  entries['word/numbering.xml'] = strToU8(numberingXml([...numberedIds].sort((a, b) => a - b)))
  const relationships = ['<Relationship Id="rIdNum" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>']
  images.forEach((image, index) => {
    entries[`word/media/${image.name}`] = image.data
    relationships.push(`<Relationship Id="rIdImg${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${image.name}"/>`)
  })
  entries['word/_rels/document.xml.rels'] = strToU8(
    documentRelationshipsXml().replace('</Relationships>', `${relationships.join('')}</Relationships>`),
  )
  return zipSync(entries, { level: 6 })
}

function structuredBodyXml(pages: readonly (readonly DocxBlock[])[], images: { name: string; data: Uint8Array; mime: string }[]): string {
  const out: string[] = []
  pages.forEach((blocks, pageIndex) => {
    for (const block of blocks) out.push(blockXml(block, images))
    if (pageIndex < pages.length - 1) out.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>')
  })
  if (!out.length) out.push('<w:p/>')
  return out.join('')
}

function blockXml(block: DocxBlock, images: { name: string; data: Uint8Array; mime: string }[]): string {
  switch (block.type) {
    case 'heading':
      return `<w:p><w:pPr><w:pStyle w:val="Heading${block.level}"/></w:pPr>${runsXml(block.runs)}</w:p>`
    case 'paragraph':
      return `<w:p>${runsXml(block.runs)}</w:p>`
    case 'list':
      return `<w:p><w:pPr><w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="${block.ordered ? block.listIndex : 1}"/></w:numPr></w:pPr>${runsXml(block.runs)}</w:p>`
    case 'pagebreak':
      return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'
    case 'table': {
      const columns = Math.max(1, ...block.rows.map((row) => row.length))
      const width = Math.floor(9638 / columns)
      const grid = Array.from({ length: columns }, () => `<w:gridCol w:w="${width}"/>`).join('')
      const rows = block.rows.map((row) => {
        const cells = Array.from({ length: columns }, (_, index) => {
          const runs = row[index] ?? []
          return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr><w:p>${runsXml(runs)}</w:p></w:tc>`
        })
        return `<w:tr>${cells.join('')}</w:tr>`
      })
      return `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${rows.join('')}</w:tbl><w:p/>`
    }
    case 'image': {
      const index = images.length + 1
      const name = `image${index}.${block.mime === 'image/png' ? 'png' : 'jpeg'}`
      images.push({ name, data: block.data, mime: block.mime })
      const scale = Math.min(1, MAX_IMAGE_WIDTH_PT / block.widthPt)
      const cx = Math.round(block.widthPt * scale * EMU_PER_POINT)
      const cy = Math.round(block.heightPt * scale * EMU_PER_POINT)
      return `<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${index}" name="Image ${index}"/>`
        + '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        + `<pic:pic><pic:nvPicPr><pic:cNvPr id="${index}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr>`
        + `<pic:blipFill><a:blip r:embed="rIdImg${index}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
        + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>`
        + '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'
    }
  }
}

function runsXml(runs: readonly DocxRun[]): string {
  return runs
    .map((run) => ({ ...run, text: normaliseXmlText(run.text).replace(/\n/g, ' ') }))
    .filter((run) => run.text)
    .map((run) => `<w:r>${run.bold || run.italic ? `<w:rPr>${run.bold ? '<w:b/>' : ''}${run.italic ? '<w:i/>' : ''}</w:rPr>` : ''}<w:t xml:space="preserve">${escapeXml(run.text)}</w:t></w:r>`)
    .join('')
}

function structuredStylesXml(): string {
  const heading = (level: number, size: number): string =>
    `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>`
    + `<w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${level - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`
  return heading(1, 36) + heading(2, 30) + heading(3, 26)
    + '<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:left="720"/></w:pPr></w:style>'
    + '<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders>'
    + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="808080"/>`).join('')
    + '</w:tblBorders></w:tblPr></w:style>'
}

function numberingXml(numberedIds: readonly number[]): string {
  return `${XML_HEADER}<w:numbering xmlns:w="${WORD_NAMESPACE}">`
    + '<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>'
    + '<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>'
    + '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>'
    + numberedIds.filter((id) => id >= 2).map((id) => `<w:num w:numId="${id}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`).join('')
    + '</w:numbering>'
}
