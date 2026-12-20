import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults, replaceExtension, type DownloadResult } from '../utils/files'
import { canvasBlob, decodeImage, fillJpegBackground, releaseCanvas, toCanvas } from '../utils/image'
import type { DecodedImage } from '../utils/image'
import { createZipBundleResult } from '../utils/zip-bundle'

export function mount(context: ToolContext): () => void {
  const { root, locale } = context
  const en = locale === 'en'
  const copy = en ? {
    choose: 'Select images',
    text: 'Text',
    position: 'Position',
    tiled: 'tiled',
    bottomRight: 'bottom right',
    centred: 'centred',
    opacity: 'Opacity',
    apply: 'Apply watermark',
    cancel: 'Cancel',
    cancelled: 'Watermarking cancelled.',
    processing: 'Processing',
    done: 'done',
    processed: 'files processed.',
    partial: (ok: number, failed: string[]) => `${ok} processed; ${failed.length} failed (${failed.join(', ')}).`,
    failed: 'Image could not be processed.',
    mode: 'Type', modeText: 'Text', modeLogo: 'PNG logo',
    logo: 'Logo (PNG)', scale: 'Logo size', colour: 'Text colour', font: 'Font',
    sans: 'Sans-serif', serif: 'Serif', mono: 'Monospace', preview: 'Preview',
    topLeft: 'top left', topRight: 'top right', bottomLeft: 'bottom left',
    downscaled: 'Very large images are reduced to a safe size when loading.',
    logoError: 'The logo could not be loaded.',
  } : {
    choose: 'Bilder auswählen',
    text: 'Text',
    position: 'Position',
    tiled: 'gekachelt',
    bottomRight: 'unten rechts',
    centred: 'mittig',
    opacity: 'Deckkraft',
    apply: 'Wasserzeichen anwenden',
    cancel: 'Abbrechen',
    cancelled: 'Wasserzeichen abgebrochen.',
    processing: 'Bearbeite',
    done: 'fertig',
    processed: 'Dateien bearbeitet.',
    partial: (ok: number, failed: string[]) => `${ok} bearbeitet; ${failed.length} fehlgeschlagen (${failed.join(', ')}).`,
    failed: 'Bearbeitung fehlgeschlagen.',
    mode: 'Art', modeText: 'Text', modeLogo: 'PNG-Logo',
    logo: 'Logo (PNG)', scale: 'Logo-Größe', colour: 'Textfarbe', font: 'Schrift',
    sans: 'Serifenlos', serif: 'Serif', mono: 'Monospace', preview: 'Vorschau',
    topLeft: 'oben links', topRight: 'oben rechts', bottomLeft: 'unten links',
    downscaled: 'Sehr große Bilder werden beim Laden auf eine sichere Größe verkleinert.',
    logoError: 'Das Logo konnte nicht geladen werden.',
  }
  setTrustedMarkup(root, `
    <label class="drop" for="wm-file"><b>${copy.choose}</b>JPG · PNG · HEIC · WebP</label>
    <input class="visually-hidden" id="wm-file" type="file" accept="image/*,.heic,.heif" multiple>
    <div class="frow"><label class="fl" for="wm-text">${copy.text}</label><input id="wm-text" type="text" value="© " autocomplete="off"></div>
    <div class="row">
      <label class="lbl" for="wm-position">${copy.position}</label>
      <select id="wm-position">
        <option value="tile" selected>${copy.tiled}</option>
        <option value="br">${copy.bottomRight}</option>
        <option value="c">${copy.centred}</option>
        <option value="tl">${copy.topLeft}</option>
        <option value="tr">${copy.topRight}</option>
        <option value="bl">${copy.bottomLeft}</option>
      </select>
      <label class="lbl" for="wm-opacity">${copy.opacity}</label>
      <input id="wm-opacity" type="range" min="5" max="100" value="25">
    </div>
    <div class="row">
      <label class="lbl" for="wm-mode">${copy.mode}</label>
      <select id="wm-mode"><option value="text" selected>${copy.modeText}</option><option value="logo">${copy.modeLogo}</option></select>
      <label class="lbl" for="wm-colour">${copy.colour}</label>
      <input id="wm-colour" type="color" value="#ffffff">
      <label class="lbl" for="wm-font">${copy.font}</label>
      <select id="wm-font"><option value="sans" selected>${copy.sans}</option><option value="serif">${copy.serif}</option><option value="mono">${copy.mono}</option></select>
    </div>
    <div class="row">
      <label class="lbl" for="wm-logo">${copy.logo}</label>
      <input id="wm-logo" type="file" accept="image/png">
      <label class="lbl" for="wm-scale">${copy.scale}</label>
      <input id="wm-scale" type="range" min="5" max="60" value="20">
    </div>
    <div class="frow"><span class="fl">${copy.preview}</span><canvas id="wm-preview" width="480" height="320" hidden></canvas></div>
    <div class="filelist" id="wm-list"></div>
    <div class="btn-row">
      <button class="btn" id="wm-go" type="button" disabled>${copy.apply}</button>
      <button class="btn ghost" id="wm-cancel" type="button" hidden>${copy.cancel}</button>
    </div>
    <div class="status" id="wm-status" role="status"></div>
    <div class="result" id="wm-result"></div>
  `)

  const input = required<HTMLInputElement>(root, '#wm-file')
  const text = required<HTMLInputElement>(root, '#wm-text')
  const position = required<HTMLSelectElement>(root, '#wm-position')
  const opacity = required<HTMLInputElement>(root, '#wm-opacity')
  const modeSel = required<HTMLSelectElement>(root, '#wm-mode')
  const colour = required<HTMLInputElement>(root, '#wm-colour')
  const fontSel = required<HTMLSelectElement>(root, '#wm-font')
  const logoInput = required<HTMLInputElement>(root, '#wm-logo')
  const scale = required<HTMLInputElement>(root, '#wm-scale')
  const preview = required<HTMLCanvasElement>(root, '#wm-preview')
  const list = required<HTMLElement>(root, '#wm-list')
  let logo: DecodedImage | null = null
  let previewBase: HTMLCanvasElement | null = null
  let previewToken = 0

  const options = (): StampOptions => ({
    text: text.value.trim() || '©',
    position: position.value,
    opacity: Number(opacity.value) / 100,
    colour: /^#[0-9a-f]{6}$/i.test(colour.value) ? colour.value : '#ffffff',
    font: fontSel.value,
    logo: modeSel.value === 'logo' ? logo : null,
    scale: Number(scale.value) / 100,
  })
  const drawPreview = (): void => {
    if (!previewBase) { preview.hidden = true; return }
    preview.hidden = false
    preview.width = previewBase.width
    preview.height = previewBase.height
    const pc = preview.getContext('2d')
    if (!pc) return
    pc.drawImage(previewBase, 0, 0)
    stamp(preview, options())
  }
  for (const el of [text, position, opacity, modeSel, colour, fontSel, scale]) {
    el.addEventListener('input', drawPreview)
    el.addEventListener('change', drawPreview)
  }
  logoInput.addEventListener('change', async () => {
    const f = logoInput.files?.[0]
    logo?.dispose()
    logo = null
    if (f) {
      try { logo = await decodeImage(f); if (!disposed) modeSel.value = 'logo' } catch { setStatus(status, copy.logoError, true) }
    }
    drawPreview()
  })

  const button = required<HTMLButtonElement>(root, '#wm-go')
  const cancelButton = required<HTMLButtonElement>(root, '#wm-cancel')
  const status = required<HTMLElement>(root, '#wm-status')
  const result = required<HTMLElement>(root, '#wm-result')
  let files: File[] = []
  let operation = 0
  let activeController: AbortController | null = null
  let disposed = false

  input.addEventListener('change', () => {
    operation += 1
    activeController?.abort()
    activeController = null
    files = Array.from(input.files ?? [])
    renderFileList(list, files)
    button.disabled = files.length === 0
    clearResults(result)
    setStatus(status, '')
    const mine = ++previewToken
    releaseCanvas(previewBase)
    previewBase = null
    drawPreview()
    if (files[0]) {
      void decodeImage(files[0]).then((img) => {
        try {
          if (disposed || mine !== previewToken) return
          previewBase = toCanvas(img, 480)
          drawPreview()
          if (img.wasDownscaled) setStatus(status, copy.downscaled)
        } finally { img.dispose() }
      }).catch(() => undefined)
    }
  })

  cancelButton.addEventListener('click', () => {
    if (!activeController) return
    operation += 1
    activeController.abort()
    activeController = null
    cancelButton.disabled = true
    setStatus(status, copy.cancelled)
  })

  button.addEventListener('click', async () => {
    if (!files.length || disposed) return
    const selectedFiles = files.slice()
    const batchOptions = options()
    const token = ++operation
    const controller = new AbortController()
    activeController?.abort()
    activeController = controller
    const controls = [input, text, position, opacity, modeSel, colour, fontSel, logoInput, scale]
    for (const control of controls) control.disabled = true
    cancelButton.hidden = false
    cancelButton.disabled = false
    setBusy(root, button, true)
    clearResults(result)
    try {
      const outputs: DownloadResult[] = []
      const failedNames: string[] = []
      for (let index = 0; index < selectedFiles.length; index += 1) {
        if (disposed || token !== operation || controller.signal.aborted) return
        const file = selectedFiles[index]
        setStatus(status, `${copy.processing} ${index + 1} ${en ? 'of' : 'von'} ${selectedFiles.length} …`)
        let canvas: HTMLCanvasElement | null = null
        try {
          const image = await decodeImage(file, { signal: controller.signal })
          try {
            if (disposed || token !== operation || controller.signal.aborted) return
            canvas = toCanvas(image)
            const target = preserveWatermarkFormat(file)
            if (target.mime === 'image/jpeg') fillJpegBackground(canvas)
            stamp(canvas, batchOptions)
            const blob = await canvasBlob(canvas, target.mime, target.mime === 'image/png' ? undefined : 0.92)
            outputs.push({
              blob,
              name: replaceExtension(file.name, `${en ? '-watermark' : '-wz'}${target.extension}`),
              description: `${fmtKB(blob.size)} · ${copy.done}`,
            })
          } finally {
            releaseCanvas(canvas)
            image.dispose()
          }
        } catch (fileError) {
          if (fileError instanceof DOMException && fileError.name === 'AbortError') return
          failedNames.push(file.name)
        }
      }
      if (disposed || token !== operation || controller.signal.aborted) return
      if (!outputs.length) {
        setStatus(status, en ? `Error: ${copy.failed}` : `Fehler: ${copy.failed}`, true)
        return
      }
      const bundle = await createZipBundleResult(outputs, en ? 'watermarked-images.zip' : 'wasserzeichen-bilder.zip', locale, controller.signal)
      if (disposed || token !== operation || controller.signal.aborted) return
      renderResults(result, bundle ? [bundle, ...outputs] : outputs)
      if (failedNames.length) setStatus(status, copy.partial(outputs.length, failedNames), true)
      else setStatus(status, outputs.length > 1 ? `${outputs.length} ${copy.processed}` : '')
    } catch (error) {
      if (disposed || token !== operation || (error instanceof DOMException && error.name === 'AbortError')) return
      setStatus(status, en ? `Error: ${copy.failed}` : `Fehler: ${error instanceof Error ? error.message : copy.failed}`, true)
    } finally {
      if (activeController === controller) activeController = null
      if (!disposed && token === operation) {
        for (const control of controls) control.disabled = false
        cancelButton.hidden = true
        cancelButton.disabled = false
        setBusy(root, button, false)
        button.disabled = files.length === 0
      }
    }
  })

  return () => {
    disposed = true
    operation += 1
    activeController?.abort()
    activeController = null
    files = []
    previewToken += 1
    releaseCanvas(previewBase)
    previewBase = null
    logo?.dispose()
    logo = null
    clearResults(result)
    root.removeAttribute('aria-busy')
  }
}

function preserveWatermarkFormat(file: File): { mime: 'image/png' | 'image/webp' | 'image/jpeg'; extension: '.png' | '.webp' | '.jpg' } {
  const mime = file.type.toLowerCase()
  const lower = file.name.toLowerCase()
  if (mime === 'image/png' || lower.endsWith('.png')) return { mime: 'image/png', extension: '.png' }
  if (mime === 'image/webp' || lower.endsWith('.webp')) return { mime: 'image/webp', extension: '.webp' }
  return { mime: 'image/jpeg', extension: '.jpg' }
}

interface StampOptions {
  text: string
  position: string
  opacity: number
  colour: string
  font: string
  logo: DecodedImage | null
  scale: number
}

function fontFamily(font: string): string {
  if (font === 'serif') return 'Georgia,"Times New Roman",serif'
  if (font === 'mono') return 'Menlo,Consolas,"Courier New",monospace'
  return '"Helvetica Neue",Helvetica,Arial,sans-serif'
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function stamp(canvas: HTMLCanvasElement, o: StampOptions): void {
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Bildfläche konnte nicht gelesen werden.')
  const { position, opacity } = o
  const logo = o.logo
  if (logo) {
    const margin = Math.round(canvas.width * 0.025)
    const w = Math.max(1, Math.round(canvas.width * o.scale))
    const h = Math.max(1, Math.round(w * (logo.height / logo.width)))
    context.save()
    context.globalAlpha = opacity
    const place = (x: number, y: number): void => context.drawImage(logo.source, 0, 0, logo.width, logo.height, x, y, w, h)
    if (position === 'tile') {
      context.translate(canvas.width / 2, canvas.height / 2)
      context.rotate(-Math.PI / 6)
      const radius = Math.hypot(canvas.width, canvas.height)
      for (let y = -radius; y < radius; y += h * 2.5) for (let x = -radius; x < radius; x += w * 2) place(x, y)
    } else {
      const left = position === 'tl' || position === 'bl'
      const top = position === 'tl' || position === 'tr'
      if (position === 'c') place((canvas.width - w) / 2, (canvas.height - h) / 2)
      else place(left ? margin : canvas.width - w - margin, top ? margin : canvas.height - h - margin)
    }
    context.restore()
    return
  }
  const text = o.text
  const [cr, cg, cb] = hexToRgb(o.colour)
  const light = (cr * 299 + cg * 587 + cb * 114) / 1000 > 140
  const fill = `rgba(${cr},${cg},${cb},${opacity})`
  const stroke = light ? `rgba(0,0,0,${opacity * 0.5})` : `rgba(255,255,255,${opacity * 0.5})`
  const family = fontFamily(o.font)
  if (position === 'tile') {
    const fontSize = Math.max(1, Math.round(canvas.width * 0.03))
    context.font = `600 ${fontSize}px ${family}`
    context.save()
    context.translate(canvas.width / 2, canvas.height / 2)
    context.rotate(-Math.PI / 6)
    context.fillStyle = fill
    context.strokeStyle = stroke
    context.lineWidth = Math.max(0.5, fontSize * 0.04)
    const stepX = context.measureText(text).width + fontSize * 3
    const stepY = fontSize * 4
    const radius = Math.hypot(canvas.width, canvas.height)
    for (let y = -radius; y < radius; y += stepY) {
      for (let x = -radius; x < radius; x += stepX) {
        context.strokeText(text, x, y)
        context.fillText(text, x, y)
      }
    }
    context.restore()
    return
  }

  const margin = Math.round(canvas.width * 0.025)
  const maxTextWidth = Math.max(1, canvas.width - margin * 2)
  let fontSize = Math.max(1, Math.round(canvas.width * 0.035))
  context.font = `600 ${fontSize}px ${family}`
  let textWidth = context.measureText(text).width
  if (textWidth > maxTextWidth && textWidth > 0) {
    fontSize = Math.max(1, Math.floor(fontSize * (maxTextWidth / textWidth)))
    context.font = `600 ${fontSize}px ${family}`
    textWidth = context.measureText(text).width
  }
  const left = position === 'tl' || position === 'bl'
  const top = position === 'tl' || position === 'tr'
  const centred = position === 'c'
  const x = centred
    ? Math.max(margin, (canvas.width - textWidth) / 2)
    : left ? margin : Math.max(margin, canvas.width - textWidth - margin)
  const y = centred ? (canvas.height + fontSize * 0.35) / 2 : top ? margin + fontSize : canvas.height - margin
  context.fillStyle = fill
  context.strokeStyle = stroke
  context.lineWidth = Math.max(0.5, fontSize * 0.04)
  context.strokeText(text, x, y)
  context.fillText(text, x, y)
}
