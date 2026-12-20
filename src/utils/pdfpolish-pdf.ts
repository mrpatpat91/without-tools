import fontkit from '@pdf-lib/fontkit'
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib'
import type { PDFImage } from 'pdf-lib'
import robotoRegularDataUrl from '../vendor/pdf-sign/Roboto-Regular.ttf?inline'
import { calculatePdfPageNumberPlacement, formatPdfPageNumber, normalisePageNumberStart, pageGetsNumber } from './pdf-numbers'
import type { PdfPageNumberLocale, PdfPageNumberPosition, PdfPageNumberStyle } from './pdf-numbers'
import { calculateCustomWatermarkLayout, normalizePageRotation, visualPointToPdf } from './pdf-watermark'
import type { PdfWatermarkPosition } from './pdf-watermark'

export class PolishError extends Error {
  readonly code: 'encrypted' | 'unsupported-text' | 'bad-logo' | 'invalid'
  constructor(code: 'encrypted' | 'unsupported-text' | 'bad-logo' | 'invalid') {
    super(code)
    this.code = code
  }
}

export function hexToRgb(hex: string): [number, number, number] {
  const match = /^#?([0-9a-f]{6})$/iu.exec(hex.trim())
  if (!match) return [0, 0, 0]
  const value = Number.parseInt(match[1], 16)
  return [(value >> 16 & 255) / 255, (value >> 8 & 255) / 255, (value & 255) / 255]
}

async function loadDocument(input: ArrayBuffer): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(input)
  } catch (error) {
    if (error instanceof Error && /encrypted/iu.test(error.message)) throw new PolishError('encrypted')
    throw error
  }
}

function robotoBytes(): Uint8Array {
  const match = /^data:[^,]*;base64,([A-Za-z0-9+/=]+)$/u.exec(robotoRegularDataUrl)
  if (!match) throw new Error('Embedded font missing.')
  const binary = atob(match[1])
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

export interface WatermarkOptions {
  text: string
  position: PdfWatermarkPosition
  opacity: number
  color: string
  sizePercent: number
  angle: number
  logo?: { bytes: ArrayBuffer; type: 'image/png' | 'image/jpeg' } | null
}

export async function watermarkPdf(
  input: ArrayBuffer,
  options: WatermarkOptions,
  onProgress?: (completed: number, total: number) => void,
): Promise<{ data: Uint8Array; pageCount: number }> {
  const document = await loadDocument(input)
  const pages = document.getPages()
  let image: PDFImage | null = null
  let font: Awaited<ReturnType<PDFDocument['embedFont']>> | null = null
  if (options.logo) {
    try {
      image = options.logo.type === 'image/png' ? await document.embedPng(options.logo.bytes) : await document.embedJpg(options.logo.bytes)
    } catch {
      throw new PolishError('bad-logo')
    }
  } else {
    document.registerFontkit(fontkit)
    font = await document.embedFont(robotoBytes(), { subset: true })
    const supported = new Set(font.getCharacterSet())
    for (const character of options.text) if (character !== ' ' && !supported.has(character.codePointAt(0) ?? 0)) throw new PolishError('unsupported-text')
  }
  const [red, green, blue] = hexToRgb(options.color)
  const opacity = Math.min(1, Math.max(0, options.opacity))
  for (let index = 0; index < pages.length; index += 1) {
    const page = pages[index]
    const crop = page.getCropBox()
    const rotationAngle = page.getRotation().angle
    if (image) {
      const aspect = image.height / image.width
      const layout = calculateCustomWatermarkLayout(crop.width, crop.height, 1, aspect, options.position, options.angle, options.sizePercent, rotationAngle, options.position === 'diagonal' ? 4 : 3)
      page.drawImage(image, { x: crop.x + layout.x, y: crop.y + layout.y, width: layout.size, height: layout.size * aspect, opacity, rotate: degrees(layout.rotation) })
    } else if (font) {
      const layout = calculateCustomWatermarkLayout(crop.width, crop.height, font.widthOfTextAtSize(options.text, 1), font.heightAtSize(1), options.position, options.angle, options.sizePercent, rotationAngle)
      page.drawText(options.text, { x: crop.x + layout.x, y: crop.y + layout.y, size: layout.size, font, color: rgb(red, green, blue), opacity, rotate: degrees(layout.rotation) })
    }
    onProgress?.(index + 1, pages.length)
  }
  return { data: await document.save(), pageCount: pages.length }
}

export interface NumberOptions {
  position: PdfPageNumberPosition
  style: PdfPageNumberStyle
  startNumber: number
  skipFirst: boolean
  locale: PdfPageNumberLocale
}

const NUMBER_FONT_SIZE = 10

export async function numberPdf(
  input: ArrayBuffer,
  options: NumberOptions,
  onProgress?: (completed: number, total: number) => void,
  signal?: AbortSignal,
): Promise<{ data: Uint8Array; pageCount: number }> {
  if (signal?.aborted) throw new DOMException('Operation aborted.', 'AbortError')
  const document = await loadDocument(input)
  const pages = document.getPages()
  const font = await document.embedFont(StandardFonts.Helvetica)
  const first = normalisePageNumberStart(options.startNumber)
  for (let index = 0; index < pages.length; index += 1) {
    if (signal?.aborted) throw new DOMException('Operation aborted.', 'AbortError')
    if (pageGetsNumber(index, options.skipFirst)) {
      const page = pages[index]
      const label = formatPdfPageNumber(index, pages.length, first, options.style, options.locale)
      const textWidth = font.widthOfTextAtSize(label, NUMBER_FONT_SIZE)
      const crop = page.getCropBox()
      const rotation = normalizePageRotation(page.getRotation().angle)
      const rotated = rotation === 90 || rotation === 270
      const visualWidth = rotated ? crop.height : crop.width
      const visualHeight = rotated ? crop.width : crop.height
      const placement = calculatePdfPageNumberPlacement(visualWidth, visualHeight, textWidth, NUMBER_FONT_SIZE, options.position)
      const point = visualPointToPdf(placement.x, placement.y, crop.width, crop.height, rotation)
      page.drawText(label, {
        x: crop.x + point.x,
        y: crop.y + point.y,
        size: NUMBER_FONT_SIZE,
        font,
        color: rgb(.2, .2, .2),
        rotate: degrees(rotation),
      })
    }
    onProgress?.(index + 1, pages.length)
  }
  if (signal?.aborted) throw new DOMException('Operation aborted.', 'AbortError')
  return { data: await document.save({ useObjectStreams: true }), pageCount: pages.length }
}
