import fontkit from '@pdf-lib/fontkit'
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFString, degrees } from 'pdf-lib'
import type { PDFFont, PDFPage } from 'pdf-lib'
import robotoRegularDataUrl from '../vendor/pdf-sign/Roboto-Regular.ttf?inline'
import type { Locale } from '../types'

export const PDFA_TARGET = 'PDF/A-2b'
export const PDFA_PREPARATION_DPI = 200
export const PDFA_JPEG_QUALITY = .95

const ICC_HEADER_BYTES = 128
const SRGB_OUTPUT_CONDITION = 'sRGB2014'
const SRGB_OUTPUT_DESCRIPTION = 'IEC 61966-2-1 Default RGB Colour Space - sRGB'

export interface IccProfileHeader {
  byteLength: number
  colorSpace: 'RGB '
  profileConnectionSpace: 'XYZ '
  majorVersion: number
}

/**
 * Checks the fields needed before an RGB ICC profile is installed as a PDF
 * output intent. This is intentionally a structural check, not an ICC
 * conformance validator.
 */
export function inspectRgbIccProfile(profile: Uint8Array): IccProfileHeader {
  if (profile.byteLength < ICC_HEADER_BYTES) throw new Error('ICC profile is incomplete.')
  const view = new DataView(profile.buffer, profile.byteOffset, profile.byteLength)
  const declaredLength = view.getUint32(0, false)
  if (declaredLength !== profile.byteLength) throw new Error('ICC profile length does not match its header.')
  if (ascii(profile, 36, 4) !== 'acsp') throw new Error('ICC profile signature is missing.')
  const colorSpace = ascii(profile, 16, 4)
  if (colorSpace !== 'RGB ') throw new Error('ICC profile is not an RGB profile.')
  const profileConnectionSpace = ascii(profile, 20, 4)
  if (profileConnectionSpace !== 'XYZ ') throw new Error('ICC profile does not use the expected XYZ connection space.')
  const majorVersion = profile[8] ?? 0
  if (majorVersion < 2 || majorVersion > 4) throw new Error('ICC profile version is unsupported.')
  return {
    byteLength: profile.byteLength,
    colorSpace,
    profileConnectionSpace,
    majorVersion,
  }
}

/**
 * Starts a new, deliberately small PDF/A-2b preparation document. Source PDF
 * objects are never copied into this document; callers add opaque JPEG page
 * renderings only.
 */
export async function createPdfaPreparationDocument(
  rgbProfile: Uint8Array,
  timestamp = new Date(),
): Promise<PDFDocument> {
  inspectRgbIccProfile(rgbProfile)
  if (!Number.isFinite(timestamp.getTime())) throw new RangeError('timestamp must be a valid date.')

  const document = await PDFDocument.create({ updateMetadata: false })
  const context = document.context
  const fileIdentifier = PDFHexString.of(randomHexIdentifier())
  context.trailerInfo.ID = context.obj([fileIdentifier, fileIdentifier.clone()])

  const metadataStream = context.stream(new TextEncoder().encode(createPdfaXmp(timestamp)), {
    Type: 'Metadata',
    Subtype: 'XML',
  })
  const metadataRef = context.register(metadataStream)
  document.catalog.set(PDFName.of('Metadata'), metadataRef)

  const copiedProfile = new Uint8Array(rgbProfile.byteLength)
  copiedProfile.set(rgbProfile)
  const profileStream = context.flateStream(copiedProfile, { N: 3 })
  const profileRef = context.register(profileStream)
  const outputIntent = context.obj({
    Type: 'OutputIntent',
    S: 'GTS_PDFA1',
    OutputConditionIdentifier: PDFString.of(SRGB_OUTPUT_CONDITION),
    Info: PDFString.of(SRGB_OUTPUT_DESCRIPTION),
    RegistryName: PDFString.of('http://www.color.org'),
    DestOutputProfile: profileRef,
  })
  const outputIntentRef = context.register(outputIntent)
  document.catalog.set(PDFName.of('OutputIntents'), context.obj([outputIntentRef]))

  return document
}

export async function addPdfaRasterPage(
  document: PDFDocument,
  jpeg: Uint8Array,
  widthPoints: number,
  heightPoints: number,
): Promise<PDFPage> {
  assertPositiveFinite(widthPoints, 'widthPoints')
  assertPositiveFinite(heightPoints, 'heightPoints')
  if (jpeg.byteLength === 0) throw new Error('JPEG page is empty.')
  const image = await document.embedJpg(jpeg)
  const page = document.addPage([widthPoints, heightPoints])
  page.drawImage(image, { x: 0, y: 0, width: widthPoints, height: heightPoints })
  page.node.delete(PDFName.Annots)
  const resources = page.node.Resources()
  for (const key of [PDFName.Font, PDFName.ExtGState]) {
    const dictionary = resources?.lookupMaybe(key, PDFDict)
    if (dictionary?.keys().length === 0) resources?.delete(key)
  }
  return page
}

export function preparedPdfFilename(sourceName: string, locale: Locale): string {
  const stem = sourceName.replace(/\.[^./]+$/, '').trim() || (locale === 'en' ? 'document' : 'dokument')
  return `${stem}${locale === 'en' ? '-pdfa-prepared.pdf' : '-pdfa-vorbereitet.pdf'}`
}

export function createPdfaXmp(timestamp: Date): string {
  if (!Number.isFinite(timestamp.getTime())) throw new RangeError('timestamp must be a valid date.')
  const date = timestamp.toISOString()
  return `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="WITHOUT.">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description rdf:about=""
      xmlns:dc="http://purl.org/dc/elements/1.1/"
      xmlns:xmp="http://ns.adobe.com/xap/1.0/"
      xmlns:pdf="http://ns.adobe.com/pdf/1.3/"
      xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/">
      <dc:format>application/pdf</dc:format>
      <xmp:CreatorTool>WITHOUT.</xmp:CreatorTool>
      <xmp:CreateDate>${date}</xmp:CreateDate>
      <xmp:ModifyDate>${date}</xmp:ModifyDate>
      <xmp:MetadataDate>${date}</xmp:MetadataDate>
      <pdf:Producer>WITHOUT.</pdf:Producer>
      <pdfaid:part>2</pdfaid:part>
      <pdfaid:conformance>B</pdfaid:conformance>
    </rdf:Description>
  </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length))
}

function randomHexIdentifier(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function assertPositiveFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be positive.`)
}

// ---- Invisible searchable text layer -------------------------------------

export interface PdfaTextItem {
  str: string
  /** Item transform in PDF user space (PDF.js getTextContent). */
  transform: readonly number[]
}

export interface PdfaTextFont {
  font: PDFFont
  supports: (codePoint: number) => boolean
}

function decodeBase64DataUrl(value: string): Uint8Array {
  const match = /^data:[^,]*;base64,([A-Za-z0-9+/=]+)$/u.exec(value)
  if (!match) throw new Error('The local text-layer font is not embedded.')
  const binary = atob(match[1])
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/** Embeds the locally shipped Roboto (subset) for the invisible text layer. */
export async function embedPdfaTextFont(document: PDFDocument): Promise<PdfaTextFont> {
  document.registerFontkit(fontkit)
  const bytes = decodeBase64DataUrl(robotoRegularDataUrl)
  const font = await document.embedFont(bytes, { subset: true })
  const supported = new Set(font.getCharacterSet())
  return { font, supports: (codePoint) => supported.has(codePoint) }
}

/** Keeps only characters the font can encode; control characters become spaces. */
export function sanitizePdfaText(text: string, supports: (codePoint: number) => boolean): string {
  let output = ''
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0
    if (code < 0x20 || code === 0x7f || (code >= 0x80 && code < 0xa0)) output += ' '
    else if (supports(code)) output += character
  }
  return output.replace(/\s+$/u, '')
}

/**
 * Draws each text item invisibly (opacity 0) at its rendered position so that
 * search and copy work over the rasterised page. `viewportTransform` maps PDF
 * user space to top-left-origin page coordinates (PDF.js viewport.transform at
 * scale 1, including page rotation).
 */
export function addPdfaInvisibleText(
  page: PDFPage,
  textFont: PdfaTextFont,
  items: readonly unknown[],
  viewportTransform: readonly number[],
): number {
  const pageHeight = page.getHeight()
  let drawn = 0
  // addPdfaRasterPage prunes empty resource dictionaries; pdf-lib needs them back.
  const resources = page.node.Resources()
  for (const key of [PDFName.Font, PDFName.ExtGState]) {
    if (resources && !resources.lookupMaybe(key, PDFDict)) resources.set(key, page.doc.context.obj({}))
  }
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Partial<PdfaTextItem>
    if (typeof item.str !== 'string' || !Array.isArray(item.transform) || item.transform.length < 6) continue
    const text = sanitizePdfaText(item.str, textFont.supports)
    if (!text.trim()) continue
    const [a, b, c, d, e, f] = multiplyTransform(viewportTransform, item.transform)
    if (![a, b, c, d, e, f].every(Number.isFinite)) continue
    const size = Math.hypot(a, b)
    if (!(size > 0.1) || size > 1000) continue
    page.drawText(text, {
      x: e,
      y: pageHeight - f,
      size,
      font: textFont.font,
      opacity: 0,
      rotate: degrees((Math.atan2(-b, a) * 180) / Math.PI),
    })
    drawn += 1
  }
  return drawn
}

export function multiplyTransform(m1: readonly number[], m2: readonly number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ]
}
