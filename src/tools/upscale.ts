import type { ToolContext } from '../types'
import { createBeforeAfterSlider, computeComparisonCanvasSize, type BeforeAfterController } from '../utils/before-after'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, fmtKB, renderFileList, renderResults, replaceExtension } from '../utils/files'
import { canvasBlob, decodeImage, fillJpegBackground, releaseCanvas, toCanvas } from '../utils/image'
import {
  applyDetailBoost,
  createUpscaleTilePlan,
  fitUpscaleWorkingSize,
  imageDataToNchw,
  tensorToRgbaCore,
  tileSourceRegion,
  upscaleDimensions,
  type UpscaleDetailBoost,
  type UpscaleScale,
} from '../utils/upscale'
import {
  MAX_UPSCALE_INPUT_BYTES,
  isUpscaleOutputSafe,
  readBoundedResponse,
  type UpscaleExecutionProvider,
  type UpscaleWorkerResponse,
} from '../utils/upscale-worker-protocol'

export { readBoundedResponse }

interface UpscaleWorkerClient {
  provider: UpscaleExecutionProvider
  runTile(input: Float32Array, width: number, height: number): Promise<{ output: Float32Array; width: number; height: number }>
  terminate(): void
}

function createScaledCopy(source: HTMLCanvasElement, maxEdge = 1600): HTMLCanvasElement {
  const { width, height } = computeComparisonCanvasSize(source.width, source.height, maxEdge)
  const copy = document.createElement('canvas')
  copy.width = width
  copy.height = height
  const ctx = copy.getContext('2d', { alpha: true })
  if (ctx) {
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(source, 0, 0, width, height)
  }
  return copy
}

export function mount(context: ToolContext): () => void {
  const { root } = context
  const en = context.locale === 'en'
  const copy = en ? {
    choose: 'Select an image',
    scale: 'Scale',
    scale2x: '2× Local Neural (SESR)',
    scale4x: '4× Local Neural (SESR, 2-pass)',
    detail: 'Detail',
    detailNone: 'Natural',
    detailCrisp: 'Crisp',
    detailStrong: 'Strong',
    format: 'Format',
    upscale: 'Upscale image',
    cancel: 'Cancel',
    checking: 'Checking the local AI runtime …',
    ready: 'Ready. Runs off the main thread in a Web Worker (WebGPU when available, WASM fallback). Model loads only on start.',
    readyLoaded: (provider: UpscaleExecutionProvider) => `Ready. Local model loaded (${provider === 'webgpu' ? 'WebGPU' : 'WASM CPU'} worker).`,
    unsupported: 'Local AI upscaling is not available on this device. A current browser with WebAssembly is required.',
    loadingImage: 'Loading image …',
    inputTooLarge: 'Choose an image up to 50 MB.',
    loadingModel: 'Loading the local model in background worker …',
    processing: (provider: UpscaleExecutionProvider) => `Upscaling locally (${provider === 'webgpu' ? 'WebGPU' : 'WASM CPU'})`,
    passLabel: (pass: number, scale: number) => `Pass ${pass}/2 (${scale}×)`,
    refining: 'Refining edge detail …',
    cancelled: 'Upscaling cancelled. No partial file was kept.',
    tooLarge: 'The result would be too large for safe processing on this device.',
    dimensions: 'Result',
    autoFitted: (w: number, h: number) => `working size auto-fitted to ${w} × ${h} px`,
    downscaledSource: (origW: number, origH: number, w: number, h: number) =>
      `Source reduced from ${origW} × ${origH} to ${w} × ${h} px working size before upscaling.`,
    failed: 'Image could not be upscaled on this device.',
    complete: (provider: UpscaleExecutionProvider, scale: UpscaleScale) =>
      `Image upscaled ${scale}× locally (${provider === 'webgpu' ? 'WebGPU' : 'WASM CPU'}). Drag the slider to compare or download.`,
    preview: 'Selected source image',
    compareBefore: 'BEFORE',
    compareAfter: (scale: UpscaleScale) => `AFTER (${scale}×)`,
    compareAria: 'Before and after upscale comparison',
    compareHint: 'Drag image or slider to compare before & after',
    privacy: 'The model and image processing run on this device in a background worker. No image is uploaded.',
    limits: 'Accepts photos up to 50 MP / 8192 px. 2× supports up to 4096 px input and 4× auto-fits up to 2048 px input (max 8192 px / 64 MP output). Tiles stream one at a time so cancellation is immediate.',
    model: 'Model: AMD RyzenAI SESR 2× (single pass for 2×, 2-stage neural cascade for 4×) · Apache-2.0. Runs in a dedicated Web Worker with WebGPU or ONNX Runtime WASM.',
  } : {
    choose: 'Bild auswählen',
    scale: 'Faktor',
    scale2x: '2× Lokal Neural (SESR)',
    scale4x: '4× Lokal Neural (SESR, 2 Durchläufe)',
    detail: 'Schärfe',
    detailNone: 'Natürlich',
    detailCrisp: 'Knackig',
    detailStrong: 'Stark',
    format: 'Format',
    upscale: 'Bild hochskalieren',
    cancel: 'Abbrechen',
    checking: 'Prüfe die lokale KI-Laufzeit …',
    ready: 'Bereit. Läuft im Hintergrund-Worker (WebGPU wenn verfügbar, sonst WASM). Das Modell wird erst beim Start geladen.',
    readyLoaded: (provider: UpscaleExecutionProvider) => `Bereit. Lokales Modell geladen (${provider === 'webgpu' ? 'WebGPU' : 'WASM-CPU'}-Worker).`,
    unsupported: 'Lokales KI-Hochskalieren ist auf diesem Gerät nicht verfügbar. Erforderlich ist ein aktueller Browser mit WebAssembly.',
    loadingImage: 'Lade Bild …',
    inputTooLarge: 'Bitte ein Bild bis 50 MB wählen.',
    loadingModel: 'Lade lokales Modell im Hintergrund-Worker …',
    processing: (provider: UpscaleExecutionProvider) => `Skaliere lokal hoch (${provider === 'webgpu' ? 'WebGPU' : 'WASM-CPU'})`,
    passLabel: (pass: number, scale: number) => `Durchlauf ${pass}/2 (${scale}×)`,
    refining: 'Verfeinere Kantendetails …',
    cancelled: 'Hochskalieren abgebrochen. Es wurde keine Teildatei behalten.',
    tooLarge: 'Das Ergebnis wäre für eine sichere Verarbeitung auf diesem Gerät zu groß.',
    dimensions: 'Ergebnis',
    autoFitted: (w: number, h: number) => `Arbeitsgröße automatisch auf ${w} × ${h} px angepasst`,
    downscaledSource: (origW: number, origH: number, w: number, h: number) =>
      `Quelle von ${origW} × ${origH} auf ${w} × ${h} px Arbeitsgröße reduziert.`,
    failed: 'Das Bild konnte auf diesem Gerät nicht hochskaliert werden.',
    complete: (provider: UpscaleExecutionProvider, scale: UpscaleScale) =>
      `Bild lokal ${scale}× hochskaliert (${provider === 'webgpu' ? 'WebGPU' : 'WASM-CPU'}). Ziehe den Regler zum Vergleichen oder lade es herunter.`,
    preview: 'Ausgewähltes Ausgangsbild',
    compareBefore: 'VORHER',
    compareAfter: (scale: UpscaleScale) => `NACHHER (${scale}×)`,
    compareAria: 'Vorher-Nachher-Vergleich der Hochskalierung',
    compareHint: 'Bild oder Regler ziehen für Vorher/Nachher-Vergleich',
    privacy: 'Modell und Bildverarbeitung laufen im Hintergrund-Worker auf diesem Gerät. Das Bild wird nicht hochgeladen.',
    limits: 'Akzeptiert Fotos bis 50 MP / 8192 px. 2× bis 4096 px Eingabe, 4× passt automatisch auf max. 2048 px Eingabe an (Ausgabe bis 8192 px / 64 MP). Kacheln werden einzeln gestreamt.',
    model: 'Modell: AMD RyzenAI SESR 2× (ein Durchlauf für 2×, 2-stufige Kaskade für 4×) · Apache-2.0. Läuft im dedizierten Web Worker mit WebGPU oder ONNX Runtime WASM.',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="upscale-file"><b>${copy.choose}</b>HEIC · JPG · PNG · WebP · AVIF</label>
    <input class="visually-hidden" id="upscale-file" type="file" accept="image/*,.heic,.heif,.avif">
    <div class="filelist" id="upscale-list"></div>
    <div class="upscale-preview-wrap" id="upscale-source-wrap" hidden></div>
    <div class="upscale-options">
      <div class="field">
        <label class="lbl" for="upscale-scale">${copy.scale}</label>
        <select id="upscale-scale">
          <option value="2">${copy.scale2x}</option>
          <option value="4">${copy.scale4x}</option>
        </select>
      </div>
      <div class="field">
        <label class="lbl" for="upscale-detail">${copy.detail}</label>
        <select id="upscale-detail">
          <option value="none">${copy.detailNone}</option>
          <option value="crisp">${copy.detailCrisp}</option>
          <option value="strong">${copy.detailStrong}</option>
        </select>
      </div>
      <div class="field">
        <label class="lbl" for="upscale-format">${copy.format}</label>
        <select id="upscale-format">
          <option value="jpg">JPG</option>
          <option value="png">PNG</option>
          <option value="webp">WebP</option>
        </select>
      </div>
    </div>
    <p class="license-note" id="upscale-dimensions"></p>
    <div class="btn-row">
      <button class="btn" id="upscale-go" type="button" disabled>${copy.upscale}</button>
      <button class="btn ghost upscale-cancel" id="upscale-cancel" type="button" hidden>${copy.cancel}</button>
    </div>
    <progress class="upscale-progress" id="upscale-progress" max="1" value="0" aria-label="${en ? 'Upscaling locally' : 'Skaliere lokal hoch'}" hidden></progress>
    <div class="status" id="upscale-status" role="status">${copy.checking}</div>
    <div class="upscale-preview-wrap" id="upscale-result-wrap" hidden></div>
    <div class="result" id="upscale-result"></div>
    <p class="license-note">${copy.privacy}</p>
    <p class="license-note">${copy.limits}</p>
    <p class="license-note">${copy.model}</p>
  `)

  const input = required<HTMLInputElement>(root, '#upscale-file')
  const list = required<HTMLElement>(root, '#upscale-list')
  const sourceWrap = required<HTMLElement>(root, '#upscale-source-wrap')
  const scaleSelect = required<HTMLSelectElement>(root, '#upscale-scale')
  const detailSelect = required<HTMLSelectElement>(root, '#upscale-detail')
  const formatSelect = required<HTMLSelectElement>(root, '#upscale-format')
  const dimensionNote = required<HTMLElement>(root, '#upscale-dimensions')
  const button = required<HTMLButtonElement>(root, '#upscale-go')
  const cancelButton = required<HTMLButtonElement>(root, '#upscale-cancel')
  const progress = required<HTMLProgressElement>(root, '#upscale-progress')
  const status = required<HTMLElement>(root, '#upscale-status')
  const resultWrap = required<HTMLElement>(root, '#upscale-result-wrap')
  const result = required<HTMLElement>(root, '#upscale-result')

  if (context.params.scale === '4') {
    scaleSelect.value = '4'
    detailSelect.value = 'crisp'
  }
  if (context.params.detail === 'none' || context.params.detail === 'crisp' || context.params.detail === 'strong') {
    detailSelect.value = context.params.detail
  }

  let file: File | null = null
  let sourceCanvas: HTMLCanvasElement | null = null
  let comparisonBefore: HTMLCanvasElement | null = null
  let comparisonAfter: HTMLCanvasElement | null = null
  let comparisonSlider: BeforeAfterController | null = null
  let downscaledNotice = ''
  let detailTouched = false
  const capable = typeof WebAssembly === 'object' && typeof WebAssembly.validate === 'function' && typeof Worker === 'function'
  let processing = false
  let cancelRequested = false
  let destroyed = false
  let operation = 0
  let workerClient: UpscaleWorkerClient | null = null
  let workerInitPromise: Promise<UpscaleWorkerClient> | null = null

  setStatus(status, capable ? copy.ready : copy.unsupported, !capable)

  input.addEventListener('change', handleFileChange)
  scaleSelect.addEventListener('change', handleScaleChange)
  detailSelect.addEventListener('change', handleDetailChange)
  formatSelect.addEventListener('change', handleOptionChange)
  button.addEventListener('click', handleUpscale)
  cancelButton.addEventListener('click', () => {
    cancelRequested = true
    cancelButton.disabled = true
    terminateWorker()
  })

  function handleScaleChange(): void {
    if (processing) return
    if (!detailTouched) {
      detailSelect.value = selectedScale() === 4 ? 'crisp' : 'none'
    }
    handleOptionChange()
  }

  function handleDetailChange(): void {
    detailTouched = true
    handleOptionChange()
  }

  async function handleFileChange(): Promise<void> {
    const currentOperation = ++operation
    file = input.files?.[0] ?? null
    cancelRequested = false
    downscaledNotice = ''
    clearSource()
    clearOutput()
    renderFileList(list, file ? [file] : [])
    dimensionNote.textContent = ''
    if (!file) {
      updateButton()
      if (capable) setStatus(status, workerClient ? copy.readyLoaded(workerClient.provider) : copy.ready)
      return
    }
    setStatus(status, copy.loadingImage)
    updateButton()
    const selected = file
    try {
      if (selected.size > MAX_UPSCALE_INPUT_BYTES) throw new UpscaleInputLimitError()
      const decoded = await decodeImage(selected, { maxInputBytes: MAX_UPSCALE_INPUT_BYTES, oversizePolicy: 'downscale' })
      try {
        if (destroyed || currentOperation !== operation || file !== selected) return
        sourceCanvas = toCanvas(decoded)
        sourceCanvas.className = 'image-preview'
        sourceCanvas.setAttribute('aria-label', copy.preview)
        sourceWrap.replaceChildren(sourceCanvas)
        sourceWrap.hidden = false
        if (decoded.wasDownscaled) {
          downscaledNotice = copy.downscaledSource(decoded.originalWidth, decoded.originalHeight, decoded.width, decoded.height)
        }
        if (context.params.format !== 'jpg' && context.params.format !== 'png' && context.params.format !== 'webp') {
          formatSelect.value = /png|webp/i.test(selected.type) ? 'png' : 'jpg'
        }
        setStatus(status, capable ? (downscaledNotice || (workerClient ? copy.readyLoaded(workerClient.provider) : copy.ready)) : status.textContent ?? '')
        updateDimensions()
      } finally {
        decoded.dispose()
      }
    } catch (error) {
      if (destroyed || currentOperation !== operation) return
      if (error instanceof UpscaleInputLimitError) setStatus(status, copy.inputTooLarge, true)
      else if (error instanceof UpscaleResultLimitError) setStatus(status, copy.tooLarge, true)
      else setStatus(status, en ? `Error: ${copy.failed}` : `Fehler: ${error instanceof Error ? error.message : copy.failed}`, true)
    } finally {
      if (!destroyed && currentOperation === operation) updateButton()
    }
  }

  function handleOptionChange(): void {
    if (processing) return
    clearOutput()
    updateDimensions()
    updateButton()
  }

  function updateDimensions(): boolean {
    if (!sourceCanvas) {
      dimensionNote.textContent = ''
      return false
    }
    const scale = selectedScale()
    const fit = fitUpscaleWorkingSize(sourceCanvas.width, sourceCanvas.height, scale)
    const dimensions = upscaleDimensions(fit.width, fit.height, scale)
    const fitText = fit.wasFitted ? ` · ${copy.autoFitted(fit.width, fit.height)}` : ''
    dimensionNote.textContent = `${copy.dimensions}: ${dimensions.width} × ${dimensions.height} px (${scale}×${fitText})`
    const safe = isUpscaleOutputSafe(fit.width, fit.height, scale)
    if (!safe) setStatus(status, `${copy.tooLarge} ${copy.dimensions}: ${dimensions.width} × ${dimensions.height} px.`, true)
    else if (capable && !processing && !result.dataset.resultReady) {
      setStatus(status, downscaledNotice || (workerClient ? copy.readyLoaded(workerClient.provider) : copy.ready))
    }
    return safe
  }

  async function runSesrPass(
    passSource: HTMLCanvasElement,
    passOutput: HTMLCanvasElement,
    tileCanvas: HTMLCanvasElement,
    tileContext: CanvasRenderingContext2D,
    client: UpscaleWorkerClient,
    currentOperation: number,
    passLabel: string,
    doneBefore: number,
    totalTiles: number,
  ): Promise<number> {
    const outputContext = passOutput.getContext('2d', { alpha: true })
    const sourceContext = passSource.getContext('2d', { willReadFrequently: true })
    if (!outputContext || !sourceContext) throw new Error(copy.failed)
    outputContext.imageSmoothingEnabled = true
    outputContext.imageSmoothingQuality = 'high'

    const tiles = createUpscaleTilePlan(passSource.width, passSource.height)
    for (let index = 0; index < tiles.length; index += 1) {
      throwIfStopped(currentOperation)
      const tile = tiles[index]
      const region = tileSourceRegion(tile, passSource.width, passSource.height)
      const pixels = sourceContext.getImageData(region.x, region.y, region.width, region.height)
      const sourceCore = sourceContext.getImageData(tile.x, tile.y, tile.width, tile.height)
      const inputData = imageDataToNchw(pixels.data, region, tile)
      const inferred = await client.runTile(inputData, tile.inputWidth, tile.inputHeight)
      throwIfStopped(currentOperation)
      const rgba = tensorToRgbaCore(inferred.output, inferred.width, inferred.height, sourceCore.data, tile)
      tileCanvas.width = rgba.width
      tileCanvas.height = rgba.height
      const tileImage = tileContext.createImageData(rgba.width, rgba.height)
      tileImage.data.set(rgba.data)
      tileContext.putImageData(tileImage, 0, 0)
      outputContext.drawImage(
        tileCanvas,
        0,
        0,
        rgba.width,
        rgba.height,
        tile.x * 2,
        tile.y * 2,
        tile.width * 2,
        tile.height * 2,
      )
      const completed = doneBefore + index + 1
      progress.value = completed / totalTiles
      setStatus(status, `${passLabel} · ${index + 1}/${tiles.length}`)
    }
    return tiles.length
  }

  async function handleUpscale(): Promise<void> {
    const selectedFile = file
    const selectedSource = sourceCanvas
    if (!selectedFile || !selectedSource || !capable || !updateDimensions()) return
    const currentOperation = ++operation
    const scale = selectedScale()
    const detail = selectedDetail()
    const format = formatSelect.value === 'png' ? 'image/png' : formatSelect.value === 'webp' ? 'image/webp' : 'image/jpeg'
    const fit = fitUpscaleWorkingSize(selectedSource.width, selectedSource.height, scale)
    const dimensions = upscaleDimensions(fit.width, fit.height, scale)
    processing = true
    cancelRequested = false
    input.disabled = true
    scaleSelect.disabled = true
    detailSelect.disabled = true
    formatSelect.disabled = true
    cancelButton.hidden = false
    cancelButton.disabled = false
    progress.hidden = false
    progress.value = 0
    root.setAttribute('aria-busy', 'true')
    clearOutput()
    updateButton()

    let workingCanvas: HTMLCanvasElement | null = null
    let midCanvas: HTMLCanvasElement | null = null
    let outputCanvas: HTMLCanvasElement | null = null
    let tileCanvas: HTMLCanvasElement | null = null
    try {
      setStatus(status, copy.loadingModel)
      const client = await getWorkerClient()
      throwIfStopped(currentOperation)

      let activeSource = selectedSource
      if (fit.wasFitted) {
        workingCanvas = document.createElement('canvas')
        workingCanvas.width = fit.width
        workingCanvas.height = fit.height
        const workCtx = workingCanvas.getContext('2d', { alpha: true })
        if (!workCtx) throw new Error(copy.failed)
        workCtx.imageSmoothingEnabled = true
        workCtx.imageSmoothingQuality = 'high'
        workCtx.drawImage(selectedSource, 0, 0, fit.width, fit.height)
        activeSource = workingCanvas
      }

      tileCanvas = document.createElement('canvas')
      const tileContext = tileCanvas.getContext('2d', { alpha: true })
      if (!tileContext) throw new Error(copy.failed)

      outputCanvas = document.createElement('canvas')
      outputCanvas.width = dimensions.width
      outputCanvas.height = dimensions.height

      const pass1Tiles = createUpscaleTilePlan(activeSource.width, activeSource.height)
      if (scale === 2) {
        await runSesrPass(
          activeSource,
          outputCanvas,
          tileCanvas,
          tileContext,
          client,
          currentOperation,
          copy.processing(client.provider),
          0,
          pass1Tiles.length,
        )
      } else {
        midCanvas = document.createElement('canvas')
        midCanvas.width = activeSource.width * 2
        midCanvas.height = activeSource.height * 2
        const pass2Tiles = createUpscaleTilePlan(midCanvas.width, midCanvas.height)
        const totalTiles = pass1Tiles.length + pass2Tiles.length
        const donePass1 = await runSesrPass(
          activeSource,
          midCanvas,
          tileCanvas,
          tileContext,
          client,
          currentOperation,
          `${copy.processing(client.provider)} · ${copy.passLabel(1, 2)}`,
          0,
          totalTiles,
        )
        await runSesrPass(
          midCanvas,
          outputCanvas,
          tileCanvas,
          tileContext,
          client,
          currentOperation,
          `${copy.processing(client.provider)} · ${copy.passLabel(2, 4)}`,
          donePass1,
          totalTiles,
        )
        releaseCanvas(midCanvas)
        midCanvas = null
      }

      if (detail !== 'none') {
        throwIfStopped(currentOperation)
        setStatus(status, copy.refining)
        const outCtx = outputCanvas.getContext('2d', { willReadFrequently: true })
        if (outCtx) {
          const imgData = outCtx.getImageData(0, 0, outputCanvas.width, outputCanvas.height)
          applyDetailBoost(imgData.data, outputCanvas.width, outputCanvas.height, detail)
          outCtx.putImageData(imgData, 0, 0)
        }
      }

      if (format === 'image/jpeg') fillJpegBackground(outputCanvas)
      const blob = await canvasBlob(outputCanvas, format, format === 'image/png' ? undefined : .92)
      throwIfStopped(currentOperation)

      comparisonBefore = createScaledCopy(activeSource, 1600)
      comparisonAfter = createScaledCopy(outputCanvas, 1600)
      comparisonSlider = createBeforeAfterSlider({
        before: comparisonBefore,
        after: comparisonAfter,
        beforeLabel: copy.compareBefore,
        afterLabel: copy.compareAfter(scale),
        ariaLabel: copy.compareAria,
        hintText: copy.compareHint,
      })
      resultWrap.replaceChildren(comparisonSlider.element)
      resultWrap.hidden = false

      const extension = format === 'image/png' ? 'png' : format === 'image/webp' ? 'webp' : 'jpg'
      const suffix = `${en ? `-upscaled-${scale}x` : `-hochskaliert-${scale}x`}.${extension}`
      renderResults(result, [{
        blob,
        name: replaceExtension(selectedFile.name, suffix),
        description: `${dimensions.width} × ${dimensions.height} px · ${fmtKB(blob.size)} · ${scale}× · ${client.provider === 'webgpu' ? 'WebGPU' : 'WASM'}`,
      }])
      setStatus(status, copy.complete(client.provider, scale))
    } catch (error) {
      if (destroyed || currentOperation !== operation) return
      if (error instanceof UpscaleCancelledError || cancelRequested) setStatus(status, copy.cancelled)
      else setStatus(status, en ? `Error: ${copy.failed}` : `Fehler: ${error instanceof Error ? error.message : copy.failed}`, true)
    } finally {
      releaseCanvas(tileCanvas)
      releaseCanvas(midCanvas)
      releaseCanvas(outputCanvas)
      releaseCanvas(workingCanvas)
      if (!destroyed && currentOperation === operation) {
        processing = false
        input.disabled = false
        scaleSelect.disabled = false
        detailSelect.disabled = false
        formatSelect.disabled = false
        cancelButton.hidden = true
        cancelButton.disabled = false
        progress.hidden = true
        root.setAttribute('aria-busy', 'false')
        updateButton()
      }
    }
  }

  function getWorkerClient(): Promise<UpscaleWorkerClient> {
    if (workerClient) return Promise.resolve(workerClient)
    if (workerInitPromise) return workerInitPromise
    workerInitPromise = createUpscaleWorkerClient().then((client) => {
      if (destroyed || cancelRequested) {
        client.terminate()
        throw new UpscaleCancelledError()
      }
      workerClient = client
      return client
    }).catch((error) => {
      workerInitPromise = null
      throw error
    })
    return workerInitPromise
  }

  function terminateWorker(): void {
    workerClient?.terminate()
    workerClient = null
    workerInitPromise = null
  }

  function throwIfStopped(currentOperation: number): void {
    if (destroyed || currentOperation !== operation || cancelRequested) throw new UpscaleCancelledError()
  }

  function selectedScale(): UpscaleScale {
    return scaleSelect.value === '4' ? 4 : 2
  }

  function selectedDetail(): UpscaleDetailBoost {
    if (detailSelect.value === 'strong') return 'strong'
    if (detailSelect.value === 'crisp') return 'crisp'
    return 'none'
  }

  function updateButton(): void {
    const source = sourceCanvas
    const fit = source ? fitUpscaleWorkingSize(source.width, source.height, selectedScale()) : null
    const safe = Boolean(fit && isUpscaleOutputSafe(fit.width, fit.height, selectedScale()))
    button.disabled = processing || !file || !sourceCanvas || !capable || !safe
  }

  function clearSource(): void {
    releaseCanvas(sourceCanvas)
    sourceCanvas = null
    sourceWrap.replaceChildren()
    sourceWrap.hidden = true
  }

  function clearOutput(): void {
    clearResults(result)
    comparisonSlider?.destroy()
    comparisonSlider = null
    releaseCanvas(comparisonBefore)
    comparisonBefore = null
    releaseCanvas(comparisonAfter)
    comparisonAfter = null
    resultWrap.replaceChildren()
    resultWrap.hidden = true
  }

  return () => {
    destroyed = true
    operation += 1
    cancelRequested = true
    input.removeEventListener('change', handleFileChange)
    scaleSelect.removeEventListener('change', handleScaleChange)
    detailSelect.removeEventListener('change', handleDetailChange)
    formatSelect.removeEventListener('change', handleOptionChange)
    button.removeEventListener('click', handleUpscale)
    clearSource()
    clearOutput()
    terminateWorker()
  }
}

function createUpscaleWorkerClient(): Promise<UpscaleWorkerClient> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../workers/upscale.worker.ts', import.meta.url), {
      type: 'module',
      name: 'without-upscale',
    })
    let nextId = 1
    let initSettled = false
    const pendingTiles = new Map<number, {
      resolve: (value: { output: Float32Array; width: number; height: number }) => void
      reject: (reason: unknown) => void
    }>()

    const failAll = (reason: Error): void => {
      if (!initSettled) {
        initSettled = true
        reject(reason)
      }
      for (const entry of pendingTiles.values()) entry.reject(reason)
      pendingTiles.clear()
    }

    worker.onmessage = ({ data }: MessageEvent<UpscaleWorkerResponse>) => {
      if (data.kind === 'init') {
        if (initSettled) return
        initSettled = true
        if (!data.ok) {
          worker.terminate()
          reject(new Error(data.message))
          return
        }
        resolve({
          provider: data.provider,
          runTile(input, width, height) {
            return new Promise((res, rej) => {
              const id = nextId++
              pendingTiles.set(id, { resolve: res, reject: rej })
              const copy = new Float32Array(input)
              worker.postMessage({ kind: 'tile', id, input: copy.buffer, inputWidth: width, inputHeight: height }, [copy.buffer])
            })
          },
          terminate() {
            failAll(new UpscaleCancelledError())
            worker.terminate()
          },
        })
        return
      }
      if (data.kind === 'tile' && typeof data.id === 'number') {
        const entry = pendingTiles.get(data.id)
        if (!entry) return
        pendingTiles.delete(data.id)
        if (!data.ok) entry.reject(new Error(data.message))
        else entry.resolve({ output: new Float32Array(data.output), width: data.width, height: data.height })
      }
    }

    worker.onerror = () => {
      worker.terminate()
      failAll(new Error('Local upscale worker failed.'))
    }

    worker.postMessage({ kind: 'init', preferWebGpu: true })
  })
}

class UpscaleCancelledError extends Error {}
class UpscaleInputLimitError extends Error {}
class UpscaleResultLimitError extends Error {}
