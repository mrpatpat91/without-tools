import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, download, fmtKB, renderFileList, renderResults, replaceExtension, sanitizeDownloadFilename } from '../utils/files'
import { canvasBlob, decodeImage, fillJpegBackground, releaseCanvas, toCanvas } from '../utils/image'
import {
  AI_CONTEXT_TEXT,
  AI_LABEL_ASSESSMENT_COPY,
  aiLabelAssessmentOutcome,
  aiLabelDisclaimer,
  aiLabelLegalStatus,
  aiLabelRecommendation,
  calculateAiLabelAssessment,
  isCompleteAiLabelAssessment,
  parseAiLabelAssessmentSearchParams,
  type AiLabelAssessmentAnswers,
} from '../utils/ai-label-assessment'
import { createAiLabelProtocolPdf } from '../utils/ai-label-protocol'
import { pdfBlob } from '../utils/pdf'
import { injectXmpInWorker } from '../utils/xmp-worker'

const TYPES = {
  gen: {
    uri: 'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia',
    label: { de: 'KI-generiert', en: 'AI-generated' },
    description: 'KI-generiert / AI-generated',
  },
  edit: {
    uri: 'http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia',
    label: { de: 'Mit KI bearbeitet', en: 'AI-edited' },
    description: 'Mit KI bearbeitet / AI-edited',
  },
} as const

type BadgeSize = 'xs' | 'min' | 'std'

const BADGE_RATIOS: Record<BadgeSize, { font: number; margin: number }> = {
  xs: { font: .011, margin: .011 },
  min: { font: .015, margin: .014 },
  std: { font: .022, margin: .02 },
}

export interface BadgeMetrics {
  fontSize: number
  paddingX: number
  paddingY: number
  margin: number
  lineWidth: number
}

export function calculateBadgeMetrics(width: number, height: number, size: string): BadgeMetrics {
  const ratio = BADGE_RATIOS[size as BadgeSize] ?? BADGE_RATIOS.min
  const fontSize = width * ratio.font
  return {
    fontSize,
    paddingX: fontSize * .7,
    paddingY: fontSize * .4,
    margin: Math.max(width, height) * ratio.margin,
    lineWidth: fontSize * .06,
  }
}

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const assessmentCopy = AI_LABEL_ASSESSMENT_COPY[locale]
  const copy = english ? {
    quickTitle: 'Quick label',
    quickHint: 'One click: choose an image, it gets a visible “AI-generated” label (bottom right) plus IPTC metadata and downloads straight away. This is not a legal assessment.',
    quickButton: 'Add “AI-generated” label and download',
    quickBusy: (current: number, total: number) => `Labelling ${current} of ${total} …`,
    quickDone: (count: number) => `${count} ${count === 1 ? 'image' : 'images'} labelled and downloaded.`,
    quickDownscaled: 'Very large images were reduced to a safe size.',
    assessment: 'Self-assessment',
    assessmentHint: 'Answer all three questions. Each answer is stored in this form and recalculates the suggestion immediately.',
    incomplete: 'Answer all three questions to see the self-assessment.',
    output: 'Technical output',
    type: 'Your source description',
    metadata: 'IPTC DigitalSourceType metadata (always embedded)',
    contextText: 'Provide wording for the immediate context',
    visible: 'Embed a visible label',
    reset: 'Use suggested settings',
    position: 'Position',
    style: 'Style',
    size: 'Size',
    white: 'White',
    black: 'Black',
    minimal: 'Minimal',
    subtle: 'Subtle',
    standard: 'Standard',
    bottomRight: 'bottom right',
    bottomLeft: 'bottom left',
    topRight: 'top right',
    topLeft: 'top left',
    wording: 'Wording for the immediate context',
    copyWording: 'Copy DE + EN',
    copied: 'Both text blocks were copied.',
    copyFailed: 'The text could not be copied.',
    choose: 'Select images',
    mark: 'Mark from self-assessment',
    marking: (current: number, total: number) => `Applying technical marking ${current} of ${total} …`,
    ready: (count: number) => `${count} ${count === 1 ? 'image' : 'images'} and the self-assessment record are ready.`,
    failed: 'Images or the processing record could not be created.',
    protocol: 'Processing record of self-assessment',
    metadataWritten: 'IPTC/XMP written',
    labelWritten: 'visible label embedded',
    labelOmitted: 'no visible label embedded',
    contextProvided: 'context wording provided',
    contextOmitted: 'no context wording provided',
    visibleDetails: (enabled: boolean, position: string, style: string, size: string, overridden: boolean) => enabled
      ? `On - ${position}, ${style}, ${size}${overridden ? ' - user override' : ''}`
      : `Off${overridden ? ' - user override' : ''}`,
  } : {
    quickTitle: 'Schnell-Label',
    quickHint: 'Ein Klick: Bild wählen, es erhält ein sichtbares „KI-generiert“-Label (unten rechts) samt IPTC-Metadaten und wird sofort heruntergeladen. Das ist keine Rechtsberatung.',
    quickButton: '„KI-generiert“-Label setzen und herunterladen',
    quickBusy: (current: number, total: number) => `Kennzeichne ${current} von ${total} …`,
    quickDone: (count: number) => `${count} ${count === 1 ? 'Bild' : 'Bilder'} gekennzeichnet und heruntergeladen.`,
    quickDownscaled: 'Sehr große Bilder wurden auf eine sichere Größe verkleinert.',
    assessment: 'Selbsteinschätzung',
    assessmentHint: 'Beantworte alle drei Fragen. Jede Antwort wird im Formular gespeichert und berechnet den Hinweis sofort neu.',
    incomplete: 'Beantworte alle drei Fragen, um die Selbsteinschätzung zu sehen.',
    output: 'Technische Ausgabe',
    type: 'Deine Beschreibung der Quelle',
    metadata: 'IPTC DigitalSourceType-Metadaten (immer eingebettet)',
    contextText: 'Textbaustein für das unmittelbare Umfeld bereitstellen',
    visible: 'Sichtbares Label einbrennen',
    reset: 'Vorgeschlagene Einstellungen übernehmen',
    position: 'Position',
    style: 'Stil',
    size: 'Größe',
    white: 'Weiß',
    black: 'Schwarz',
    minimal: 'Minimal',
    subtle: 'Dezent',
    standard: 'Standard',
    bottomRight: 'unten rechts',
    bottomLeft: 'unten links',
    topRight: 'oben rechts',
    topLeft: 'oben links',
    wording: 'Textbaustein für das unmittelbare Umfeld',
    copyWording: 'DE + EN kopieren',
    copied: 'Beide Textbausteine wurden kopiert.',
    copyFailed: 'Der Text konnte nicht kopiert werden.',
    choose: 'Bilder auswählen',
    mark: 'Nach Selbsteinschätzung kennzeichnen',
    marking: (current: number, total: number) => `Wende technische Markierung ${current} von ${total} an …`,
    ready: (count: number) => `${count} ${count === 1 ? 'Bild' : 'Bilder'} und das Protokoll der Selbsteinschätzung sind bereit.`,
    failed: 'Bilder oder Verarbeitungsprotokoll konnten nicht erstellt werden.',
    protocol: 'Verarbeitungsprotokoll zur Selbsteinschätzung',
    metadataWritten: 'IPTC/XMP geschrieben',
    labelWritten: 'sichtbares Label eingebrannt',
    labelOmitted: 'kein sichtbares Label eingebrannt',
    contextProvided: 'Umfeld-Text bereitgestellt',
    contextOmitted: 'kein Umfeld-Text bereitgestellt',
    visibleDetails: (enabled: boolean, position: string, style: string, size: string, overridden: boolean) => enabled
      ? `An - ${position}, ${style}, ${size}${overridden ? ' - vom Anwender abweichend gewählt' : ''}`
      : `Aus${overridden ? ' - vom Anwender abweichend gewählt' : ''}`,
  }

  setTrustedMarkup(root, `
    <section class="ki-quick" aria-labelledby="ki-quick-title">
      <h2 class="ki-section-title" id="ki-quick-title">${copy.quickTitle}</h2>
      <p class="license-note">${copy.quickHint}</p>
      <input class="visually-hidden" id="ki-quick-file" type="file" accept="image/*,.heic,.heif" multiple>
      <div class="btn-row">
        <button class="btn" id="ki-quick-go" type="button">${copy.quickButton}</button>
        <button class="btn ghost" id="ki-quick-cancel" type="button" hidden>${english ? 'Cancel' : 'Abbrechen'}</button>
      </div>
      <div class="status" id="ki-quick-status" role="status"></div>
    </section>
    <section aria-labelledby="ki-assessment-title">
      <h2 class="ki-section-title" id="ki-assessment-title">${copy.assessment}</h2>
      <p class="ki-assessment-hint" id="ki-assessment-hint">${copy.assessmentHint}</p>
      ${assessmentQuestion('ki-authenticity', assessmentCopy.authenticity, [
        ['yes', assessmentCopy.answers.authenticity.yes],
        ['artificial', assessmentCopy.answers.authenticity.artificial],
        ['unclear', assessmentCopy.answers.authenticity.unclear],
      ])}
      ${assessmentQuestion('ki-technical', assessmentCopy.technicalEdit, [
        ['yes', assessmentCopy.answers.technicalEdit.yes],
        ['no', assessmentCopy.answers.technicalEdit.no],
      ])}
      ${assessmentQuestion('ki-context', assessmentCopy.context, [
        ['public', assessmentCopy.answers.context.public],
        ['artistic', assessmentCopy.answers.context.artistic],
        ['private', assessmentCopy.answers.context.private],
      ])}
      <div class="ki-assessment-result" id="ki-assessment-result" role="status" aria-live="polite">${copy.incomplete}</div>
    </section>
    <section class="ki-output" aria-labelledby="ki-output-title">
      <h2 class="ki-section-title" id="ki-output-title">${copy.output}</h2>
      <div class="frow"><label class="fl" for="ki-mode">${copy.type}</label><select id="ki-mode"><option value="gen" selected>${english ? 'AI-generated' : 'KI-generiert'}</option><option value="edit">${english ? 'AI-edited' : 'Mit KI bearbeitet'}</option></select></div>
      <label class="check-label" for="ki-metadata"><input id="ki-metadata" type="checkbox" checked disabled>${copy.metadata}</label>
      <label class="check-label" for="ki-context-enabled"><input id="ki-context-enabled" type="checkbox" disabled>${copy.contextText}</label>
      <label class="check-label" for="ki-visible"><input id="ki-visible" type="checkbox" disabled>${copy.visible}</label>
      <div class="btn-row"><button class="btn ghost small" id="ki-reset-recommendation" type="button" disabled>${copy.reset}</button></div>
      <div class="row ki-output-controls">
        <label class="lbl" for="ki-position">${copy.position}</label>
        <select id="ki-position" disabled>
          <option value="br" selected>${copy.bottomRight}</option><option value="bl">${copy.bottomLeft}</option><option value="tr">${copy.topRight}</option><option value="tl">${copy.topLeft}</option>
        </select>
      </div>
      <div class="row">
        <label class="lbl" for="ki-style">${copy.style}</label>
        <select id="ki-style" disabled><option value="white" selected>${copy.white}</option><option value="black">${copy.black}</option></select>
        <label class="lbl" for="ki-size">${copy.size}</label>
        <select id="ki-size" disabled><option value="xs" selected>${copy.minimal}</option><option value="min">${copy.subtle}</option><option value="std">${copy.standard}</option></select>
      </div>
      <div class="ki-wording" id="ki-wording" hidden>
        <h3 class="ki-section-title">${copy.wording}</h3>
        <b>DE</b><p>${AI_CONTEXT_TEXT.de}</p>
        <b>EN</b><p>${AI_CONTEXT_TEXT.en}</p>
        <div class="btn-row"><button class="btn ghost small" id="ki-copy-wording" type="button">${copy.copyWording}</button></div>
        <div class="status" id="ki-copy-status" role="status"></div>
      </div>
    </section>
    <p class="license-note"><b>${copy.assessment}.</b> ${aiLabelDisclaimer(locale)}</p>
    <p class="license-note">${aiLabelLegalStatus(locale)}</p>
    <label class="drop" for="ki-file"><b>${copy.choose}</b>JPG · PNG · HEIC · WebP</label>
    <input class="visually-hidden" id="ki-file" type="file" accept="image/*,.heic,.heif" multiple>
    <div class="filelist" id="ki-list"></div>
    <div class="btn-row">
      <button class="btn" id="ki-go" type="button" disabled>${copy.mark}</button>
      <button class="btn ghost" id="ki-cancel" type="button" hidden>${english ? 'Cancel' : 'Abbrechen'}</button>
    </div>
    <div class="status" id="ki-status" role="status"></div>
    <div class="result" id="ki-result"></div>
  `)

  const input = required<HTMLInputElement>(root, '#ki-file')
  const mode = required<HTMLSelectElement>(root, '#ki-mode')
  const contextEnabled = required<HTMLInputElement>(root, '#ki-context-enabled')
  const visible = required<HTMLInputElement>(root, '#ki-visible')
  const resetRecommendation = required<HTMLButtonElement>(root, '#ki-reset-recommendation')
  const position = required<HTMLSelectElement>(root, '#ki-position')
  const style = required<HTMLSelectElement>(root, '#ki-style')
  const size = required<HTMLSelectElement>(root, '#ki-size')
  const assessmentResult = required<HTMLElement>(root, '#ki-assessment-result')
  const wording = required<HTMLElement>(root, '#ki-wording')
  const copyWording = required<HTMLButtonElement>(root, '#ki-copy-wording')
  const copyStatus = required<HTMLElement>(root, '#ki-copy-status')
  const list = required<HTMLElement>(root, '#ki-list')
  const button = required<HTMLButtonElement>(root, '#ki-go')
  const cancelButton = required<HTMLButtonElement>(root, '#ki-cancel')
  const status = required<HTMLElement>(root, '#ki-status')
  const result = required<HTMLElement>(root, '#ki-result')
  let files: File[] = []
  let answers: Partial<AiLabelAssessmentAnswers> = {}
  let contextOverridden = false
  let visibleOverridden = false
  let busy = false
  let operation = 0
  let activeController: AbortController | null = null
  let disposed = false

  const answerControls = Array.from(root.querySelectorAll<HTMLInputElement>('[data-ki-answer]'))
  const importedAnswers = parseAiLabelAssessmentSearchParams(new URLSearchParams(window.location.search))
  const importedValues = new Map<string, string | undefined>([
    ['ki-authenticity', importedAnswers.authenticity],
    ['ki-technical', importedAnswers.technicalEdit],
    ['ki-context', importedAnswers.context],
  ])
  answerControls.forEach((control) => {
    control.checked = importedValues.get(control.name) === control.value
  })
  answers = readAssessmentAnswers(root)
  answerControls.forEach((control) => {
    control.addEventListener('change', () => {
      answers = readAssessmentAnswers(root)
      clearOutput()
      updateAssessment()
    })
  })

  function updateAssessment(): void {
    const complete = isCompleteAiLabelAssessment(answers)
    input.disabled = busy
    mode.disabled = busy
    copyWording.disabled = busy
    answerControls.forEach((control) => { control.disabled = busy })
    contextEnabled.disabled = !complete || busy
    visible.disabled = !complete || busy
    resetRecommendation.disabled = !complete || busy
    if (!complete) {
      assessmentResult.textContent = copy.incomplete
      contextEnabled.checked = false
      visible.checked = false
      updateOutputControls()
      updateAction()
      return
    }
    const completeAnswers = answers as AiLabelAssessmentAnswers
    const level = calculateAiLabelAssessment(completeAnswers)
    const recommendation = aiLabelRecommendation(level)
    if (!contextOverridden) contextEnabled.checked = recommendation.contextText
    if (!visibleOverridden) visible.checked = recommendation.visibleLabel
    assessmentResult.textContent = aiLabelAssessmentOutcome(level, locale)
    updateOutputControls()
    updateAction()
  }

  function updateOutputControls(): void {
    const enabled = visible.checked && !visible.disabled && !busy
    position.disabled = !enabled
    style.disabled = !enabled
    size.disabled = !enabled
    wording.hidden = !contextEnabled.checked
  }

  function updateAction(): void {
    button.disabled = busy || files.length === 0 || !isCompleteAiLabelAssessment(answers)
  }

  function clearOutput(): void {
    clearResults(result)
    setStatus(status, '')
  }

  contextEnabled.addEventListener('change', () => {
    contextOverridden = true
    clearOutput()
    setStatus(copyStatus, '')
    updateOutputControls()
  })

  visible.addEventListener('change', () => {
    visibleOverridden = true
    clearOutput()
    updateOutputControls()
  })

  resetRecommendation.addEventListener('click', () => {
    contextOverridden = false
    visibleOverridden = false
    clearOutput()
    updateAssessment()
  })

  for (const control of [mode, position, style, size]) control.addEventListener('change', clearOutput)

  copyWording.addEventListener('click', async () => {
    try {
      await copyText(`DE: ${AI_CONTEXT_TEXT.de}\nEN: ${AI_CONTEXT_TEXT.en}`)
      setStatus(copyStatus, copy.copied)
    } catch {
      setStatus(copyStatus, copy.copyFailed, true)
    }
  })

  input.addEventListener('change', () => {
    operation += 1
    activeController?.abort()
    activeController = null
    files = Array.from(input.files ?? [])
    renderFileList(list, files)
    clearOutput()
    updateAction()
  })

  cancelButton.addEventListener('click', () => {
    if (!activeController) return
    operation += 1
    activeController.abort()
    activeController = null
    cancelButton.disabled = true
    setStatus(status, english ? 'Labelling cancelled.' : 'Kennzeichnung abgebrochen.')
  })

  button.addEventListener('click', async () => {
    if (!files.length || !isCompleteAiLabelAssessment(answers) || disposed) return
    const selectedFiles = files.slice()
    const token = ++operation
    const controller = new AbortController()
    activeController?.abort()
    activeController = controller
    busy = true
    input.disabled = true
    cancelButton.hidden = false
    cancelButton.disabled = false
    setBusy(root, button, true)
    updateAssessment()
    clearResults(result)
    const type = TYPES[mode.value as keyof typeof TYPES]
    const typeLabel = type.label[locale]
    const level = calculateAiLabelAssessment(answers)
    const recommendation = aiLabelRecommendation(level)
    const createdAt = new Date()
    try {
      const outputs = []
      const protocolFiles = []
      for (let index = 0; index < selectedFiles.length; index += 1) {
        if (disposed || token !== operation || controller.signal.aborted) return
        const file = selectedFiles[index]
        setStatus(status, copy.marking(index + 1, selectedFiles.length))
        const jpeg = await jpegBytes(file, visible.checked, typeLabel, position.value, style.value, size.value, controller.signal)
        if (disposed || token !== operation || controller.signal.aborted) return
        const marked = await injectXmpInWorker(jpeg, type)
        if (disposed || token !== operation || controller.signal.aborted) return
        const byteCopy = new Uint8Array(marked.byteLength)
        byteCopy.set(marked)
        const blob = new Blob([byteCopy.buffer], { type: 'image/jpeg' })
        const outputName = replaceExtension(file.name, english ? '-ai.jpg' : '-ki.jpg')
        protocolFiles.push({ sourceName: sanitizeDownloadFilename(file.name, english ? 'image.jpg' : 'bild.jpg'), outputName })
        outputs.push({
          blob,
          name: outputName,
          description: `${typeLabel} · ${copy.metadataWritten} · ${visible.checked ? copy.labelWritten : copy.labelOmitted} · ${fmtKB(blob.size)}`,
        })
      }
      if (disposed || token !== operation || controller.signal.aborted) return
      const protocolBytes = await createAiLabelProtocolPdf({
        locale,
        createdAt,
        answers,
        level,
        metadataTypeLabel: typeLabel,
        metadataTypeUri: type.uri,
        contextTextProvided: contextEnabled.checked,
        visibleLabelApplied: visible.checked,
        visibleLabelDetails: copy.visibleDetails(
          visible.checked,
          position.options[position.selectedIndex]?.text ?? position.value,
          style.options[style.selectedIndex]?.text ?? style.value,
          size.options[size.selectedIndex]?.text ?? size.value,
          visible.checked !== recommendation.visibleLabel,
        ),
        files: protocolFiles,
      })
      if (disposed || token !== operation || controller.signal.aborted) return
      const protocol = pdfBlob(protocolBytes)
      outputs.push({
        blob: protocol,
        name: `${english ? 'ai-self-assessment' : 'ki-selbsteinschaetzung'}-${createdAt.toISOString().slice(0, 10)}.pdf`,
        description: `${copy.protocol} · ${contextEnabled.checked ? copy.contextProvided : copy.contextOmitted} · ${fmtKB(protocol.size)}`,
      })
      setStatus(status, copy.ready(selectedFiles.length))
      renderResults(result, outputs)
    } catch (error) {
      if (disposed || token !== operation || (error instanceof DOMException && error.name === 'AbortError')) return
      setStatus(status, copy.failed, true)
    } finally {
      if (activeController === controller) activeController = null
      if (!disposed && token === operation) {
        busy = false
        input.disabled = false
        cancelButton.hidden = true
        cancelButton.disabled = false
        setBusy(root, button, false)
        updateAssessment()
      }
    }
  })

  updateAssessment()

  const quickInput = required<HTMLInputElement>(root, '#ki-quick-file')
  const quickButton = required<HTMLButtonElement>(root, '#ki-quick-go')
  const quickCancel = required<HTMLButtonElement>(root, '#ki-quick-cancel')
  const quickStatus = required<HTMLElement>(root, '#ki-quick-status')
  let quickController: AbortController | null = null
  let quickOperation = 0
  quickButton.addEventListener('click', () => quickInput.click())
  quickCancel.addEventListener('click', () => {
    if (!quickController) return
    quickOperation += 1
    quickController.abort()
    quickController = null
    quickCancel.disabled = true
    setStatus(quickStatus, english ? 'Labelling cancelled.' : 'Kennzeichnung abgebrochen.')
  })
  quickInput.addEventListener('change', async () => {
    const picked = Array.from(quickInput.files ?? [])
    quickInput.value = ''
    if (!picked.length || disposed) return
    const token = ++quickOperation
    const controller = new AbortController()
    quickController?.abort()
    quickController = controller
    quickButton.disabled = true
    quickCancel.hidden = false
    quickCancel.disabled = false
    let done = 0
    try {
      const quickLabel = TYPES.gen.label[locale]
      for (let index = 0; index < picked.length; index += 1) {
        if (disposed || token !== quickOperation || controller.signal.aborted) return
        const file = picked[index]
        setStatus(quickStatus, copy.quickBusy(index + 1, picked.length))
        const jpeg = await jpegBytes(file, true, quickLabel, 'br', 'white', 'min', controller.signal)
        if (disposed || token !== quickOperation || controller.signal.aborted) return
        const marked = await injectXmpInWorker(jpeg, TYPES.gen)
        if (disposed || token !== quickOperation || controller.signal.aborted) return
        const byteCopy = new Uint8Array(marked.byteLength)
        byteCopy.set(marked)
        download(new Blob([byteCopy.buffer], { type: 'image/jpeg' }), replaceExtension(file.name, english ? '-ai.jpg' : '-ki.jpg'))
        done += 1
      }
      if (!disposed && token === quickOperation && !controller.signal.aborted) {
        setStatus(quickStatus, copy.quickDone(done))
      }
    } catch (error) {
      if (disposed || token !== quickOperation || (error instanceof DOMException && error.name === 'AbortError') || controller.signal.aborted) return
      setStatus(quickStatus, copy.failed, true)
    } finally {
      if (quickController === controller) quickController = null
      if (!disposed && token === quickOperation) {
        quickButton.disabled = false
        quickCancel.hidden = true
        quickCancel.disabled = false
      }
    }
  })

  return () => {
    disposed = true
    operation += 1
    quickOperation += 1
    activeController?.abort()
    activeController = null
    quickController?.abort()
    quickController = null
    files = []
    clearResults(result)
    root.removeAttribute('aria-busy')
  }
}

function assessmentQuestion(id: string, question: string, options: ReadonlyArray<readonly [string, string]>): string {
  return `<fieldset class="ki-question" aria-describedby="ki-assessment-hint"><legend>${question}</legend><div class="ki-pills">${options.map(([value, label]) => `<input class="visually-hidden" id="${id}-${value}" name="${id}" type="radio" value="${value}" data-ki-answer><label class="btn ghost small" for="${id}-${value}">${label}</label>`).join('')}</div></fieldset>`
}

function readAssessmentAnswers(root: HTMLElement): Partial<AiLabelAssessmentAnswers> {
  const value = (name: string): string | undefined => root.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value
  return {
    authenticity: value('ki-authenticity') as AiLabelAssessmentAnswers['authenticity'] | undefined,
    technicalEdit: value('ki-technical') as AiLabelAssessmentAnswers['technicalEdit'] | undefined,
    context: value('ki-context') as AiLabelAssessmentAnswers['context'] | undefined,
  }
}

async function copyText(text: string): Promise<void> {
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }
  const textarea = document.createElement('textarea')
  textarea.className = 'clipboard-proxy'
  textarea.value = text
  textarea.readOnly = true
  document.body.append(textarea)
  textarea.select()
  const copied = document.execCommand('copy')
  textarea.remove()
  if (!copied) throw new Error('Copy failed.')
}

async function jpegBytes(file: File, visible: boolean, label: string, position: string, style: string, size: string, signal?: AbortSignal): Promise<Uint8Array> {
  const isJpeg = /jpe?g/i.test(file.type) || /\.jpe?g$/i.test(file.name)
  if (!visible && isJpeg) return new Uint8Array(await file.arrayBuffer())
  const image = await decodeImage(file, { signal })
  let canvas: HTMLCanvasElement | null = null
  try {
    canvas = toCanvas(image)
    fillJpegBackground(canvas)
    if (visible) drawBadge(canvas, label, position, style, size)
    return new Uint8Array(await (await canvasBlob(canvas, 'image/jpeg', 0.92)).arrayBuffer())
  } finally {
    releaseCanvas(canvas)
    image.dispose()
  }
}

function drawBadge(canvas: HTMLCanvasElement, text: string, position: string, style: string, size: string): void {
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Bildfläche konnte nicht gelesen werden.')
  const { fontSize, paddingX, paddingY, margin, lineWidth } = calculateBadgeMetrics(canvas.width, canvas.height, size)
  context.font = `600 ${fontSize}px "Helvetica Neue",Helvetica,Arial,sans-serif`
  const width = context.measureText(text).width + paddingX * 2
  const height = fontSize + paddingY * 2
  const radius = height / 2
  const x = position.includes('r') ? canvas.width - width - margin : margin
  const y = position.includes('t') ? margin : canvas.height - height - margin
  context.beginPath()
  context.moveTo(x + radius, y)
  context.lineTo(x + width - radius, y)
  context.arc(x + width - radius, y + radius, radius, -Math.PI / 2, Math.PI / 2)
  context.lineTo(x + radius, y + height)
  context.arc(x + radius, y + radius, radius, Math.PI / 2, Math.PI * 1.5)
  context.closePath()
  if (style === 'black') {
    context.fillStyle = '#000'
    context.fill()
    context.fillStyle = '#fff'
  } else {
    context.fillStyle = 'rgba(255,255,255,0.92)'
    context.fill()
    context.lineWidth = lineWidth
    context.strokeStyle = 'rgba(0,0,0,0.25)'
    context.stroke()
    context.fillStyle = '#000'
  }
  context.textBaseline = 'middle'
  context.textAlign = 'center'
  context.fillText(text, x + width / 2, y + height / 2 + fontSize * .05)
}
