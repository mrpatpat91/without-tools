import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults, replaceExtension } from '../utils/files'
import { pdfBlob } from '../utils/pdf'
import type { PdfWatermarkPosition } from '../utils/pdf-watermark'
import { PolishError, watermarkPdf } from '../utils/pdfpolish-pdf'

export function mount({ root, locale, params }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    choose: 'Choose PDF',
    drop: 'One PDF',
    text: 'Watermark text',
    position: 'Position',
    diagonal: 'Centred',
    bottomRight: 'Bottom right',
    opacity: 'Opacity',
    colour: 'Colour',
    size: 'Size',
    angle: 'Angle (°)',
    logo: 'Logo instead of text (PNG or JPG, optional)',
    logoActive: 'Logo selected — watermark text and colour are paused while a logo is used.',
    notice: 'This adds a visible mark. It is not copy protection.',
    action: 'Add watermark',
    reading: 'Reading PDF …',
    writing: 'Marking page',
    ready: 'Watermark added.',
    pages: (count: number) => `${count} ${count === 1 ? 'page' : 'pages'}`,
    encrypted: 'Encrypted PDFs are not supported.',
    unsupportedText: 'The text contains characters that the embedded font cannot display.',
    badLogo: 'The logo could not be read. Use a PNG or JPG file.',
    failed: 'The PDF could not be marked.',
    suffix: '-watermark.pdf',
    initialText: 'CONFIDENTIAL',
  } : {
    choose: 'PDF auswählen',
    drop: 'Eine PDF-Datei',
    text: 'Wasserzeichen-Text',
    position: 'Position',
    diagonal: 'Mittig',
    bottomRight: 'Unten rechts',
    opacity: 'Deckkraft',
    colour: 'Farbe',
    size: 'Größe',
    angle: 'Winkel (°)',
    logo: 'Logo statt Text (PNG oder JPG, optional)',
    logoActive: 'Logo gewählt — Wasserzeichen-Text und Farbe sind pausiert, solange ein Logo genutzt wird.',
    notice: 'Das ist eine sichtbare Markierung, kein Kopierschutz.',
    action: 'Wasserzeichen einfügen',
    reading: 'Lese PDF …',
    writing: 'Markiere Seite',
    ready: 'Wasserzeichen eingefügt.',
    pages: (count: number) => `${count} ${count === 1 ? 'Seite' : 'Seiten'}`,
    encrypted: 'Verschlüsselte PDFs werden nicht unterstützt.',
    unsupportedText: 'Der Text enthält Zeichen, die die eingebettete Schrift nicht darstellen kann.',
    badLogo: 'Das Logo konnte nicht gelesen werden. Bitte PNG oder JPG verwenden.',
    failed: 'Die PDF konnte nicht markiert werden.',
    suffix: '-wasserzeichen.pdf',
    initialText: 'VERTRAULICH',
  }
  const startBottom = params.position === 'bottom-right'
  const startOpacity = typeof params.opacity === 'number' ? params.opacity : 25

  setTrustedMarkup(root, `
    <label class="drop" for="pdfwatermark-file"><b>${copy.choose}</b>${copy.drop}</label>
    <input class="visually-hidden" id="pdfwatermark-file" type="file" accept="application/pdf,.pdf">
    <div class="filelist" id="pdfwatermark-list"></div>
    <div class="frow">
      <label class="fl" for="pdfwatermark-text">${copy.text}</label>
      <input id="pdfwatermark-text" type="text" value="${copy.initialText}" autocomplete="off">
    </div>
    <details class="adv-options">
      <summary>${english ? 'Advanced options' : 'Erweiterte Optionen'}</summary>
      <div class="adv-options-body">
        <div class="frow">
          <label class="fl" for="pdfwatermark-logo">${copy.logo}</label>
          <input id="pdfwatermark-logo" type="file" accept="image/png,image/jpeg,.png,.jpg,.jpeg">
          <p class="license-note" id="pdfwatermark-logo-active" hidden>${copy.logoActive}</p>
        </div>
        <div class="row">
          <label class="lbl" for="pdfwatermark-position">${copy.position}</label>
          <select id="pdfwatermark-position">
            <option value="diagonal"${startBottom ? '' : ' selected'}>${copy.diagonal}</option>
            <option value="bottom-right"${startBottom ? ' selected' : ''}>${copy.bottomRight}</option>
          </select>
          <label class="lbl" for="pdfwatermark-angle">${copy.angle}</label>
          <input id="pdfwatermark-angle" type="number" min="-180" max="180" step="1" value="${startBottom ? 0 : 45}" inputmode="numeric">
          <label class="lbl" for="pdfwatermark-colour">${copy.colour}</label>
          <input id="pdfwatermark-colour" type="color" value="#000000">
        </div>
        <div class="row">
          <label class="lbl" for="pdfwatermark-size">${copy.size}</label>
          <input id="pdfwatermark-size" type="range" min="20" max="200" step="5" value="100" aria-describedby="pdfwatermark-size-value">
          <output id="pdfwatermark-size-value" for="pdfwatermark-size">100 %</output>
          <label class="lbl" for="pdfwatermark-opacity">${copy.opacity}</label>
          <input id="pdfwatermark-opacity" type="range" min="0" max="100" step="1" value="${startOpacity}" aria-describedby="pdfwatermark-opacity-value">
          <output id="pdfwatermark-opacity-value" for="pdfwatermark-opacity">${startOpacity} %</output>
        </div>
      </div>
    </details>
    <p class="license-note">${copy.notice}</p>
    <div class="btn-row"><button class="btn" id="pdfwatermark-go" type="button" disabled>${copy.action}</button></div>
    <div class="status" id="pdfwatermark-status" role="status"></div>
    <div class="result" id="pdfwatermark-result"></div>
  `)

  const fileInput = required<HTMLInputElement>(root, '#pdfwatermark-file')
  const fileList = required<HTMLElement>(root, '#pdfwatermark-list')
  const textInput = required<HTMLInputElement>(root, '#pdfwatermark-text')
  const logoInput = required<HTMLInputElement>(root, '#pdfwatermark-logo')
  const logoActiveNote = required<HTMLElement>(root, '#pdfwatermark-logo-active')
  const positionInput = required<HTMLSelectElement>(root, '#pdfwatermark-position')
  const angleInput = required<HTMLInputElement>(root, '#pdfwatermark-angle')
  const colourInput = required<HTMLInputElement>(root, '#pdfwatermark-colour')
  const sizeInput = required<HTMLInputElement>(root, '#pdfwatermark-size')
  const sizeValue = required<HTMLOutputElement>(root, '#pdfwatermark-size-value')
  const opacityInput = required<HTMLInputElement>(root, '#pdfwatermark-opacity')
  const opacityValue = required<HTMLOutputElement>(root, '#pdfwatermark-opacity-value')
  const button = required<HTMLButtonElement>(root, '#pdfwatermark-go')
  const status = required<HTMLElement>(root, '#pdfwatermark-status')
  const result = required<HTMLElement>(root, '#pdfwatermark-result')
  const controls = [fileInput, textInput, logoInput, positionInput, angleInput, colourInput, sizeInput, opacityInput]
  let file: File | null = null
  let busy = false
  let disposed = false
  let operation = 0

  function updateControls(): void {
    opacityValue.value = `${opacityInput.value} %`
    sizeValue.value = `${sizeInput.value} %`
    const hasLogo = Boolean(logoInput.files?.[0])
    logoActiveNote.hidden = !hasLogo
    textInput.disabled = busy || hasLogo
    colourInput.disabled = busy || hasLogo
    button.disabled = busy || !file || (!textInput.value.trim() && !hasLogo)
  }

  function invalidateResult(): void {
    operation += 1
    clearResults(result)
    setStatus(status, '')
    updateControls()
  }

  fileInput.addEventListener('change', () => {
    file = fileInput.files?.[0] ?? null
    renderFileList(fileList, file ? [file] : [])
    invalidateResult()
  })
  for (const input of [textInput, logoInput, angleInput, colourInput, sizeInput, opacityInput]) input.addEventListener('input', invalidateResult)
  logoInput.addEventListener('change', invalidateResult)
  positionInput.addEventListener('change', () => {
    angleInput.value = positionInput.value === 'diagonal' ? '45' : '0'
    invalidateResult()
  })

  button.addEventListener('click', async () => {
    if (!file || busy) return
    const sourceFile = file
    const logoFile = logoInput.files?.[0] ?? null
    const currentOperation = ++operation
    busy = true
    setBusy(root, button, true)
    for (const control of controls) control.disabled = true
    clearResults(result)
    try {
      setStatus(status, copy.reading)
      const input = await sourceFile.arrayBuffer()
      const logo = logoFile
        ? { bytes: await logoFile.arrayBuffer(), type: (logoFile.type === 'image/png' || /\.png$/iu.test(logoFile.name) ? 'image/png' : 'image/jpeg') as 'image/png' | 'image/jpeg' }
        : null
      const output = await watermarkPdf(input, {
        text: textInput.value.trim(),
        position: positionInput.value as PdfWatermarkPosition,
        opacity: Number(opacityInput.value) / 100,
        color: colourInput.value,
        sizePercent: Number(sizeInput.value),
        angle: Number(angleInput.value),
        logo,
      }, (completed, total) => {
        if (!disposed && currentOperation === operation) setStatus(status, `${copy.writing} ${completed} ${english ? 'of' : 'von'} ${total} …`)
      })
      if (disposed || currentOperation !== operation) return
      const blob = pdfBlob(output.data)
      renderResults(result, [{
        blob,
        name: replaceExtension(sourceFile.name, copy.suffix),
        description: `${copy.pages(output.pageCount)} · ${fmtKB(blob.size)}`,
      }])
      setStatus(status, copy.ready)
    } catch (error) {
      if (disposed || currentOperation !== operation) return
      const code = error instanceof PolishError ? error.code : ''
      setStatus(status, code === 'encrypted' ? copy.encrypted : code === 'unsupported-text' ? copy.unsupportedText : code === 'bad-logo' ? copy.badLogo : copy.failed, true)
    } finally {
      busy = false
      if (!disposed) {
        setBusy(root, button, false)
        for (const control of controls) control.disabled = false
        updateControls()
      }
    }
  })

  return () => {
    disposed = true
    operation += 1
    file = null
    clearResults(result)
    root.removeAttribute('aria-busy')
  }
}
