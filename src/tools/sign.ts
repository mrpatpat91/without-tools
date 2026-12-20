import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { canvasBlob, decodeImage, releaseCanvas } from '../utils/image'
import type { DecodedImage } from '../utils/image'
import { clearResultDownloads, clearResults, createResultDownload, fmtKB, renderFileList, renderResults, replaceExtension } from '../utils/files'
import { pdfBlob } from '../utils/pdf'
import {
  detectSignatureRasterKind,
  findVisibleAlphaBounds,
  removeSignatureBackground,
} from '../utils/signature-image'
import type { SignatureImageBounds } from '../utils/signature-image'
import {
  clampSignatureRect,
  moveSignatureRect,
  resizeSignatureRect,
  signatureRectFromLegacy,
} from '../utils/signature-placement'
import type { NormalizedSignatureRect, SignaturePosition } from '../utils/signature-placement'
import {
  fitPdfSignTextOverlay,
  drawPdfSignTextGlyphPaths,
  formatPdfSignLocalDate,
  MAX_PDF_SIGN_FONT_SIZE_NORM,
  MIN_PDF_SIGN_FONT_SIZE_NORM,
  normalizePdfSignText,
  pdfSignFontArrayBuffer,
  pdfSignFontMetrics,
  PdfSignTextFitError,
  PDF_SIGN_PREVIEW_FONT_FAMILY,
} from '../utils/pdf-sign-text'
import type { PdfSignTextKind, PdfSignTextOverlay, PdfSignTextMetrics, PdfSignVisiblePageSize } from '../utils/pdf-sign-text'
import { signPdfInWorker } from '../utils/pdf-sign-worker'
import { loadPdf, renderPdfPage } from '../utils/pdfjs'

const MAX_SIGNATURE_EDGE = 2_048
const MAX_SIGNATURE_WORK_PIXELS = 4_000_000
const SIGNATURE_ACCEPT = 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp'
const SIGN_FILE_ACCEPT = `${SIGNATURE_ACCEPT},application/pdf,.pdf`

type SignatureSource = 'draw' | 'file'
type SignatureImageErrorCode = 'unsupported' | 'no-signature' | 'decode'

interface PreparedSignature {
  blob: Blob
  backgroundRemoved: boolean
  aspectRatio: number
}

const DEFAULT_SIGNATURE_ASPECT = 3
const DEFAULT_TEXT_SIZE_NORM = .028

class SignatureImageError extends Error {
  readonly code: SignatureImageErrorCode

  constructor(code: SignatureImageErrorCode) {
    super(code)
    this.name = 'SignatureImageError'
    this.code = code
  }
}

export function mount({ root, locale, params }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    source: 'Signature source',
    draw: 'Draw',
    file: 'Load image',
    drawHelp: 'Draw with a finger, stylus or mouse.',
    drawLabel: 'Draw signature',
    clear: 'Clear drawing',
    chooseImage: 'Choose signature image',
    imageDrop: 'PNG, JPG or WebP · source image up to 150 MiB · prepared signature up to 20 MiB',
    preview: 'Isolated signature preview',
    removeImage: 'Remove image',
    savePng: 'Save as PNG',
    preparing: 'Isolating the signature locally …',
    removed: 'White background removed. The signature is ready.',
    preserved: 'Transparent background preserved. The signature is ready.',
    unsupported: 'Choose a valid PNG, JPG or WebP file.',
    noSignature: 'No visible signature was found in the image.',
    imageFailed: 'The signature image could not be read locally. This device may not have enough free memory.',
    pdfSection: 'PDF',
    choosePdf: 'Choose PDF',
    pdfDrop: 'The signature will be inserted · PDF up to 150 MiB',
    details: 'Optional details',
    date: 'Date',
    location: 'Location',
    addDate: 'Add date',
    addLocation: 'Add location',
    dateHint: 'Editable; prefilled from this device’s local date.',
    locationHint: 'Optional; no location is detected.',
    textSize: 'Text size',
    editSignature: 'Signature',
    editDate: 'Date text',
    editLocation: 'Location text',
    textInvalid: 'Date and location must each be one supported line of up to 120 characters. Emoji and unsupported scripts cannot be embedded in this PDF font.',
    textCannotFit: 'This text does not fit on the visible PDF page at the minimum readable size. Shorten it.',
    textFontFailed: 'The local PDF text font could not be prepared. Date and location stay disabled; signature-only export is still available.',
    textPlacement: 'Text placement',
    page: 'Page',
    position: 'Starting position',
    size: 'Signature size',
    bottomRight: 'bottom right',
    bottomLeft: 'bottom left',
    bottomCenter: 'bottom center',
    placement: 'Place signature',
    placementHelp: 'Select the signature, date or location, then drag it. Use its handle or size control to scale it. Arrow keys move; Shift moves faster; +/− scales.',
    placementLabel: 'Signature placement',
    resize: 'Resize signature',
    resetPlacement: 'Reset placement',
    selectedPagePreview: 'Selected PDF page preview',
    loadingPreview: 'Preparing selected page locally …',
    previewFailed: 'The selected PDF page could not be shown.',
    insert: 'Insert into PDF',
    missing: 'Choose or draw a signature first.',
    invalidSize: 'Enter a positive signature width.',
    pdfFailed: 'The PDF could not be signed.',
    pageResult: 'Page',
    canvasFailed: 'The signature area could not be created.',
    filePicker: 'Choose a signature image or PDF',
  } : {
    source: 'Unterschrift',
    draw: 'Zeichnen',
    file: 'Bild laden',
    drawHelp: 'Mit Finger, Stift oder Maus zeichnen.',
    drawLabel: 'Unterschrift zeichnen',
    clear: 'Zeichnung löschen',
    chooseImage: 'Unterschrift als Bild auswählen',
    imageDrop: 'PNG, JPG oder WebP · Quellbild bis 150 MiB · vorbereitete Unterschrift bis 20 MiB',
    preview: 'Freigestellte Vorschau der Unterschrift',
    removeImage: 'Bild entfernen',
    savePng: 'Als PNG sichern',
    preparing: 'Unterschrift wird lokal freigestellt …',
    removed: 'Weißer Hintergrund entfernt. Die Unterschrift ist bereit.',
    preserved: 'Transparenter Hintergrund erhalten. Die Unterschrift ist bereit.',
    unsupported: 'Bitte eine gültige PNG-, JPG- oder WebP-Datei wählen.',
    noSignature: 'Im Bild wurde keine sichtbare Unterschrift gefunden.',
    imageFailed: 'Das Unterschriftenbild konnte lokal nicht gelesen werden. Möglicherweise reicht der freie Speicher dieses Geräts nicht aus.',
    pdfSection: 'PDF',
    choosePdf: 'PDF auswählen',
    pdfDrop: 'Unterschrift wird eingefügt · PDF bis 150 MiB',
    details: 'Optionale Angaben',
    date: 'Datum',
    location: 'Ort',
    addDate: 'Datum hinzufügen',
    addLocation: 'Ort hinzufügen',
    dateHint: 'Editierbar; mit dem lokalen Datum dieses Geräts vorbelegt.',
    locationHint: 'Optional; der Ort wird nicht automatisch ermittelt.',
    textSize: 'Textgröße',
    editSignature: 'Unterschrift',
    editDate: 'Datumstext',
    editLocation: 'Ortstext',
    textInvalid: 'Datum und Ort müssen jeweils aus einer unterstützten Zeile mit höchstens 120 Zeichen bestehen. Emoji und nicht unterstützte Schriften lassen sich mit dieser PDF-Schrift nicht einbetten.',
    textCannotFit: 'Dieser Text passt in der kleinsten lesbaren Größe nicht auf die sichtbare PDF-Seite. Bitte kürzen.',
    textFontFailed: 'Die lokale PDF-Textschrift konnte nicht vorbereitet werden. Datum und Ort bleiben deaktiviert; der Export nur mit Unterschrift ist weiterhin verfügbar.',
    textPlacement: 'Textposition',
    page: 'Seite',
    position: 'Startposition',
    size: 'Signaturgröße',
    bottomRight: 'unten rechts',
    bottomLeft: 'unten links',
    bottomCenter: 'unten mittig',
    placement: 'Unterschrift platzieren',
    placementHelp: 'Unterschrift, Datum oder Ort auswählen und ziehen. Zum Skalieren den Griff oder die Größensteuerung nutzen. Pfeiltasten verschieben; Umschalt verschiebt schneller; +/− skaliert.',
    placementLabel: 'Position der Unterschrift',
    resize: 'Unterschrift skalieren',
    resetPlacement: 'Position zurücksetzen',
    selectedPagePreview: 'Vorschau der gewählten PDF-Seite',
    loadingPreview: 'Gewählte Seite wird lokal vorbereitet …',
    previewFailed: 'Die gewählte PDF-Seite konnte nicht angezeigt werden.',
    insert: 'In PDF einfügen',
    missing: 'Bitte zuerst eine Unterschrift zeichnen oder als Bild laden.',
    invalidSize: 'Bitte eine positive Signaturbreite eingeben.',
    pdfFailed: 'PDF konnte nicht signiert werden.',
    pageResult: 'Seite',
    canvasFailed: 'Signaturfläche konnte nicht angelegt werden.',
    filePicker: 'Unterschriftenbild oder PDF auswählen',
  }

  setTrustedMarkup(root, `
    <fieldset class="sign-source">
      <legend>${copy.source}</legend>
      <div class="sign-source-switch">
        <input class="visually-hidden" id="sign-source-draw" name="sign-source" type="radio" value="draw"${params.source === 'file' ? '' : ' checked'}>
        <label class="btn ghost small" for="sign-source-draw">${copy.draw}</label>
        <input class="visually-hidden" id="sign-source-file" name="sign-source" type="radio" value="file"${params.source === 'file' ? ' checked' : ''}>
        <label class="btn ghost small" for="sign-source-file">${copy.file}</label>
      </div>
    </fieldset>
    <label class="visually-hidden" for="sign-file">${copy.filePicker}</label>
    <input class="visually-hidden" id="sign-file" type="file" accept="${SIGN_FILE_ACCEPT}">
    <section class="sign-panel" id="sign-draw-panel" aria-label="${copy.draw}"${params.source === 'file' ? ' hidden' : ''}>
      <p class="sign-help" id="sign-draw-help">${copy.drawHelp}</p>
      <canvas class="signature-pad" id="sign-pad" aria-label="${copy.drawLabel}" aria-describedby="sign-draw-help"></canvas>
      <div class="btn-row"><button class="btn ghost" id="sign-clear" type="button">${copy.clear}</button></div>
    </section>
    <section class="sign-panel" id="sign-file-panel" aria-label="${copy.file}"${params.source === 'file' ? '' : ' hidden'}>
      <button class="drop" id="sign-image-drop" type="button"><b>${copy.chooseImage}</b>${copy.imageDrop}</button>
      <div class="filelist" id="sign-image-list"></div>
      <div class="sign-preview-wrap" id="sign-preview-wrap" hidden>
        <div class="sign-preview-label">${copy.preview}</div>
        <canvas class="image-preview sign-file-preview" id="sign-file-preview" aria-label="${copy.preview}"></canvas>
      </div>
      <div class="btn-row sign-remove-row" id="sign-remove-row" hidden><button class="btn ghost" id="sign-remove-image" type="button">${copy.removeImage}</button></div>
    </section>
    <div class="btn-row" id="sign-png-row"></div>
    <div class="status" id="sign-source-status" role="status"></div>
    <h2 class="sign-section-title">${copy.pdfSection}</h2>
    <button class="drop" id="sign-pdf-pick" type="button"><b>${copy.choosePdf}</b>${copy.pdfDrop}</button>
    <fieldset class="sign-details">
      <legend>${copy.details}</legend>
      <label class="sign-detail-toggle"><input id="sign-date-enabled" type="checkbox"> ${copy.addDate}</label>
      <label class="lbl" for="sign-date">${copy.date}</label>
      <input id="sign-date" type="text" maxlength="120" value="${escapeAttribute(localDateLabel(locale))}" aria-describedby="sign-date-hint" disabled>
      <p class="sign-help" id="sign-date-hint">${copy.dateHint}</p>
      <label class="sign-detail-toggle"><input id="sign-location-enabled" type="checkbox"> ${copy.addLocation}</label>
      <label class="lbl" for="sign-location">${copy.location}</label>
      <input id="sign-location" type="text" maxlength="120" placeholder="${copy.location}" disabled>
      <p class="sign-help">${copy.locationHint}</p>
      <div class="sign-text-size-row">
        <label class="lbl" for="sign-text-size">${copy.textSize}</label>
        <input id="sign-text-size" type="range" min="0.5" max="20" step="0.1" value="2.8">
        <output id="sign-text-size-output" for="sign-text-size">2.8%</output>
      </div>
    </fieldset>
    <div class="row">
      <label class="lbl" for="sign-page">${copy.page}</label>
      <input id="sign-page" type="number" min="1" max="1000" value="1" inputmode="numeric">
      <label class="lbl" for="sign-position">${copy.position}</label>
      <select id="sign-position">
        <option value="br" selected>${copy.bottomRight}</option>
        <option value="bl">${copy.bottomLeft}</option>
        <option value="bc">${copy.bottomCenter}</option>
      </select>
      <label class="lbl" for="sign-size">${copy.size}</label>
      <input id="sign-size" type="range" min="0.1" max="100" step="0.1" value="25">
      <output id="sign-size-output" for="sign-size">25%</output>
    </div>
    <div class="filelist" id="sign-list"></div>
    <section class="sign-placement" id="sign-placement" hidden aria-labelledby="sign-placement-title">
      <h3 id="sign-placement-title">${copy.placement}</h3>
      <p class="sign-help" id="sign-placement-help">${copy.placementHelp}</p>
      <div class="sign-layer-switch" role="group" aria-label="${copy.placement}">
        <button class="btn ghost small" id="sign-select-signature" type="button" aria-pressed="true">${copy.editSignature}</button>
        <button class="btn ghost small" id="sign-select-date" type="button" aria-pressed="false">${copy.editDate}</button>
        <button class="btn ghost small" id="sign-select-location" type="button" aria-pressed="false" hidden>${copy.editLocation}</button>
      </div>
      <div class="sign-pdf-stage" id="sign-pdf-stage" aria-busy="false">
        <canvas class="sign-pdf-canvas" id="sign-pdf-canvas" aria-label="${copy.selectedPagePreview}"></canvas>
        <div class="sign-pdf-overlay" id="sign-pdf-overlay" role="group" aria-label="${copy.placementLabel}" aria-describedby="sign-placement-help" tabindex="0">
          <img id="sign-pdf-image" alt="" draggable="false">
          <span class="sign-pdf-resize" id="sign-pdf-resize" aria-hidden="true"></span>
        </div>
        <div class="sign-text-overlay" id="sign-date-overlay" role="group" aria-label="${copy.editDate}" aria-describedby="sign-placement-help" tabindex="-1">
          <canvas class="sign-text-value" id="sign-date-value" aria-hidden="true"></canvas>
          <span class="sign-pdf-resize sign-text-resize" id="sign-date-resize" aria-hidden="true"></span>
        </div>
        <div class="sign-text-overlay" id="sign-location-overlay" role="group" aria-label="${copy.editLocation}" aria-describedby="sign-placement-help" tabindex="-1" hidden>
          <canvas class="sign-text-value" id="sign-location-value" aria-hidden="true"></canvas>
          <span class="sign-pdf-resize sign-text-resize" id="sign-location-resize" aria-hidden="true"></span>
        </div>
      </div>
      <div class="btn-row"><button class="btn ghost small" id="sign-reset-placement" type="button">${copy.resetPlacement}</button></div>
    </section>
    <div class="btn-row"><button class="btn" id="sign-go" type="button" disabled>${copy.insert}</button></div>
    <div class="status" id="sign-status" role="status"></div>
    <div class="result" id="sign-result"></div>
  `)

  const drawRadio = required<HTMLInputElement>(root, '#sign-source-draw')
  const fileRadio = required<HTMLInputElement>(root, '#sign-source-file')
  const drawPanel = required<HTMLElement>(root, '#sign-draw-panel')
  const filePanel = required<HTMLElement>(root, '#sign-file-panel')
  const pad = required<HTMLCanvasElement>(root, '#sign-pad')
  const clearButton = required<HTMLButtonElement>(root, '#sign-clear')
  const fileInput = required<HTMLInputElement>(root, '#sign-file')
  const imageDrop = required<HTMLButtonElement>(root, '#sign-image-drop')
  const imageList = required<HTMLElement>(root, '#sign-image-list')
  const previewWrap = required<HTMLElement>(root, '#sign-preview-wrap')
  const preview = required<HTMLCanvasElement>(root, '#sign-file-preview')
  const removeImageRow = required<HTMLElement>(root, '#sign-remove-row')
  const removeImageButton = required<HTMLButtonElement>(root, '#sign-remove-image')
  const pngRow = required<HTMLElement>(root, '#sign-png-row')
  const sourceStatus = required<HTMLElement>(root, '#sign-source-status')
  const pdfPick = required<HTMLButtonElement>(root, '#sign-pdf-pick')
  const dateEnabled = required<HTMLInputElement>(root, '#sign-date-enabled')
  const locationEnabled = required<HTMLInputElement>(root, '#sign-location-enabled')
  const dateInput = required<HTMLInputElement>(root, '#sign-date')
  const locationInput = required<HTMLInputElement>(root, '#sign-location')
  const textSizeInput = required<HTMLInputElement>(root, '#sign-text-size')
  const textSizeOutput = required<HTMLOutputElement>(root, '#sign-text-size-output')
  const pageInput = required<HTMLInputElement>(root, '#sign-page')
  const position = required<HTMLSelectElement>(root, '#sign-position')
  const sizeInput = required<HTMLInputElement>(root, '#sign-size')
  const sizeOutput = required<HTMLOutputElement>(root, '#sign-size-output')
  const list = required<HTMLElement>(root, '#sign-list')
  const placementPanel = required<HTMLElement>(root, '#sign-placement')
  const pdfStage = required<HTMLElement>(root, '#sign-pdf-stage')
  const pdfCanvas = required<HTMLCanvasElement>(root, '#sign-pdf-canvas')
  const pdfOverlay = required<HTMLElement>(root, '#sign-pdf-overlay')
  const pdfImage = required<HTMLImageElement>(root, '#sign-pdf-image')
  const resizeHandle = required<HTMLElement>(root, '#sign-pdf-resize')
  const selectSignature = required<HTMLButtonElement>(root, '#sign-select-signature')
  const selectDate = required<HTMLButtonElement>(root, '#sign-select-date')
  const selectLocation = required<HTMLButtonElement>(root, '#sign-select-location')
  const dateOverlay = required<HTMLElement>(root, '#sign-date-overlay')
  const dateValue = required<HTMLCanvasElement>(root, '#sign-date-value')
  const dateResize = required<HTMLElement>(root, '#sign-date-resize')
  const locationOverlay = required<HTMLElement>(root, '#sign-location-overlay')
  const locationValue = required<HTMLCanvasElement>(root, '#sign-location-value')
  const locationResize = required<HTMLElement>(root, '#sign-location-resize')
  const resetPlacement = required<HTMLButtonElement>(root, '#sign-reset-placement')
  const saveButton = required<HTMLButtonElement>(root, '#sign-go')
  const status = required<HTMLElement>(root, '#sign-status')
  const result = required<HTMLElement>(root, '#sign-result')

  let source: SignatureSource = params.source === 'file' ? 'file' : 'draw'
  let drawn = false
  let uploadedSignature: Blob | null = null
  let pdfFile: File | null = null
  let pdfPreviewDocument: Awaited<ReturnType<typeof loadPdf>> | null = null
  let pdfPreviewOperation = 0
  let pdfPreviewRenderController: AbortController | null = null
  let pdfPreviewReady = false
  let previewDisplayAspect = 1
  let previewVisiblePage: PdfSignVisiblePageSize | null = null
  let signatureObjectUrl: string | null = null
  let placementSignatureOperation = 0
  let signatureAspect = DEFAULT_SIGNATURE_ASPECT
  let placement: NormalizedSignatureRect | null = null
  let selectedLayer: 'signature' | PdfSignTextKind = 'signature'
  let textPlacements: Record<PdfSignTextKind, PdfSignTextOverlay> = {
    date: { kind: 'date', text: dateInput.value, position: { x: .08, y: .72 }, fontSizeNorm: DEFAULT_TEXT_SIZE_NORM },
    location: { kind: 'location', text: '', position: { x: .08, y: .82 }, fontSizeNorm: DEFAULT_TEXT_SIZE_NORM },
  }
  const textFitInvalid: Record<PdfSignTextKind, boolean> = { date: false, location: false }
  let placementPointer: {
    id: number
    mode: 'move' | 'resize'
    layer: 'signature' | PdfSignTextKind
    x: number
    y: number
    signatureRect?: NormalizedSignatureRect
    textOverlay?: PdfSignTextOverlay
  } | null = null
  let lastPoint: { x: number; y: number } | null = null
  let sourceBusy = false
  let signingBusy = false
  let pendingFileKind: 'image' | 'pdf' = 'pdf'
  let sourceOperation = 0
  let signatureDownloadOperation = 0
  let signingController: AbortController | null = null
  let disposed = false
  let textPreviewFontReady = false
  let textPreviewFontFailed = false
  const textPreviewFont = new FontFace(PDF_SIGN_PREVIEW_FONT_FAMILY, pdfSignFontArrayBuffer(), {
    style: 'normal',
    weight: '400',
  })
  document.fonts.add(textPreviewFont)
  const dpr = Math.min(window.devicePixelRatio || 1, 3)

  void textPreviewFont.load().then(() => {
    if (disposed) {
      document.fonts.delete(textPreviewFont)
      return
    }
    if (textPreviewFont.status !== 'loaded'
      || !document.fonts.check(`16px "${PDF_SIGN_PREVIEW_FONT_FAMILY}"`, 'Köln 12.08.2026')) {
      throw new Error('The exact local PDF signing font did not activate.')
    }
    textPreviewFontReady = true
    updateControls()
  }).catch((error) => {
    console.error('Local PDF signing preview font failed.', error)
    if (disposed) return
    textPreviewFontFailed = true
    dateInput.setCustomValidity(copy.textFontFailed)
    locationInput.setCustomValidity(copy.textFontFailed)
    setStatus(status, english ? `Error: ${copy.textFontFailed}` : `Fehler: ${copy.textFontFailed}`, true)
    updateControls()
  })

  const sizePad = (): void => {
    const width = pad.getBoundingClientRect().width
    pad.width = Math.max(1, Math.round(width * dpr))
    pad.height = Math.round(220 * dpr)
    const context = pad.getContext('2d')
    if (!context) throw new Error(copy.canvasFailed)
    context.scale(dpr, dpr)
    context.lineWidth = 2.4
    context.lineCap = 'round'
    context.lineJoin = 'round'
    context.strokeStyle = '#000'
  }
  const drawFrame = requestAnimationFrame(() => {
    if (!disposed) sizePad()
  })

  const point = (event: PointerEvent): { x: number; y: number } => {
    const rect = pad.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  pad.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || sourceBusy || signingBusy) return
    event.preventDefault()
    clearSignatureDownload()
    pad.setPointerCapture(event.pointerId)
    lastPoint = point(event)
  })
  pad.addEventListener('pointermove', (event) => {
    if (!lastPoint || !event.isPrimary || sourceBusy || signingBusy) return
    event.preventDefault()
    const next = point(event)
    const context = pad.getContext('2d')
    if (!context) return
    context.beginPath()
    context.moveTo(lastPoint.x, lastPoint.y)
    context.lineTo(next.x, next.y)
    context.stroke()
    lastPoint = next
    drawn = true
    updateControls()
  })
  const stopDrawing = (): void => {
    const changed = lastPoint !== null
    lastPoint = null
    if (changed) {
      void updateSignatureDownload()
      void refreshPlacementSignature()
    }
  }
  pad.addEventListener('pointerup', stopDrawing)
  pad.addEventListener('pointercancel', stopDrawing)
  pad.addEventListener('lostpointercapture', stopDrawing)

  drawRadio.addEventListener('change', () => {
    if (drawRadio.checked) setSource('draw')
  })
  fileRadio.addEventListener('change', () => {
    if (fileRadio.checked) setSource('file')
  })

  function setSource(next: SignatureSource): void {
    source = next
    drawPanel.hidden = source !== 'draw'
    filePanel.hidden = source !== 'file'
    clearResults(result)
    setStatus(status, '')
    setStatus(sourceStatus, '')
    updateControls()
    void updateSignatureDownload()
    void refreshPlacementSignature()
  }

  clearButton.addEventListener('click', () => {
    sizePad()
    drawn = false
    clearPlacementSignature()
    clearSignatureDownload()
    clearResults(result)
    setStatus(status, '')
    setStatus(sourceStatus, '')
    updateControls()
  })

  imageDrop.addEventListener('click', () => {
    pendingFileKind = 'image'
    fileInput.click()
  })
  pdfPick.addEventListener('click', () => {
    pendingFileKind = 'pdf'
    fileInput.click()
  })
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0]
    fileInput.value = ''
    if (!file) return
    if (pendingFileKind === 'image') void selectSignatureFile(file)
    else selectPdfFile(file)
  })
  imageDrop.addEventListener('dragenter', markImageDrag)
  imageDrop.addEventListener('dragover', markImageDrag)
  imageDrop.addEventListener('dragleave', () => imageDrop.classList.remove('hover'))
  imageDrop.addEventListener('drop', (event) => {
    event.preventDefault()
    imageDrop.classList.remove('hover')
    if (sourceBusy || signingBusy) return
    const file = event.dataTransfer?.files[0]
    if (file) void selectSignatureFile(file)
  })

  function markImageDrag(event: DragEvent): void {
    event.preventDefault()
    if (!sourceBusy && !signingBusy) {
      imageDrop.classList.add('hover')
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    }
  }

  async function selectSignatureFile(file: File): Promise<void> {
    const operation = ++sourceOperation
    fileRadio.checked = true
    setSource('file')
    sourceBusy = true
    uploadedSignature = null
    clearSignatureDownload()
    clearUploadedPreview()
    renderFileList(imageList, [file])
    removeImageRow.hidden = true
    setStatus(sourceStatus, copy.preparing)
    updateControls()

    try {
      const prepared = await prepareSignatureImage(file, preview)
      if (disposed || operation !== sourceOperation) return
      uploadedSignature = prepared.blob
      signatureAspect = prepared.aspectRatio
      previewWrap.hidden = false
      removeImageRow.hidden = false
      setStatus(sourceStatus, prepared.backgroundRemoved ? copy.removed : copy.preserved)
    } catch (error) {
      if (disposed || operation !== sourceOperation) return
      uploadedSignature = null
      renderFileList(imageList, [])
      clearUploadedPreview()
      setStatus(sourceStatus, signatureImageErrorMessage(error, copy), true)
    } finally {
      if (!disposed && operation === sourceOperation) {
        sourceBusy = false
        updateControls()
        void updateSignatureDownload()
        void refreshPlacementSignature(true)
      }
    }
  }

  removeImageButton.addEventListener('click', () => {
    sourceOperation += 1
    sourceBusy = false
    uploadedSignature = null
    clearPlacementSignature()
    clearSignatureDownload()
    renderFileList(imageList, [])
    clearUploadedPreview()
    removeImageRow.hidden = true
    setStatus(sourceStatus, '')
    clearResults(result)
    setStatus(status, '')
    updateControls()
  })

  function clearUploadedPreview(): void {
    previewWrap.hidden = true
    releaseCanvas(preview)
  }

  function initialPlacement(): NormalizedSignatureRect {
    const legacyPosition = position.value as SignaturePosition
    const legacySize = Number(sizeInput.value)
    return signatureRectFromLegacy(
      legacyPosition === 'bl' || legacyPosition === 'bc' ? legacyPosition : 'br',
      Number.isFinite(legacySize) && legacySize > 0 ? legacySize : 25,
      placementAspect(),
    )
  }

  function placementAspect(): number {
    return signatureAspect / previewDisplayAspect
  }

  function renderPlacement(): void {
    if (!placement) return
    const rect = clampSignatureRect(placement, placementAspect())
    placement = rect
    pdfOverlay.style.setProperty('--sign-left', `${rect.x * 100}%`)
    pdfOverlay.style.setProperty('--sign-top', `${rect.y * 100}%`)
    pdfOverlay.style.setProperty('--sign-width', `${rect.width * 100}%`)
    pdfOverlay.style.setProperty('--sign-aspect', String(signatureAspect))
    const widthPercent = Math.max(.1, Math.min(100, rect.width * 100))
    sizeInput.value = widthPercent.toFixed(1)
    sizeOutput.value = `${Number(sizeInput.value).toFixed(1).replace(/\.0$/, '')}%`
    sizeInput.setAttribute('aria-valuetext', sizeOutput.value)
    pdfOverlay.dataset.selected = String(selectedLayer === 'signature')
    renderTextPlacements()
  }

  function textValue(kind: PdfSignTextKind): string | null {
    const enabled = kind === 'date' ? dateEnabled.checked : locationEnabled.checked
    return enabled ? normalizePdfSignText(kind === 'date' ? dateInput.value : locationInput.value) : null
  }

  function setTextFitValidity(kind: PdfSignTextKind, invalid: boolean): void {
    const input = kind === 'date' ? dateInput : locationInput
    textFitInvalid[kind] = invalid
    if (invalid) input.setCustomValidity(copy.textCannotFit)
    else if (input.validationMessage === copy.textCannotFit) input.setCustomValidity('')
  }

  function fitTextOverlay(kind: PdfSignTextKind, overlay: PdfSignTextOverlay, metrics: PdfSignTextMetrics): PdfSignTextOverlay | null {
    if (!previewVisiblePage) {
      setTextFitValidity(kind, false)
      return overlay
    }
    try {
      const fitted = fitPdfSignTextOverlay(overlay, previewVisiblePage, metrics)
      setTextFitValidity(kind, false)
      return fitted
    } catch (error) {
      if (!(error instanceof PdfSignTextFitError)) throw error
      setTextFitValidity(kind, true)
      return null
    }
  }

  function drawTextPreview(canvas: HTMLCanvasElement, text: string, metrics: PdfSignTextMetrics, fontSize: number): void {
    const width = metrics.widthAtSizeOne * fontSize
    const height = metrics.heightAtSizeOne * fontSize
    canvas.width = Math.max(1, Math.ceil(width * dpr))
    canvas.height = Math.max(1, Math.ceil(height * dpr))
    const originX = -metrics.inkMinXAtSizeOne * fontSize
    const baseline = metrics.inkMaxYAtSizeOne * fontSize
    canvas.dataset.originX = String(originX)
    canvas.dataset.baseline = String(baseline)
    const context = canvas.getContext('2d')
    if (!context) throw new Error(copy.canvasFailed)
    context.setTransform(dpr, 0, 0, dpr, 0, 0)
    context.clearRect(0, 0, width, height)
    context.fillStyle = '#000'
    context.font = `400 ${fontSize}px "${PDF_SIGN_PREVIEW_FONT_FAMILY}"`
    context.textAlign = 'left'
    context.textBaseline = 'alphabetic'
    context.fontKerning = 'none'
    drawPdfSignTextGlyphPaths(context, text, fontSize, originX, baseline)
  }

  function renderTextPlacements(): boolean {
    for (const kind of ['date', 'location'] as const) {
      const element = kind === 'date' ? dateOverlay : locationOverlay
      const button = kind === 'date' ? selectDate : selectLocation
      const value = kind === 'date' ? dateValue : locationValue
      const text = textValue(kind)
      const metrics = text ? pdfSignFontMetrics(text) : null
      const visible = Boolean(text && metrics && previewVisiblePage)
      element.hidden = !visible
      button.hidden = !visible
      element.dataset.selected = 'false'
      element.tabIndex = -1
      if (!text || !visible || !metrics) {
        if (!text || !metrics) setTextFitValidity(kind, false)
        if (selectedLayer === kind) selectedLayer = 'signature'
        continue
      }
      const next = fitTextOverlay(kind, { ...textPlacements[kind], text }, metrics)
      if (!next) {
        element.hidden = true
        button.hidden = true
        if (selectedLayer === kind) selectedLayer = 'signature'
        continue
      }
      textPlacements[kind] = next
      element.style.setProperty('--sign-text-left', `${next.position.x * 100}%`)
      element.style.setProperty('--sign-text-top', `${next.position.y * 100}%`)
      const fontSize = next.fontSizeNorm * pdfStage.clientHeight
      element.style.setProperty('--sign-text-width', `${metrics.widthAtSizeOne * next.fontSizeNorm / previewDisplayAspect * 100}%`)
      element.style.setProperty('--sign-text-height', `${metrics.heightAtSizeOne * next.fontSizeNorm * 100}%`)
      drawTextPreview(value, next.text, metrics, fontSize)
      element.dataset.selected = String(selectedLayer === kind)
      element.tabIndex = selectedLayer === kind && !signingBusy ? 0 : -1
    }
    pdfOverlay.dataset.selected = String(selectedLayer === 'signature')
    pdfOverlay.tabIndex = selectedLayer === 'signature' && !signingBusy && placement ? 0 : -1
    selectSignature.setAttribute('aria-pressed', String(selectedLayer === 'signature'))
    selectDate.setAttribute('aria-pressed', String(selectedLayer === 'date'))
    selectLocation.setAttribute('aria-pressed', String(selectedLayer === 'location'))
    const selectedText = selectedLayer === 'signature' ? null : textPlacements[selectedLayer]
    if (selectedText) {
      textSizeInput.value = (selectedText.fontSizeNorm * 100).toFixed(1)
      textSizeOutput.value = `${Number(textSizeInput.value).toFixed(1).replace(/\.0$/, '')}%`
      textSizeInput.setAttribute('aria-valuetext', textSizeOutput.value)
    }
    return !textFitInvalid.date && !textFitInvalid.location
  }

  function selectLayer(layer: 'signature' | PdfSignTextKind, focus = true): void {
    if (layer !== 'signature' && !textValue(layer)) layer = 'signature'
    selectedLayer = layer
    renderTextPlacements()
    if (focus) (layer === 'signature' ? pdfOverlay : layer === 'date' ? dateOverlay : locationOverlay).focus()
  }

  function clearPlacementSignature(): void {
    placementSignatureOperation += 1
    if (signatureObjectUrl) URL.revokeObjectURL(signatureObjectUrl)
    signatureObjectUrl = null
    pdfImage.removeAttribute('src')
    placement = null
  }

  async function refreshPlacementSignature(reset = false): Promise<void> {
    const operation = ++placementSignatureOperation
    if (disposed || sourceBusy || !hasSelectedSignature()) {
      if (operation === placementSignatureOperation) clearPlacementSignature()
      return
    }
    const blob = await selectedSignatureBlob()
    if (disposed || operation !== placementSignatureOperation || !blob) return
    const bitmap = await createImageBitmap(blob)
    try {
      if (operation === placementSignatureOperation) signatureAspect = bitmap.width / bitmap.height
    } finally {
      bitmap.close()
    }
    if (disposed || operation !== placementSignatureOperation) return
    if (!Number.isFinite(signatureAspect) || signatureAspect <= 0) signatureAspect = DEFAULT_SIGNATURE_ASPECT
    if (signatureObjectUrl) URL.revokeObjectURL(signatureObjectUrl)
    signatureObjectUrl = URL.createObjectURL(blob)
    pdfImage.src = signatureObjectUrl
    placement = reset || !placement ? initialPlacement() : clampSignatureRect(placement, placementAspect())
    renderPlacement()
  }

  function detachPdfPreview(): Awaited<ReturnType<typeof loadPdf>> | null {
    pdfPreviewRenderController?.abort()
    pdfPreviewRenderController = null
    pdfPreviewReady = false
    placementPanel.hidden = true
    pdfStage.setAttribute('aria-busy', 'false')
    releaseCanvas(pdfCanvas)
    previewDisplayAspect = 1
    previewVisiblePage = null
    const document = pdfPreviewDocument
    pdfPreviewDocument = null
    return document
  }

  async function releasePdfPreview(): Promise<void> {
    const document = detachPdfPreview()
    await document?.destroy().catch(() => {})
  }

  async function clearPdfPreview(): Promise<void> {
    pdfPreviewOperation += 1
    await releasePdfPreview()
  }

  async function renderSelectedPdfPage(): Promise<void> {
    if (!pdfPreviewDocument || disposed) return
    const operation = ++pdfPreviewOperation
    pdfPreviewRenderController?.abort()
    const renderController = new AbortController()
    pdfPreviewRenderController = renderController
    const pageNumber = Math.min(Math.max(1, Number.parseInt(pageInput.value, 10) || 1), pdfPreviewDocument.numPages)
    pageInput.value = String(pageNumber)
    pdfPreviewReady = false
    pdfStage.setAttribute('aria-busy', 'true')
    placementPanel.hidden = false
    setStatus(status, copy.loadingPreview)
    updateControls()
    try {
      const page = await pdfPreviewDocument.getPage(pageNumber)
      const viewport = page.getViewport({ scale: 1 })
      if (!Number.isFinite(viewport.width) || !Number.isFinite(viewport.height) || viewport.width <= 0 || viewport.height <= 0) throw new Error(copy.previewFailed)
      const displayAspect = viewport.width / viewport.height
      const canvas = await renderPdfPage(page, 900, renderController.signal)
      if (disposed || operation !== pdfPreviewOperation) {
        releaseCanvas(canvas)
        return
      }
      try {
        previewDisplayAspect = displayAspect
        previewVisiblePage = { width: viewport.width, height: viewport.height }
        pdfCanvas.width = canvas.width
        pdfCanvas.height = canvas.height
        const context = pdfCanvas.getContext('2d')
        if (!context) throw new Error(copy.canvasFailed)
        context.drawImage(canvas, 0, 0)
      } finally {
        releaseCanvas(canvas)
      }
      pdfPreviewReady = true
      pdfStage.setAttribute('aria-busy', 'false')
      setStatus(status, '')
      placement = placement ? clampSignatureRect(placement, placementAspect()) : initialPlacement()
      renderPlacement()
    } catch {
      if (disposed || operation !== pdfPreviewOperation) return
      pdfPreviewReady = false
      pdfStage.setAttribute('aria-busy', 'false')
      setStatus(status, english ? `Error: ${copy.previewFailed}` : `Fehler: ${copy.previewFailed}`, true)
    } finally {
      if (pdfPreviewRenderController === renderController) pdfPreviewRenderController = null
      if (!disposed && operation === pdfPreviewOperation) updateControls()
    }
  }

  async function preparePdfPreview(file: File): Promise<void> {
    const operation = ++pdfPreviewOperation
    await releasePdfPreview()
    if (disposed || operation !== pdfPreviewOperation) return
    placementPanel.hidden = false
    pdfStage.setAttribute('aria-busy', 'true')
    setStatus(status, copy.loadingPreview)
    try {
      const document = await loadPdf(await file.arrayBuffer())
      if (disposed || operation !== pdfPreviewOperation) {
        await document.destroy()
        return
      }
      if (document.numPages > 1_000) {
        await document.destroy()
        throw new Error('PDF page count exceeds the signing envelope.')
      }
      pdfPreviewDocument = document
      pageInput.max = String(Math.min(1_000, document.numPages))
      await renderSelectedPdfPage()
    } catch {
      if (disposed || operation !== pdfPreviewOperation) return
      placementPanel.hidden = true
      pdfStage.setAttribute('aria-busy', 'false')
      setStatus(status, english ? `Error: ${copy.previewFailed}` : `Fehler: ${copy.previewFailed}`, true)
      updateControls()
    }
  }

  async function updateSignatureDownload(): Promise<void> {
    const operation = ++signatureDownloadOperation
    clearResultDownloads(pngRow)
    if (disposed || sourceBusy || signingBusy || !hasSelectedSignature()) return
    try {
      const blob = await selectedSignatureBlob()
      if (!blob) throw new SignatureImageError('no-signature')
      if (disposed || operation !== signatureDownloadOperation || sourceBusy || signingBusy) return
      pngRow.appendChild(createResultDownload(
        pngRow,
        blob,
        english ? 'signature.png' : 'unterschrift.png',
        {
          index: result.querySelector('#result-download') ? 1 : 0,
          className: 'btn ghost',
          label: copy.savePng,
        },
      ))
      setStatus(sourceStatus, '')
    } catch (error) {
      if (disposed || operation !== signatureDownloadOperation) return
      setStatus(sourceStatus, signatureImageErrorMessage(error, copy), true)
    }
  }

  function clearSignatureDownload(): void {
    signatureDownloadOperation += 1
    clearResultDownloads(pngRow)
  }

  function selectPdfFile(file: File): void {
    if (!(file.type === 'application/pdf' || /\.pdf$/i.test(file.name))) {
      setStatus(status, copy.pdfFailed, true)
      return
    }
    pdfFile = file
    renderFileList(list, pdfFile ? [pdfFile] : [])
    clearResults(result)
    setStatus(status, '')
    placement = null
    updateControls()
    void updateSignatureDownload()
    void preparePdfPreview(file)
  }

  function hasSelectedSignature(): boolean {
    return source === 'draw' ? drawn : uploadedSignature !== null
  }

  function updateControls(): void {
    const available = hasSelectedSignature()
    const textPlacementValid = renderTextPlacements()
    filePanel.setAttribute('aria-busy', String(sourceBusy))
    saveButton.disabled = sourceBusy || signingBusy || !textPlacementValid || !(available && pdfFile && pdfPreviewReady && placement)
    drawRadio.disabled = sourceBusy || signingBusy
    fileRadio.disabled = sourceBusy || signingBusy
    fileInput.disabled = sourceBusy || signingBusy
    imageDrop.disabled = sourceBusy || signingBusy
    pdfPick.disabled = sourceBusy || signingBusy
    clearButton.disabled = signingBusy || !drawn
    removeImageButton.disabled = sourceBusy || signingBusy || !uploadedSignature
    pageInput.disabled = signingBusy || !pdfPreviewDocument
    position.disabled = signingBusy
    sizeInput.disabled = signingBusy || !placement
    dateEnabled.disabled = signingBusy || !textPreviewFontReady || textPreviewFontFailed
    locationEnabled.disabled = signingBusy || !textPreviewFontReady || textPreviewFontFailed
    dateInput.disabled = signingBusy || !textPreviewFontReady || !dateEnabled.checked
    locationInput.disabled = signingBusy || !textPreviewFontReady || !locationEnabled.checked
    textSizeInput.disabled = signingBusy || !textPreviewFontReady || selectedLayer === 'signature'
    selectSignature.disabled = signingBusy || !placement
    selectDate.disabled = signingBusy || !textValue('date')
    selectLocation.disabled = signingBusy || !textValue('location')
    resetPlacement.disabled = signingBusy || !placement
  }

  async function selectedSignatureBlob(): Promise<Blob | null> {
    if (source === 'file') return uploadedSignature
    return drawn ? trimmedCanvasBlob(pad) : null
  }

  pageInput.addEventListener('change', () => {
    clearResults(result)
    void renderSelectedPdfPage()
  })
  position.addEventListener('change', () => {
    placement = initialPlacement()
    renderPlacement()
    clearResults(result)
  })
  sizeInput.addEventListener('input', () => {
    if (!placement) return
    const width = Number(sizeInput.value) / 100
    if (!Number.isFinite(width) || width <= 0) return
    placement = resizeSignatureRect(placement, width, placementAspect())
    renderPlacement()
    clearResults(result)
  })
  resetPlacement.addEventListener('click', () => {
    placement = initialPlacement()
    textPlacements = {
      date: { ...textPlacements.date, position: { x: .08, y: .72 }, fontSizeNorm: DEFAULT_TEXT_SIZE_NORM },
      location: { ...textPlacements.location, position: { x: .08, y: .82 }, fontSizeNorm: DEFAULT_TEXT_SIZE_NORM },
    }
    renderPlacement()
    clearResults(result)
  })

  selectSignature.addEventListener('click', () => selectLayer('signature'))
  selectDate.addEventListener('click', () => selectLayer('date'))
  selectLocation.addEventListener('click', () => selectLayer('location'))
  pdfOverlay.addEventListener('focus', () => {
    if (!signingBusy && placement && selectedLayer !== 'signature') selectLayer('signature', false)
  })
  dateOverlay.addEventListener('focus', () => {
    if (!signingBusy && textValue('date') && selectedLayer !== 'date') selectLayer('date', false)
  })
  locationOverlay.addEventListener('focus', () => {
    if (!signingBusy && textValue('location') && selectedLayer !== 'location') selectLayer('location', false)
  })

  function textInputChanged(kind: PdfSignTextKind): void {
    const input = kind === 'date' ? dateInput : locationInput
    const normalized = normalizePdfSignText(input.value)
    if (normalized) {
      const metrics = pdfSignFontMetrics(normalized)
      input.setCustomValidity(metrics ? '' : copy.textInvalid)
      textPlacements[kind] = { ...textPlacements[kind], text: normalized }
    } else input.setCustomValidity(input.value.trim() ? copy.textInvalid : '')
    renderTextPlacements()
    clearResults(result)
    updateControls()
  }
  dateInput.addEventListener('input', () => textInputChanged('date'))
  locationInput.addEventListener('input', () => textInputChanged('location'))
  dateEnabled.addEventListener('change', () => {
    if (!dateEnabled.checked && selectedLayer === 'date') selectLayer('signature', false)
    textInputChanged('date')
  })
  locationEnabled.addEventListener('change', () => {
    if (!locationEnabled.checked && selectedLayer === 'location') selectLayer('signature', false)
    textInputChanged('location')
  })
  textSizeInput.addEventListener('input', () => {
    if (selectedLayer === 'signature') return
    const requested = Number(textSizeInput.value) / 100
    if (!Number.isFinite(requested)) return
    textPlacements[selectedLayer] = {
      ...textPlacements[selectedLayer],
      fontSizeNorm: Math.max(MIN_PDF_SIGN_FONT_SIZE_NORM, Math.min(MAX_PDF_SIGN_FONT_SIZE_NORM, requested)),
    }
    renderTextPlacements()
    clearResults(result)
  })

  function stagePoint(event: PointerEvent): { x: number; y: number } {
    const bounds = pdfStage.getBoundingClientRect()
    return {
      x: (event.clientX - bounds.left) / Math.max(1, bounds.width),
      y: (event.clientY - bounds.top) / Math.max(1, bounds.height),
    }
  }

  function startPlacementPointer(event: PointerEvent, mode: 'move' | 'resize', layer: 'signature' | PdfSignTextKind): void {
    if (!placement || signingBusy || !pdfPreviewReady || !event.isPrimary) return
    event.preventDefault()
    event.stopPropagation()
    const point = stagePoint(event)
    placementPointer = {
      id: event.pointerId,
      mode,
      layer,
      x: point.x,
      y: point.y,
      signatureRect: layer === 'signature' ? placement : undefined,
      textOverlay: layer === 'signature' ? undefined : { ...textPlacements[layer], position: { ...textPlacements[layer].position } },
    }
    pdfStage.setPointerCapture(event.pointerId)
    selectedLayer = layer
    renderTextPlacements()
    const activeOverlay = layer === 'signature' ? pdfOverlay : layer === 'date' ? dateOverlay : locationOverlay
    activeOverlay.focus({ preventScroll: true })
  }

  pdfOverlay.addEventListener('pointerdown', (event) => startPlacementPointer(event, 'move', 'signature'))
  resizeHandle.addEventListener('pointerdown', (event) => startPlacementPointer(event, 'resize', 'signature'))
  dateOverlay.addEventListener('pointerdown', (event) => startPlacementPointer(event, 'move', 'date'))
  dateResize.addEventListener('pointerdown', (event) => startPlacementPointer(event, 'resize', 'date'))
  locationOverlay.addEventListener('pointerdown', (event) => startPlacementPointer(event, 'move', 'location'))
  locationResize.addEventListener('pointerdown', (event) => startPlacementPointer(event, 'resize', 'location'))
  pdfStage.addEventListener('pointermove', (event) => {
    if (!placementPointer || event.pointerId !== placementPointer.id || !placement) return
    event.preventDefault()
    const point = stagePoint(event)
    if (placementPointer.layer === 'signature' && placementPointer.signatureRect) {
      placement = placementPointer.mode === 'move'
        ? moveSignatureRect(placementPointer.signatureRect, point.x - placementPointer.x, point.y - placementPointer.y, placementAspect())
        : resizeSignatureRect(placementPointer.signatureRect, placementPointer.signatureRect.width + point.x - placementPointer.x, placementAspect())
    } else if (placementPointer.textOverlay) {
      const original = placementPointer.textOverlay
      const metrics = pdfSignFontMetrics(original.text)
      if (!metrics) return
      const requested = placementPointer.mode === 'move'
        ? { ...original, position: { x: original.position.x + point.x - placementPointer.x, y: original.position.y + point.y - placementPointer.y } }
        : { ...original, fontSizeNorm: original.fontSizeNorm + point.y - placementPointer.y }
      const fitted = fitTextOverlay(original.kind, requested, metrics)
      if (fitted) textPlacements[original.kind] = fitted
    }
    renderPlacement()
    clearResults(result)
  })
  const stopPlacementPointer = (event: PointerEvent): void => {
    if (!placementPointer || event.pointerId !== placementPointer.id) return
    placementPointer = null
    if (pdfStage.hasPointerCapture(event.pointerId)) pdfStage.releasePointerCapture(event.pointerId)
    renderPlacement()
  }
  pdfStage.addEventListener('pointerup', stopPlacementPointer)
  pdfStage.addEventListener('pointercancel', stopPlacementPointer)
  pdfStage.addEventListener('lostpointercapture', stopPlacementPointer)
  pdfOverlay.addEventListener('keydown', (event) => {
    if (!placement || signingBusy || selectedLayer !== 'signature') return
    const step = event.shiftKey ? .05 : .01
    if (event.key === 'ArrowLeft') placement = event.shiftKey ? resizeSignatureRect(placement, placement.width - step, placementAspect()) : moveSignatureRect(placement, -step, 0, placementAspect())
    else if (event.key === 'ArrowRight') placement = event.shiftKey ? resizeSignatureRect(placement, placement.width + step, placementAspect()) : moveSignatureRect(placement, step, 0, placementAspect())
    else if (event.key === 'ArrowUp') placement = moveSignatureRect(placement, 0, -step, placementAspect())
    else if (event.key === 'ArrowDown') placement = moveSignatureRect(placement, 0, step, placementAspect())
    else if (event.key === '+' || event.key === '=') placement = resizeSignatureRect(placement, placement.width + step, placementAspect())
    else if (event.key === '-') placement = resizeSignatureRect(placement, placement.width - step, placementAspect())
    else return
    event.preventDefault()
    renderPlacement()
    clearResults(result)
  })

  function handleTextKey(kind: PdfSignTextKind, event: KeyboardEvent): void {
    if (signingBusy || selectedLayer !== kind) return
    const current = textPlacements[kind]
    const metrics = pdfSignFontMetrics(current.text)
    if (!metrics) return
    const step = event.shiftKey ? .05 : .01
    let requested = current
    if (event.key === 'ArrowLeft') requested = { ...current, position: { ...current.position, x: current.position.x - step } }
    else if (event.key === 'ArrowRight') requested = { ...current, position: { ...current.position, x: current.position.x + step } }
    else if (event.key === 'ArrowUp') requested = { ...current, position: { ...current.position, y: current.position.y - step } }
    else if (event.key === 'ArrowDown') requested = { ...current, position: { ...current.position, y: current.position.y + step } }
    else if (event.key === '+' || event.key === '=') requested = { ...current, fontSizeNorm: current.fontSizeNorm + step }
    else if (event.key === '-') requested = { ...current, fontSizeNorm: current.fontSizeNorm - step }
    else return
    event.preventDefault()
    const fitted = fitTextOverlay(kind, requested, metrics)
    if (!fitted) {
      const input = kind === 'date' ? dateInput : locationInput
      input.reportValidity()
      return
    }
    textPlacements[kind] = fitted
    renderTextPlacements()
    clearResults(result)
  }
  dateOverlay.addEventListener('keydown', (event) => handleTextKey('date', event))
  locationOverlay.addEventListener('keydown', (event) => handleTextKey('location', event))

  saveButton.addEventListener('click', async () => {
    if (!pdfFile) return
    if (!placement || !pdfPreviewReady) return
    const size = Number(sizeInput.value)
    if (!Number.isFinite(size) || size <= 0 || size > 100) {
      setStatus(status, english ? `Error: ${copy.invalidSize}` : `Fehler: ${copy.invalidSize}`, true)
      sizeInput.focus()
      return
    }
    const exportedPlacement = clampSignatureRect(placement, placementAspect())
    const exportedPdf = pdfFile
    const exportedPage = Math.max(1, Number.parseInt(pageInput.value, 10) || 1)
    const exportedTextOverlays: PdfSignTextOverlay[] = []
    if ((dateEnabled.checked || locationEnabled.checked) && !textPreviewFontReady) {
      setStatus(status, english ? `Error: ${copy.textFontFailed}` : `Fehler: ${copy.textFontFailed}`, true)
      return
    }
    for (const kind of ['date', 'location'] as const) {
      const input = kind === 'date' ? dateInput : locationInput
      const enabled = kind === 'date' ? dateEnabled.checked : locationEnabled.checked
      if (!enabled) continue
      const text = normalizePdfSignText(input.value)
      if (!text) {
        if (input.value.trim()) {
          input.setCustomValidity(copy.textInvalid)
          input.reportValidity()
          input.focus()
          return
        }
        continue
      }
      const metrics = pdfSignFontMetrics(text)
      if (!metrics) {
        input.setCustomValidity(copy.textInvalid)
        input.reportValidity()
        input.focus()
        return
      }
      const fitted = fitTextOverlay(kind, { ...textPlacements[kind], text }, metrics)
      if (!fitted) {
        input.reportValidity()
        input.focus()
        return
      }
      input.setCustomValidity('')
      exportedTextOverlays.push(fitted)
    }
    signingBusy = true
    const controller = new AbortController()
    signingController?.abort()
    signingController = controller
    clearSignatureDownload()
    setBusy(root, saveButton, true)
    updateControls()
    clearResults(result)
    try {
      // PDF.js otherwise keeps its own complete input buffer while pdf-lib gets
      // the transfer buffer. Wait for the preview document to be destroyed first.
      await clearPdfPreview()
      if (disposed || controller.signal.aborted) return
      const signature = await selectedSignatureBlob()
      if (!signature) throw new SignatureImageError('no-signature')
      const processed = await signPdfInWorker({
        pdf: await exportedPdf.arrayBuffer(),
        signature: await signature.arrayBuffer(),
        page: exportedPage,
        placement: exportedPlacement,
        textOverlays: exportedTextOverlays,
      }, controller.signal)
      if (disposed || controller.signal.aborted) return
      const blob = pdfBlob(new Uint8Array(processed.bytes))
      const name = replaceExtension(pdfFile.name, english ? '-signed.pdf' : '-signiert.pdf')
      setStatus(status, '')
      renderResults(result, [{ blob, name, description: `${copy.pageResult} ${processed.pageIndex + 1} · ${fmtKB(blob.size)}` }])
    } catch (error) {
      if (disposed || error instanceof DOMException && error.name === 'AbortError') return
      const message = error instanceof SignatureImageError && error.code === 'no-signature' ? copy.missing : copy.pdfFailed
      setStatus(status, english ? `Error: ${message}` : `Fehler: ${message}`, true)
    } finally {
      if (signingController === controller) signingController = null
      signingBusy = false
      setBusy(root, saveButton, false)
      updateControls()
      void updateSignatureDownload()
      if (!disposed && pdfFile === exportedPdf) void preparePdfPreview(exportedPdf)
    }
  })

  function dispose(): void {
    if (disposed) return
    disposed = true
    signingController?.abort()
    signingController = null
    sourceOperation += 1
    clearSignatureDownload()
    cancelAnimationFrame(drawFrame)
    releaseCanvas(preview)
    clearPlacementSignature()
    document.fonts.delete(textPreviewFont)
    void clearPdfPreview()
    clearResults(result)
  }

  updateControls()
  return dispose
}

async function prepareSignatureImage(file: File, preview: HTMLCanvasElement): Promise<PreparedSignature> {
  if (file.size <= 0) throw new SignatureImageError('unsupported')
  let header: Uint8Array
  try {
    header = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  } catch {
    throw new SignatureImageError('decode')
  }
  if (!detectSignatureRasterKind(header)) throw new SignatureImageError('unsupported')

  let decoded: DecodedImage
  try {
    decoded = await decodeImage(file)
  } catch {
    throw new SignatureImageError('decode')
  }

  const working = document.createElement('canvas')
  let cropped: HTMLCanvasElement | null = null
  try {
    if (decoded.width <= 0 || decoded.height <= 0) throw new SignatureImageError('decode')
    const scale = Math.min(
      1,
      MAX_SIGNATURE_EDGE / Math.max(decoded.width, decoded.height),
      Math.sqrt(MAX_SIGNATURE_WORK_PIXELS / (decoded.width * decoded.height)),
    )
    working.width = Math.max(1, Math.round(decoded.width * scale))
    working.height = Math.max(1, Math.round(decoded.height * scale))
    const context = working.getContext('2d', { willReadFrequently: true })
    if (!context) throw new SignatureImageError('decode')
    context.drawImage(decoded.source, 0, 0, working.width, working.height)
    const imageData = context.getImageData(0, 0, working.width, working.height)
    const prepared = removeSignatureBackground(imageData.data, working.width, working.height)
    if (!prepared.bounds) throw new SignatureImageError('no-signature')
    imageData.data.set(prepared.pixels)
    context.putImageData(imageData, 0, 0)
    cropped = cropSignatureCanvas(working, prepared.bounds, 8)
    preview.width = cropped.width
    preview.height = cropped.height
    const previewContext = preview.getContext('2d')
    if (!previewContext) throw new SignatureImageError('decode')
    previewContext.drawImage(cropped, 0, 0)
    return {
      blob: await canvasBlob(cropped, 'image/png'),
      backgroundRemoved: prepared.backgroundRemoved,
      aspectRatio: cropped.width / cropped.height,
    }
  } finally {
    decoded.dispose()
    releaseCanvas(cropped)
    releaseCanvas(working)
  }
}

async function trimmedCanvasBlob(source: HTMLCanvasElement): Promise<Blob | null> {
  const context = source.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  const pixels = context.getImageData(0, 0, source.width, source.height).data
  const bounds = findVisibleAlphaBounds(pixels, source.width, source.height)
  if (!bounds) return null
  const cropped = cropSignatureCanvas(source, bounds, 4)
  try {
    return await canvasBlob(cropped, 'image/png')
  } finally {
    releaseCanvas(cropped)
  }
}

function cropSignatureCanvas(
  source: HTMLCanvasElement,
  bounds: SignatureImageBounds,
  padding: number,
): HTMLCanvasElement {
  const left = Math.max(0, bounds.x - padding)
  const top = Math.max(0, bounds.y - padding)
  const right = Math.min(source.width, bounds.x + bounds.width + padding)
  const bottom = Math.min(source.height, bounds.y + bounds.height + padding)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, right - left)
  canvas.height = Math.max(1, bottom - top)
  const context = canvas.getContext('2d')
  if (!context) {
    releaseCanvas(canvas)
    throw new SignatureImageError('decode')
  }
  context.drawImage(source, left, top, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height)
  return canvas
}

function signatureImageErrorMessage(
  error: unknown,
  copy: {
    unsupported: string
    noSignature: string
    imageFailed: string
  },
): string {
  if (error instanceof SignatureImageError) {
    if (error.code === 'unsupported') return copy.unsupported
    if (error.code === 'no-signature') return copy.noSignature
  }
  return copy.imageFailed
}

function localDateLabel(locale: 'de' | 'en'): string {
  return formatPdfSignLocalDate(new Date(), locale === 'de' ? 'de-DE' : 'en-US')
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
