import fontkit from '@pdf-lib/fontkit'
import { PDFDocument } from 'pdf-lib'
import robotoRegularDataUrl from '../vendor/pdf-sign/Roboto-Regular.ttf?inline'
import { sanitizePdfaText } from './pdfa'

export interface OcrWordBox {
  text: string
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface OcrPdfPage {
  jpeg: Uint8Array
  /** Pixel size of the image that was recognised. */
  imageWidth: number
  imageHeight: number
  /** Output page size in PDF points. */
  pageWidth: number
  pageHeight: number
  words: OcrWordBox[]
}

interface LooseBlocks {
  paragraphs?: { lines?: { words?: { text?: string; bbox?: { x0: number; y0: number; x1: number; y1: number } }[] }[] }[]
}

/** Collects word boxes from Tesseract's block → paragraph → line → word output. */
export function flattenOcrWords(blocks: readonly LooseBlocks[] | null | undefined): OcrWordBox[] {
  const words: OcrWordBox[] = []
  for (const block of blocks ?? []) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const line of paragraph.lines ?? []) {
        for (const word of line.words ?? []) {
          const box = word.bbox
          if (!word.text?.trim() || !box) continue
          if (![box.x0, box.y0, box.x1, box.y1].every(Number.isFinite) || box.x1 <= box.x0 || box.y1 <= box.y0) continue
          words.push({ text: word.text.trim(), x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1 })
        }
      }
    }
  }
  return words
}

export interface OcrWordPlacement {
  x: number
  y: number
  size: number
}

/**
 * Maps a word box (top-left pixel origin) to PDF text placement. The font size
 * makes the text as wide as the box, limited to 1.5× the box height so that
 * short words do not become huge.
 */
export function placeOcrWord(
  word: OcrWordBox,
  page: Pick<OcrPdfPage, 'imageWidth' | 'imageHeight' | 'pageWidth' | 'pageHeight'>,
  widthAtSizeOne: number,
): OcrWordPlacement {
  const scaleX = page.pageWidth / page.imageWidth
  const scaleY = page.pageHeight / page.imageHeight
  const boxWidth = (word.x1 - word.x0) * scaleX
  const boxHeight = (word.y1 - word.y0) * scaleY
  const fitted = widthAtSizeOne > 0 ? boxWidth / widthAtSizeOne : boxHeight
  const size = Math.max(1, Math.min(fitted, boxHeight * 1.5))
  return {
    x: word.x0 * scaleX,
    y: page.pageHeight - word.y1 * scaleY + boxHeight * .2,
    size,
  }
}

function fontBytes(): Uint8Array {
  const match = /^data:[^,]*;base64,([A-Za-z0-9+/=]+)$/u.exec(robotoRegularDataUrl)
  if (!match) throw new Error('Embedded font missing.')
  const binary = atob(match[1])
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/** Builds a PDF with the page image and an invisible (opacity 0) text layer for search and copy. */
export async function buildSearchablePdf(pages: readonly OcrPdfPage[]): Promise<Uint8Array> {
  const document = await PDFDocument.create()
  document.registerFontkit(fontkit)
  const font = await document.embedFont(fontBytes(), { subset: true })
  const supported = new Set(font.getCharacterSet())
  const supports = (codePoint: number): boolean => supported.has(codePoint)
  for (const source of pages) {
    const page = document.addPage([source.pageWidth, source.pageHeight])
    const image = await document.embedJpg(source.jpeg)
    page.drawImage(image, { x: 0, y: 0, width: source.pageWidth, height: source.pageHeight })
    for (const word of source.words) {
      const text = sanitizePdfaText(word.text, supports)
      if (!text) continue
      const placement = placeOcrWord(word, source, font.widthOfTextAtSize(text, 1))
      page.drawText(text, { x: placement.x, y: placement.y, size: placement.size, font, opacity: 0 })
    }
  }
  return document.save()
}
