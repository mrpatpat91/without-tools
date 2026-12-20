import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import type { PDFFont, PDFPage } from 'pdf-lib'
import type { Locale } from '../types'
import {
  AI_CONTEXT_TEXT,
  aiLabelAssessmentOutcome,
  aiLabelAssessmentQuestions,
  aiLabelDisclaimer,
  aiLabelLegalStatus,
  aiLabelRecommendation,
  type AiLabelAssessmentAnswers,
  type AiLabelAssessmentLevel,
} from './ai-label-assessment'

const A4: [number, number] = [595.28, 841.89]
const MARGIN = 48
const FOOTER_LIMIT = A4[1] - 48
const INK = rgb(0, 0, 0)
const DIM = rgb(115 / 255, 115 / 255, 115 / 255)
const HAIR = rgb(232 / 255, 232 / 255, 232 / 255)

export interface AiLabelProtocolFile {
  sourceName: string
  outputName: string
}

export interface AiLabelProtocolData {
  locale: Locale
  createdAt: Date
  answers: AiLabelAssessmentAnswers
  level: AiLabelAssessmentLevel
  metadataTypeLabel: string
  metadataTypeUri: string
  contextTextProvided: boolean
  visibleLabelApplied: boolean
  visibleLabelDetails: string
  files: AiLabelProtocolFile[]
}

interface ProtocolCopy {
  title: string
  continuation: string
  date: string
  legalStatus: string
  assessment: string
  answers: string
  marking: string
  files: string
  liability: string
  metadata: string
  contextText: string
  visibleLabel: string
  recommended: string
  applied: string
  yes: string
  no: string
  source: string
  output: string
  page: string
}

export async function createAiLabelProtocolPdf(data: AiLabelProtocolData): Promise<Uint8Array> {
  if (!Number.isFinite(data.createdAt.getTime())) throw new RangeError('Protocol date is invalid.')
  if (!data.files.length) throw new RangeError('Protocol requires at least one file.')

  const document = await PDFDocument.create()
  const regular = await document.embedFont(StandardFonts.Helvetica)
  const bold = await document.embedFont(StandardFonts.HelveticaBold)
  const copy = protocolCopy(data.locale)
  const renderer = new AiLabelProtocolRenderer(document, regular, bold, copy)
  const recommendation = aiLabelRecommendation(data.level)

  document.setTitle(copy.title)
  document.setSubject(data.locale === 'en' ? 'Processing record of an AI labelling self-assessment' : 'Verarbeitungsprotokoll einer KI-Kennzeichnungs-Selbsteinschätzung')
  document.setCreator('WITHOUT.')
  document.setProducer('WITHOUT.')
  document.setLanguage(data.locale)
  document.setCreationDate(data.createdAt)
  document.setModificationDate(data.createdAt)

  renderer.drawTitle(copy.title)
  renderer.drawMeta(copy.date, protocolDate(data.createdAt, data.locale))
  renderer.drawMeta(copy.legalStatus, aiLabelLegalStatus(data.locale))
  renderer.drawSection(copy.assessment)
  renderer.drawParagraph(aiLabelAssessmentOutcome(data.level, data.locale), true)

  renderer.drawSection(copy.answers)
  for (const entry of aiLabelAssessmentQuestions(data.answers, data.locale)) {
    renderer.drawQuestion(entry.question, entry.answer)
  }

  renderer.drawSection(copy.marking)
  renderer.drawKeyValue(copy.metadata, `${data.metadataTypeLabel} - ${data.metadataTypeUri}`)
  renderer.drawKeyValue(copy.contextText, data.contextTextProvided ? copy.yes : copy.no)
  if (data.contextTextProvided) {
    renderer.drawParagraph(`DE: ${AI_CONTEXT_TEXT.de}`)
    renderer.drawParagraph(`EN: ${AI_CONTEXT_TEXT.en}`)
  }
  renderer.drawKeyValue(copy.visibleLabel, data.visibleLabelApplied ? copy.yes : copy.no)
  renderer.drawKeyValue(copy.recommended, recommendation.visibleLabel ? copy.yes : copy.no)
  renderer.drawKeyValue(copy.applied, data.visibleLabelDetails)

  renderer.drawSection(copy.files)
  data.files.forEach((file, index) => {
    renderer.drawFile(index + 1, copy.source, file.sourceName, copy.output, file.outputName)
  })

  renderer.drawSection(copy.liability)
  renderer.drawParagraph(aiLabelDisclaimer(data.locale))
  renderer.drawFooters()

  return document.save({ addDefaultPage: false, useObjectStreams: false })
}

class AiLabelProtocolRenderer {
  private readonly document: PDFDocument
  private readonly regular: PDFFont
  private readonly bold: PDFFont
  private readonly copy: ProtocolCopy
  private page: PDFPage
  private y = MARGIN

  constructor(
    document: PDFDocument,
    regular: PDFFont,
    bold: PDFFont,
    copy: ProtocolCopy,
  ) {
    this.document = document
    this.regular = regular
    this.bold = bold
    this.copy = copy
    this.page = document.addPage(A4)
  }

  drawTitle(title: string): void {
    this.drawText(title, MARGIN, this.y, 21, this.bold, INK)
    this.y += 35
    this.drawRule()
    this.y += 18
  }

  drawMeta(label: string, value: string): void {
    this.ensureSpace(28)
    this.drawText(label.toUpperCase(), MARGIN, this.y, 7.5, this.bold, DIM)
    this.y += 11
    this.drawParagraph(value, false, 8.8, 12)
    this.y += 2
  }

  drawSection(title: string): void {
    this.ensureSpace(38)
    this.y += 7
    this.drawText(title.toUpperCase(), MARGIN, this.y, 8.4, this.bold, INK)
    this.y += 14
    this.drawRule(HAIR)
    this.y += 9
  }

  drawParagraph(text: string, bold = false, size = 9.4, leading = 13.5): void {
    const font = bold ? this.bold : this.regular
    for (const line of wrapPdfText(font, text, size, A4[0] - MARGIN * 2)) {
      this.ensureSpace(leading)
      this.drawText(line, MARGIN, this.y, size, font, INK)
      this.y += leading
    }
    this.y += 4
  }

  drawQuestion(question: string, answer: string): void {
    this.ensureSpace(36)
    this.drawParagraph(question, true, 9.2, 13)
    this.drawParagraph(answer, false, 9.4, 13.5)
    this.y += 2
  }

  drawKeyValue(label: string, value: string): void {
    this.ensureSpace(34)
    this.drawParagraph(label, true, 8.5, 12)
    this.drawParagraph(value, false, 9.2, 13)
  }

  drawFile(index: number, sourceLabel: string, source: string, outputLabel: string, output: string): void {
    this.ensureSpace(49)
    this.drawParagraph(`${index}. ${sourceLabel}: ${source}`, true, 8.8, 12.5)
    this.drawParagraph(`${outputLabel}: ${output}`, false, 8.8, 12.5)
    this.y += 3
  }

  drawFooters(): void {
    const pages = this.document.getPages()
    pages.forEach((page, index) => {
      page.drawLine({ start: { x: MARGIN, y: 27 }, end: { x: A4[0] - MARGIN, y: 27 }, thickness: 0.4, color: HAIR })
      const left = safePdfText(this.regular, 'WITHOUT. - Selbsteinschätzung')
      page.drawText(left, { x: MARGIN, y: 12, size: 7.3, font: this.regular, color: DIM })
      const pageLabel = safePdfText(this.regular, `${this.copy.page} ${index + 1} / ${pages.length}`)
      const width = this.regular.widthOfTextAtSize(pageLabel, 7.3)
      page.drawText(pageLabel, { x: A4[0] - MARGIN - width, y: 12, size: 7.3, font: this.regular, color: DIM })
    })
  }

  private ensureSpace(height: number): void {
    if (this.y + height <= FOOTER_LIMIT) return
    this.page = this.document.addPage(A4)
    this.y = MARGIN
    this.drawText(this.copy.continuation, MARGIN, this.y, 8.5, this.regular, DIM)
    this.y += 17
    this.drawRule(HAIR)
    this.y += 18
  }

  private drawText(text: string, x: number, top: number, size: number, font: PDFFont, color: ReturnType<typeof rgb>): void {
    const safe = safePdfText(font, text)
    if (!safe) return
    this.page.drawText(safe, { x, y: A4[1] - top - size, size, font, color })
  }

  private drawRule(color = INK): void {
    this.page.drawLine({
      start: { x: MARGIN, y: A4[1] - this.y },
      end: { x: A4[0] - MARGIN, y: A4[1] - this.y },
      thickness: color === INK ? 0.7 : 0.4,
      color,
    })
  }
}

function protocolCopy(locale: Locale): ProtocolCopy {
  return locale === 'en' ? {
    title: 'Processing record of self-assessment',
    continuation: 'Processing record of self-assessment - continued',
    date: 'Date',
    legalStatus: 'Legal information status',
    assessment: 'Calculated self-assessment',
    answers: 'User answers',
    marking: 'Technical marking applied',
    files: 'File names',
    liability: 'Important notice',
    metadata: 'IPTC DigitalSourceType written to every JPG result',
    contextText: 'Bilingual contextual wording provided',
    visibleLabel: 'Visible label embedded',
    recommended: 'Visible-label recommendation from the self-assessment',
    applied: 'Visible-label settings actually used',
    yes: 'Yes',
    no: 'No',
    source: 'Source',
    output: 'Output',
    page: 'Page',
  } : {
    title: 'Verarbeitungsprotokoll zur Selbsteinschätzung',
    continuation: 'Verarbeitungsprotokoll zur Selbsteinschätzung - Fortsetzung',
    date: 'Datum',
    legalStatus: 'Rechtsstand der Hinweise',
    assessment: 'Rechnerische Selbsteinschätzung',
    answers: 'Angaben des Anwenders',
    marking: 'Technisch angewendete Markierung',
    files: 'Dateinamen',
    liability: 'Wichtiger Hinweis',
    metadata: 'IPTC DigitalSourceType in jedes JPG-Ergebnis geschrieben',
    contextText: 'Zweisprachigen Umfeld-Text bereitgestellt',
    visibleLabel: 'Sichtbares Label eingebrannt',
    recommended: 'Empfehlung der Selbsteinschätzung für ein sichtbares Label',
    applied: 'Tatsächlich verwendete Einstellungen des sichtbaren Labels',
    yes: 'Ja',
    no: 'Nein',
    source: 'Quelle',
    output: 'Ausgabe',
    page: 'Seite',
  }
}

function protocolDate(date: Date, locale: Locale): string {
  const local = new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'de-DE', {
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(date)
  return `${local} (${date.toISOString()})`
}

function wrapPdfText(font: PDFFont, input: string, size: number, maxWidth: number): string[] {
  const safeInput = safePdfText(font, input).replace(/\r/g, '')
  const output: string[] = []
  for (const paragraph of safeInput.split('\n')) {
    const words = paragraph.trim().split(/\s+/).filter(Boolean)
    if (!words.length) {
      if (output.length && output[output.length - 1] !== '') output.push('')
      continue
    }
    let line = ''
    for (const word of words.flatMap((entry) => splitWideWord(font, entry, size, maxWidth))) {
      const candidate = line ? `${line} ${word}` : word
      if (!line || font.widthOfTextAtSize(candidate, size) <= maxWidth) line = candidate
      else {
        output.push(line)
        line = word
      }
    }
    if (line) output.push(line)
  }
  return output
}

function splitWideWord(font: PDFFont, word: string, size: number, maxWidth: number): string[] {
  if (font.widthOfTextAtSize(word, size) <= maxWidth) return [word]
  const parts: string[] = []
  let part = ''
  for (const character of word) {
    const candidate = part + character
    if (part && font.widthOfTextAtSize(candidate, size) > maxWidth) {
      parts.push(part)
      part = character
    } else part = candidate
  }
  if (part) parts.push(part)
  return parts
}

function safePdfText(font: PDFFont, input: string): string {
  let output = ''
  for (const character of input.normalize('NFC')) {
    if (character === '\n' || character === '\r' || character === '\t') {
      output += character === '\t' ? ' ' : character
      continue
    }
    try {
      font.encodeText(character)
      output += character
    } catch {
      const codePoint = character.codePointAt(0)?.toString(16).toUpperCase().padStart(4, '0') ?? 'FFFD'
      output += `[U+${codePoint}]`
    }
  }
  return output
}
