import { PDFDocument } from 'pdf-lib'
import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults, replaceExtension } from '../utils/files'
import { canvasBlob, decodeImage, fillJpegBackground, releaseCanvas, toCanvas } from '../utils/image'
import { ManualCropEditor } from '../utils/manual-crop-editor'
import { cropRectToPixels, type CropRect } from '../utils/manual-crop'
import { A4, pdfBlob } from '../utils/pdf'
import { RedactionEditor } from '../utils/redaction-editor'

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const today = new Date().toISOString().slice(0, 10)
  setTrustedMarkup(root, `
    <label class="drop" for="idcopy-file"><b>${english ? 'Select ID copy' : 'Ausweiskopie auswählen'}</b>JPG · PNG · HEIC · WebP</label>
    <input class="visually-hidden" id="idcopy-file" type="file" accept="image/*,.heic,.heif">
    <div class="filelist" id="idcopy-list"></div>
    <div id="idcopy-editor" hidden>
      <div id="idcopy-crop-step" hidden>
        <p class="license-note">${english ? 'The full image is ready. Optionally tighten the frame before drawing redactions.' : 'Das ganze Bild ist bereit. Optional den Rahmen enger ziehen, bevor du schwärzt.'}</p>
        <div id="idcopy-crop"></div>
        <div class="btn-row"><button class="btn" id="idcopy-crop-apply" type="button">${english ? 'Continue to redaction' : 'Weiter zur Schwärzung'}</button></div>
      </div>
      <div id="idcopy-redaction-step" hidden>
        <canvas class="editor-canvas" id="idcopy-canvas" aria-label="${english ? 'ID copy: draw redaction bars' : 'Ausweiskopie: Schwärzungsbalken aufziehen'}"></canvas>
        <p class="license-note">${english ? 'Draw bars directly on the image. They are permanently rasterised into the pixels during export.' : 'Balken direkt auf dem Bild aufziehen. Beim Export werden sie fest in die Pixel gerastert.'}</p>
        <div class="redaction-fields" aria-label="${english ? 'Add a bar using numeric values' : 'Balken per Eingabe hinzufügen'}">
          <label>X %<input id="idcopy-x" type="number" min="0" max="100" value="20"></label>
          <label>Y %<input id="idcopy-y" type="number" min="0" max="100" value="70"></label>
          <label>${english ? 'Width' : 'Breite'} %<input id="idcopy-width" type="number" min="0" max="100" step="any" value="60"></label>
          <label>${english ? 'Height' : 'Höhe'} %<input id="idcopy-height" type="number" min="0" max="100" step="any" value="8"></label>
        </div>
        <div class="btn-row"><button class="btn ghost" id="idcopy-add" type="button">${english ? 'Add bar' : 'Balken hinzufügen'}</button><button class="btn ghost" id="idcopy-undo" type="button">${english ? 'Remove last' : 'Letzten entfernen'}</button><button class="btn ghost" id="idcopy-crop-back" type="button">${english ? 'Change crop' : 'Zuschnitt ändern'}</button></div>
        <div class="frow"><label class="fl" for="idcopy-purpose">${english ? 'Purpose (optional)' : 'Zweck (optional)'}</label><input id="idcopy-purpose" type="text" placeholder="${english ? 'e.g. for rental agreement only' : 'z. B. nur für Mietvertrag'}" autocomplete="off"></div>
        <div class="frow"><label class="fl" for="idcopy-date">${english ? 'Date (optional)' : 'Datum (optional)'}</label><input id="idcopy-date" type="date" value="${today}"></div>
        <div class="btn-row"><button class="btn" id="idcopy-go" type="button">${english ? 'Create JPG and A4 PDF' : 'JPG und A4-PDF erstellen'}</button><button class="btn ghost" id="idcopy-stash" type="button">${english ? 'Store as front/back for one A4 page' : 'Für eine A4-Seite als Vorder-/Rückseite merken'}</button></div>
      </div>
    </div>
    <div class="license-note" id="idcopy-sheet-box" hidden>
      <span id="idcopy-sheet-info"></span>
      <div class="btn-row"><button class="btn" id="idcopy-sheet-go" type="button" disabled>${english ? 'Create A4 page with front + back' : 'A4-Seite mit Vorder- + Rückseite erstellen'}</button><button class="btn ghost" id="idcopy-sheet-reset" type="button">${english ? 'Discard stored sides' : 'Gespeicherte Seiten verwerfen'}</button></div>
    </div>
    <div class="status" id="idcopy-status" role="status"></div>
    <div class="result" id="idcopy-result"></div>
  `)
  const input = required<HTMLInputElement>(root, '#idcopy-file')
  const list = required<HTMLElement>(root, '#idcopy-list')
  const editorHolder = required<HTMLElement>(root, '#idcopy-editor')
  const cropStep = required<HTMLElement>(root, '#idcopy-crop-step')
  const cropHost = required<HTMLElement>(root, '#idcopy-crop')
  const applyCropButton = required<HTMLButtonElement>(root, '#idcopy-crop-apply')
  const redactionStep = required<HTMLElement>(root, '#idcopy-redaction-step')
  const canvas = required<HTMLCanvasElement>(root, '#idcopy-canvas')
  const x = required<HTMLInputElement>(root, '#idcopy-x')
  const y = required<HTMLInputElement>(root, '#idcopy-y')
  const width = required<HTMLInputElement>(root, '#idcopy-width')
  const height = required<HTMLInputElement>(root, '#idcopy-height')
  const addButton = required<HTMLButtonElement>(root, '#idcopy-add')
  const undoButton = required<HTMLButtonElement>(root, '#idcopy-undo')
  const changeCropButton = required<HTMLButtonElement>(root, '#idcopy-crop-back')
  const purpose = required<HTMLInputElement>(root, '#idcopy-purpose')
  const date = required<HTMLInputElement>(root, '#idcopy-date')
  const exportButton = required<HTMLButtonElement>(root, '#idcopy-go')
  const status = required<HTMLElement>(root, '#idcopy-status')
  const result = required<HTMLElement>(root, '#idcopy-result')
  const stashButton = required<HTMLButtonElement>(root, '#idcopy-stash')
  const sheetBox = required<HTMLElement>(root, '#idcopy-sheet-box')
  const sheetInfo = required<HTMLElement>(root, '#idcopy-sheet-info')
  const sheetGo = required<HTMLButtonElement>(root, '#idcopy-sheet-go')
  const sheetReset = required<HTMLButtonElement>(root, '#idcopy-sheet-reset')
  const sheetSides: Blob[] = []
  let file: File | null = null
  let sourceCanvas: HTMLCanvasElement | null = null
  let editor: RedactionEditor | null = null
  let operation = 0
  let destroyed = false

  const cropEditor = new ManualCropEditor(cropHost, {
    idPrefix: 'idcopy-crop',
    locale,
    useDefaultSelection: true,
    ariaLabel: english ? 'Use the full ID image or adjust the crop' : 'Ganzes Ausweisbild verwenden oder Zuschnitt anpassen',
    onChange: () => {
      if (destroyed || !sourceCanvas) return
      clearResults(result)
      applyCropButton.disabled = !cropEditor.getEffectiveSelection()
    },
  })

  input.addEventListener('change', async () => {
    const selected = input.files?.[0] ?? null
    const currentOperation = ++operation
    file = selected
    clearCurrentImage()
    renderFileList(list, selected ? [selected] : [])
    clearResults(result)
    if (!selected) {
      setStatus(status, '')
      return
    }
    setStatus(status, english ? 'Loading ID copy …' : 'Lade Ausweiskopie …')
    try {
      const image = await decodeImage(selected)
      const downNote = image.wasDownscaled ? (english ? ' Very large image was reduced automatically.' : ' Sehr großes Bild wurde automatisch verkleinert.') : ''
      try {
        const source = toCanvas(image, 2600)
        if (destroyed || currentOperation !== operation || file !== selected) {
          releaseCanvas(source)
          return
        }
        sourceCanvas = source
        cropEditor.setSource({ source, width: source.width, height: source.height })
        editorHolder.hidden = false
        cropStep.hidden = false
        applyCropButton.disabled = !cropEditor.getEffectiveSelection()
        setStatus(status, english ? 'The full image is selected. Adjust the crop only if needed.' + downNote : 'Das ganze Bild ist ausgewählt. Den Zuschnitt nur bei Bedarf anpassen.' + downNote)
      } finally {
        image.dispose()
      }
    } catch (error) {
      if (destroyed || currentOperation !== operation) return
      clearCurrentImage()
      setStatus(status, english ? 'Error: The image could not be loaded.' : `Fehler: ${error instanceof Error ? error.message : 'Bild konnte nicht geladen werden.'}`, true)
    } finally {
      input.value = ''
    }
  })

  applyCropButton.addEventListener('click', () => {
    const source = sourceCanvas
    const selection = cropEditor.getEffectiveSelection()
    if (!source || !selection) return
    let cropped: HTMLCanvasElement | null = null
    try {
      cropped = renderIdCopyCrop(source, selection)
      editor?.destroy()
      editor = new RedactionEditor(canvas, cropped)
      setRedactionMinimum(width, cropped.width)
      setRedactionMinimum(height, cropped.height)
      updateOverlay()
      cropStep.hidden = true
      redactionStep.hidden = false
      clearResults(result)
      setStatus(status, english ? 'Crop applied. Draw the redaction bars now.' : 'Zuschnitt übernommen. Jetzt die Schwärzungsbalken aufziehen.')
    } catch (error) {
      setStatus(status, `${english ? 'Error' : 'Fehler'}: ${error instanceof Error ? error.message : english ? 'The crop is invalid.' : 'Der Zuschnitt ist ungültig.'}`, true)
    } finally {
      releaseCanvas(cropped)
    }
  })

  addButton.addEventListener('click', () => editor?.addPercent(Number(x.value), Number(y.value), Number(width.value), Number(height.value)))
  undoButton.addEventListener('click', () => {
    if (!editor?.undo()) setStatus(status, english ? 'There is no bar to remove.' : 'Kein Balken zum Entfernen.')
  })
  purpose.addEventListener('input', updateOverlay)
  date.addEventListener('input', updateOverlay)
  changeCropButton.addEventListener('click', () => {
    editor?.destroy()
    editor = null
    redactionStep.hidden = true
    cropStep.hidden = false
    clearResults(result)
    setStatus(status, english
      ? 'Crop reopened. Existing redaction bars were removed.'
      : 'Zuschnitt erneut geöffnet. Vorhandene Schwärzungsbalken wurden entfernt.')
  })

  function updateOverlay(): void {
    editor?.setOverlay((context, target) => drawCopyOverlay(context, target, purpose.value, date.value, english))
  }

  exportButton.addEventListener('click', async () => {
    const selectedFile = file
    const selectedEditor = editor
    const currentOperation = operation
    if (!selectedFile || !selectedEditor) return
    setBusy(root, exportButton, true)
    clearResults(result)
    const output = selectedEditor.exportCanvas()
    try {
      fillJpegBackground(output)
      const jpeg = await canvasBlob(output, 'image/jpeg', .94)
      const pdf = await PDFDocument.create()
      const embedded = await pdf.embedJpg(await jpeg.arrayBuffer())
      const page = pdf.addPage(A4)
      const margin = 36
      const scale = Math.min((A4[0] - margin * 2) / embedded.width, (A4[1] - margin * 2) / embedded.height)
      page.drawImage(embedded, {
        x: (A4[0] - embedded.width * scale) / 2,
        y: (A4[1] - embedded.height * scale) / 2,
        width: embedded.width * scale,
        height: embedded.height * scale,
      })
      const pdfOutput = pdfBlob(await pdf.save())
      if (destroyed || currentOperation !== operation || file !== selectedFile || editor !== selectedEditor) return
      renderResults(result, [
        { blob: jpeg, name: replaceExtension(selectedFile.name, english ? '-copy.jpg' : '-kopie.jpg'), description: `JPG · ${fmtKB(jpeg.size)}` },
        { blob: pdfOutput, name: replaceExtension(selectedFile.name, english ? '-copy.pdf' : '-kopie.pdf'), description: `${english ? 'A4 PDF' : 'A4-PDF'} · ${fmtKB(pdfOutput.size)}` },
      ])
      setStatus(status, english ? 'Redactions were permanently rasterised.' : 'Schwärzungen wurden fest gerastert.')
    } catch (error) {
      if (destroyed || currentOperation !== operation) return
      setStatus(status, english ? 'Error: The copy could not be exported.' : `Fehler: ${error instanceof Error ? error.message : 'Kopie konnte nicht exportiert werden.'}`, true)
    } finally {
      releaseCanvas(output)
      if (!destroyed && currentOperation === operation) setBusy(root, exportButton, false)
    }
  })

  function updateSheet(): void {
    sheetBox.hidden = sheetSides.length === 0
    sheetGo.disabled = sheetSides.length < 2
    sheetInfo.textContent = english
      ? `${sheetSides.length} of 2 sides stored (redactions and copy mark included). Choose the next image.`
      : `${sheetSides.length} von 2 Seiten gemerkt (Schwärzungen und Kopie-Vermerk enthalten). Nächstes Bild auswählen.`
  }
  stashButton.addEventListener('click', async () => {
    const selectedEditor = editor
    if (!selectedEditor || destroyed) return
    const output = selectedEditor.exportCanvas()
    try {
      fillJpegBackground(output)
      const jpeg = await canvasBlob(output, 'image/jpeg', .94)
      if (destroyed) return
      if (sheetSides.length >= 2) sheetSides.length = 0
      sheetSides.push(jpeg)
      updateSheet()
      clearCurrentImage()
      clearResults(result)
      setStatus(status, english ? 'Side stored. Now choose the other side.' : 'Seite gemerkt. Jetzt die andere Seite auswählen.')
    } catch {
      setStatus(status, english ? 'Error: The side could not be stored.' : 'Fehler: Seite konnte nicht gemerkt werden.', true)
    } finally {
      releaseCanvas(output)
    }
  })
  sheetReset.addEventListener('click', () => { sheetSides.length = 0; updateSheet() })
  sheetGo.addEventListener('click', async () => {
    if (sheetSides.length < 2) return
    setBusy(root, sheetGo, true)
    try {
      const pdf = await PDFDocument.create()
      const page = pdf.addPage(A4)
      const margin = 36
      const gap = 24
      const cellH = (A4[1] - margin * 2 - gap) / 2
      for (let i = 0; i < 2; i += 1) {
        const embedded = await pdf.embedJpg(await sheetSides[i].arrayBuffer())
        const scale = Math.min((A4[0] - margin * 2) / embedded.width, cellH / embedded.height)
        const w = embedded.width * scale
        const h = embedded.height * scale
        const top = A4[1] - margin - i * (cellH + gap)
        page.drawImage(embedded, { x: (A4[0] - w) / 2, y: top - cellH / 2 - h / 2, width: w, height: h })
      }
      const out = pdfBlob(await pdf.save())
      if (destroyed) return
      renderResults(result, [{ blob: out, name: english ? 'id-copy-front-back.pdf' : 'ausweiskopie-vorder-rueckseite.pdf', description: `${english ? 'A4 PDF, front and back on one page' : 'A4-PDF, Vorder- und Rückseite auf einer Seite'} · ${fmtKB(out.size)}` }])
      setStatus(status, english ? 'Both sides placed on one A4 page.' : 'Beide Seiten auf einer A4-Seite platziert.')
    } catch {
      setStatus(status, english ? 'Error: The A4 page could not be created.' : 'Fehler: A4-Seite konnte nicht erstellt werden.', true)
    } finally {
      if (!destroyed) setBusy(root, sheetGo, false)
    }
  })

  function clearCurrentImage(): void {
    setBusy(root, exportButton, false)
    editor?.destroy()
    editor = null
    cropEditor.setSource(null)
    releaseCanvas(sourceCanvas)
    sourceCanvas = null
    editorHolder.hidden = true
    cropStep.hidden = true
    redactionStep.hidden = true
  }

  return () => {
    if (destroyed) return
    destroyed = true
    operation += 1
    clearCurrentImage()
    cropEditor.destroy()
    clearResults(result)
  }
}

export function resolveIdCopyCrop(selection: CropRect, sourceWidth: number, sourceHeight: number): CropRect {
  return cropRectToPixels(selection, { x: 0, y: 0, width: sourceWidth, height: sourceHeight })
}

function renderIdCopyCrop(source: HTMLCanvasElement, selection: CropRect): HTMLCanvasElement {
  const crop = resolveIdCopyCrop(selection, source.width, source.height)
  const output = document.createElement('canvas')
  output.width = crop.width
  output.height = crop.height
  const context = output.getContext('2d')
  if (!context) {
    releaseCanvas(output)
    throw new Error('Ausschnitt konnte nicht angelegt werden.')
  }
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.drawImage(source, crop.x, crop.y, crop.width, crop.height, 0, 0, output.width, output.height)
  return output
}

function setRedactionMinimum(input: HTMLInputElement, sourcePixels: number): void {
  input.min = String(100 / sourcePixels)
}

function drawCopyOverlay(context: CanvasRenderingContext2D, canvas: HTMLCanvasElement, purpose: string, date: string, english: boolean): void {
  context.save()
  context.translate(canvas.width / 2, canvas.height / 2)
  context.rotate(-Math.PI / 6)
  const fontSize = Math.max(1, Math.round(canvas.width * .14))
  context.font = `700 ${fontSize}px "Helvetica Neue",Helvetica,Arial,sans-serif`
  context.fillStyle = 'rgba(0,0,0,.2)'
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.fillText(english ? 'COPY' : 'KOPIE', 0, 0)
  context.restore()
  const details = [purpose.trim(), date ? new Date(`${date}T12:00:00`).toLocaleDateString(english ? 'en-GB' : 'de-DE') : ''].filter(Boolean).join(' · ')
  if (!details) return
  const size = Math.max(1, Math.round(canvas.width * .025))
  context.font = `600 ${size}px "Helvetica Neue",Helvetica,Arial,sans-serif`
  const padding = size * .7
  const width = context.measureText(details).width + padding * 2
  context.fillStyle = 'rgba(255,255,255,.92)'
  context.fillRect((canvas.width - width) / 2, canvas.height - size * 3, width, size * 2)
  context.fillStyle = '#000'
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.fillText(details, canvas.width / 2, canvas.height - size * 2)
}
