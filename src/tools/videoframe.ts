import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import {
  clearResultDownloads,
  createResultDownload,
  fmtKB,
  replaceExtension,
  type DownloadResult,
} from '../utils/files'
import { canvasBlob, fillJpegBackground, releaseCanvas } from '../utils/image'
import {
  FRAME_STEP_SECONDS,
  computeBurstTimestamps,
  computeSafeFrameDimensions,
  formatFrameTimestamp,
  formatToMime,
  formatToQuality,
  frameFilename,
  stepTimestamp,
  type VideoFrameFormat,
} from '../utils/video-frame'
import { createZipBundleResult } from '../utils/zip-bundle'

interface CapturedFrame {
  id: number
  timestamp: number
  width: number
  height: number
  format: VideoFrameFormat
  blob: Blob
  pngBlob?: Blob
  filename: string
  previewUrl: string
}

const BURST_FRAME_COUNT = 6

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    dropTitle: 'Choose a video or drop it here',
    dropSub: 'MP4 · WebM · MOV · M4V · 100% local in your browser',
    resolutionLabel: 'Resolution',
    timestampLabel: 'Timestamp',
    formatLabel: 'Output format',
    formatPng: 'PNG (lossless)',
    formatJpg: 'JPG (95%)',
    formatWebp: 'WebP',
    stepBackSec: '-1 s',
    stepBackFrame: '-~1 frame',
    stepFwdFrame: '+~1 frame',
    stepFwdSec: '+1 s',
    scrubLabel: 'Scrub timeline',
    captureBtn: 'Capture current frame (full res)',
    burstBtn: 'Extract 6 evenly spaced stills (ZIP)',
    cancelBtn: 'Cancel',
    clearBtn: 'Clear stills',
    downloadZipLabel: (count: number, size: string) => `Download all (${count} stills · ZIP · ${size})`,
    downloadLabel: 'Download',
    copyPngLabel: 'Copy PNG',
    copiedPng: 'PNG copied to clipboard.',
    copyUnsupported: 'Clipboard image copy is not supported in this browser — use Download instead.',
    copyFailed: 'Could not copy PNG to clipboard — use Download instead.',
    loaded: (name: string, w: number, h: number, dur: string) =>
      `Loaded ${name} (${w} × ${h} px · ${dur}).`,
    videoError: 'Could not load this video in your browser. Please try an MP4, WebM, or MOV file.',
    noVideo: 'Please load a video first.',
    captured: (ts: string, w: number, h: number, size: string) =>
      `Captured frame at ${ts} (${w} × ${h} px · ${size}).`,
    burstProgress: (done: number, total: number, ts: string) =>
      `Extracting still ${done}/${total} (${ts})…`,
    burstPacking: 'Bundling ZIP archive…',
    burstDone: (count: number) => `Extracted ${count} full-resolution stills. ZIP archive is ready.`,
    burstCancelled: 'Extraction cancelled.',
    captureFailed: 'Could not capture frame from video.',
    cleared: 'Captured stills cleared.',
  } : {
    dropTitle: 'Video wählen oder hier ablegen',
    dropSub: 'MP4 · WebM · MOV · M4V · 100 % lokal im Browser',
    resolutionLabel: 'Auflösung',
    timestampLabel: 'Zeitstempel',
    formatLabel: 'Ausgabeformat',
    formatPng: 'PNG (verlustfrei)',
    formatJpg: 'JPG (95 %)',
    formatWebp: 'WebP',
    stepBackSec: '-1 s',
    stepBackFrame: '-~1 Frame',
    stepFwdFrame: '+~1 Frame',
    stepFwdSec: '+1 s',
    scrubLabel: 'Zeitachse bewegen',
    captureBtn: 'Aktuelles Bild speichern (volle Auflösung)',
    burstBtn: '6 gleichmäßige Standbilder extrahieren (ZIP)',
    cancelBtn: 'Abbrechen',
    clearBtn: 'Standbilder leeren',
    downloadZipLabel: (count: number, size: string) => `Alle herunterladen (${count} Bilder · ZIP · ${size})`,
    downloadLabel: 'Herunterladen',
    copyPngLabel: 'PNG kopieren',
    copiedPng: 'PNG in die Zwischenablage kopiert.',
    copyUnsupported: 'Bild-Kopieren wird in diesem Browser nicht unterstützt — bitte herunterladen.',
    copyFailed: 'PNG konnte nicht kopiert werden — bitte herunterladen.',
    loaded: (name: string, w: number, h: number, dur: string) =>
      `${name} geladen (${w} × ${h} px · ${dur}).`,
    videoError: 'Video konnte im Browser nicht geladen werden. Bitte eine MP4-, WebM- oder MOV-Datei wählen.',
    noVideo: 'Bitte zuerst ein Video laden.',
    captured: (ts: string, w: number, h: number, size: string) =>
      `Standbild bei ${ts} aufgenommen (${w} × ${h} px · ${size}).`,
    burstProgress: (done: number, total: number, ts: string) =>
      `Extrahiere Standbild ${done}/${total} (${ts})…`,
    burstPacking: 'Erstelle ZIP-Archiv…',
    burstDone: (count: number) => `${count} Standbilder in voller Auflösung extrahiert. ZIP-Archiv ist bereit.`,
    burstCancelled: 'Extraktion abgebrochen.',
    captureFailed: 'Standbild konnte nicht aufgenommen werden.',
    cleared: 'Standbilder geleert.',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="vf-file" id="vf-drop"><b>${copy.dropTitle}</b>${copy.dropSub}</label>
    <input class="visually-hidden" id="vf-file" type="file" accept="video/*,.mp4,.webm,.mov,.m4v">
    <div id="vf-workspace" hidden>
      <video id="vf-video" controls muted playsinline preload="auto"></video>
      <div class="row" id="vf-meta-row">
        <div class="frow">
          <span class="fl">${copy.resolutionLabel}</span>
          <strong id="vf-resolution">—</strong>
        </div>
        <div class="frow">
          <span class="fl">${copy.timestampLabel}</span>
          <strong id="vf-timestamp">00:00.000</strong>
        </div>
        <div class="frow">
          <label class="fl" for="vf-format">${copy.formatLabel}</label>
          <select id="vf-format">
            <option value="png">${copy.formatPng}</option>
            <option value="jpg">${copy.formatJpg}</option>
            <option value="webp">${copy.formatWebp}</option>
          </select>
        </div>
      </div>
      <div class="frow">
        <label class="fl" for="vf-scrub">${copy.scrubLabel}</label>
        <input id="vf-scrub" type="range" min="0" max="0" step="0.001" value="0" disabled>
      </div>
      <div class="btn-row" id="vf-stepper">
        <button class="btn ghost" id="vf-step-back-sec" type="button" disabled>${copy.stepBackSec}</button>
        <button class="btn ghost" id="vf-step-back-frame" type="button" disabled>${copy.stepBackFrame}</button>
        <button class="btn ghost" id="vf-step-fwd-frame" type="button" disabled>${copy.stepFwdFrame}</button>
        <button class="btn ghost" id="vf-step-fwd-sec" type="button" disabled>${copy.stepFwdSec}</button>
      </div>
      <div class="btn-row" id="vf-primary-actions">
        <button class="btn" id="vf-capture" type="button" disabled>${copy.captureBtn}</button>
        <button class="btn ghost" id="vf-burst" type="button" disabled>${copy.burstBtn}</button>
        <button class="btn ghost" id="vf-cancel" type="button" hidden>${copy.cancelBtn}</button>
      </div>
    </div>
    <div class="status" id="vf-status" role="status"></div>
    <div class="result" id="vf-result" aria-live="polite">
      <div class="btn-row" id="vf-zip-row"></div>
      <div id="vf-gallery"></div>
    </div>
  `)

  const fileInput = required<HTMLInputElement>(root, '#vf-file')
  const dropZone = required<HTMLElement>(root, '#vf-drop')
  const workspace = required<HTMLElement>(root, '#vf-workspace')
  const video = required<HTMLVideoElement>(root, '#vf-video')
  const resolutionEl = required<HTMLElement>(root, '#vf-resolution')
  const timestampEl = required<HTMLElement>(root, '#vf-timestamp')
  const formatSelect = required<HTMLSelectElement>(root, '#vf-format')
  const scrubInput = required<HTMLInputElement>(root, '#vf-scrub')
  const stepBackSecBtn = required<HTMLButtonElement>(root, '#vf-step-back-sec')
  const stepBackFrameBtn = required<HTMLButtonElement>(root, '#vf-step-back-frame')
  const stepFwdFrameBtn = required<HTMLButtonElement>(root, '#vf-step-fwd-frame')
  const stepFwdSecBtn = required<HTMLButtonElement>(root, '#vf-step-fwd-sec')
  const captureBtn = required<HTMLButtonElement>(root, '#vf-capture')
  const burstBtn = required<HTMLButtonElement>(root, '#vf-burst')
  const cancelBtn = required<HTMLButtonElement>(root, '#vf-cancel')
  const statusEl = required<HTMLElement>(root, '#vf-status')
  const resultEl = required<HTMLElement>(root, '#vf-result')
  const zipRow = required<HTMLElement>(root, '#vf-zip-row')
  const galleryEl = required<HTMLElement>(root, '#vf-gallery')

  let disposed = false
  let videoUrl: string | null = null
  let currentFileName = 'video.mp4'
  let videoReady = false
  let burstAbort: AbortController | null = null
  let nextFrameId = 1
  const capturedFrames: CapturedFrame[] = []

  const getSelectedFormat = (): VideoFrameFormat => {
    const val = formatSelect.value
    if (val === 'jpg' || val === 'webp') return val
    return 'png'
  }

  const setControlsEnabled = (enabled: boolean): void => {
    scrubInput.disabled = !enabled
    stepBackSecBtn.disabled = !enabled
    stepBackFrameBtn.disabled = !enabled
    stepFwdFrameBtn.disabled = !enabled
    stepFwdSecBtn.disabled = !enabled
    captureBtn.disabled = !enabled
    burstBtn.disabled = !enabled
  }

  const syncTimelineUi = (): void => {
    const current = Number.isFinite(video.currentTime) ? video.currentTime : 0
    timestampEl.textContent = formatFrameTimestamp(current)
    if (Number.isFinite(video.duration) && video.duration > 0) {
      scrubInput.max = String(video.duration)
      scrubInput.value = String(Math.min(video.duration, Math.max(0, current)))
    }
  }

  const revokeVideoUrl = (): void => {
    if (!videoUrl) return
    URL.revokeObjectURL(videoUrl)
    videoUrl = null
  }

  const clearGallery = (): void => {
    for (const frame of capturedFrames) {
      URL.revokeObjectURL(frame.previewUrl)
    }
    capturedFrames.length = 0
    clearResultDownloads(resultEl)
    zipRow.replaceChildren()
    galleryEl.replaceChildren()
    resultEl.classList.remove('show')
    delete resultEl.dataset.resultReady
  }

  const copyFrameAsPng = async (frame: CapturedFrame): Promise<void> => {
    if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
      setStatus(statusEl, copy.copyUnsupported, true)
      return
    }
    try {
      const pngBlob = frame.pngBlob ?? (frame.format === 'png' ? frame.blob : await blobToPng(frame.blob))
      frame.pngBlob = pngBlob
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })])
      setStatus(statusEl, copy.copiedPng)
    } catch {
      setStatus(statusEl, copy.copyFailed, true)
    }
  }

  const renderGallery = (zipResult: DownloadResult | null = null): void => {
    clearResultDownloads(resultEl)
    zipRow.replaceChildren()
    galleryEl.replaceChildren()

    if (capturedFrames.length === 0) {
      resultEl.classList.remove('show')
      delete resultEl.dataset.resultReady
      return
    }

    if (zipResult) {
      const zipAnchor = createResultDownload(resultEl, zipResult.blob, zipResult.name, {
        id: 'vf-zip-download',
        label: copy.downloadZipLabel(capturedFrames.length, fmtKB(zipResult.blob.size)),
      })
      zipRow.appendChild(zipAnchor)
    }

    const clearButton = document.createElement('button')
    clearButton.type = 'button'
    clearButton.className = 'btn ghost'
    clearButton.textContent = copy.clearBtn
    clearButton.addEventListener('click', () => {
      clearGallery()
      setStatus(statusEl, copy.cleared)
    })
    zipRow.appendChild(clearButton)

    capturedFrames.forEach((frame, index) => {
      const card = document.createElement('div')
      card.className = 'result-item'

      const thumb = document.createElement('img')
      thumb.src = frame.previewUrl
      thumb.alt = frame.filename
      thumb.loading = 'lazy'

      const title = document.createElement('div')
      title.className = 'rt'
      title.textContent = frame.filename

      const meta = document.createElement('div')
      meta.className = 'rd'
      meta.textContent = `${formatFrameTimestamp(frame.timestamp)} · ${frame.width} × ${frame.height} px · ${frame.format.toUpperCase()} · ${fmtKB(frame.blob.size)}`

      const actions = document.createElement('div')
      actions.className = 'btn-row'

      const downloadAnchor = createResultDownload(resultEl, frame.blob, frame.filename, {
        index: index + (zipResult ? 1 : 0),
        label: copy.downloadLabel,
      })

      const copyBtn = document.createElement('button')
      copyBtn.type = 'button'
      copyBtn.className = 'btn ghost'
      copyBtn.textContent = copy.copyPngLabel
      copyBtn.addEventListener('click', () => {
        void copyFrameAsPng(frame)
      })

      actions.append(downloadAnchor, copyBtn)
      card.append(thumb, title, meta, actions)
      galleryEl.appendChild(card)
    })

    resultEl.classList.add('show')
    resultEl.dataset.resultReady = 'true'
  }

  const captureCurrentVideoFrame = async (format: VideoFrameFormat): Promise<CapturedFrame> => {
    const rawW = video.videoWidth
    const rawH = video.videoHeight
    if (!rawW || !rawH) throw new Error(copy.captureFailed)

    const { width, height } = computeSafeFrameDimensions(rawW, rawH)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    try {
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error(copy.captureFailed)
      ctx.drawImage(video, 0, 0, width, height)
      if (format === 'jpg') fillJpegBackground(canvas)

      const mime = formatToMime(format)
      const quality = formatToQuality(format)
      const blob = await canvasBlob(canvas, mime, quality)
      const pngBlob = format === 'png' ? blob : undefined
      const timestamp = Number.isFinite(video.currentTime) ? video.currentTime : 0
      const filename = frameFilename(currentFileName, timestamp, format)
      const previewUrl = URL.createObjectURL(blob)

      return {
        id: nextFrameId++,
        timestamp,
        width,
        height,
        format,
        blob,
        pngBlob,
        filename,
        previewUrl,
      }
    } finally {
      releaseCanvas(canvas)
    }
  }

  const seekVideoTo = (targetSeconds: number, signal?: AbortSignal): Promise<void> => (
    new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('Operation aborted.', 'AbortError'))
        return
      }
      const duration = Number.isFinite(video.duration) ? video.duration : 0
      const clamped = Math.min(duration, Math.max(0, targetSeconds))
      if (Math.abs(video.currentTime - clamped) < 0.0005 && video.readyState >= 2) {
        resolve()
        return
      }

      const cleanup = (): void => {
        video.removeEventListener('seeked', onSeeked)
        video.removeEventListener('error', onError)
        signal?.removeEventListener('abort', onAbort)
      }
      const onSeeked = (): void => {
        cleanup()
        resolve()
      }
      const onError = (): void => {
        cleanup()
        reject(new Error(copy.captureFailed))
      }
      const onAbort = (): void => {
        cleanup()
        reject(new DOMException('Operation aborted.', 'AbortError'))
      }

      video.addEventListener('seeked', onSeeked, { once: true })
      video.addEventListener('error', onError, { once: true })
      signal?.addEventListener('abort', onAbort, { once: true })
      video.currentTime = clamped
    })
  )

  const refreshZipAndRender = async (signal?: AbortSignal): Promise<void> => {
    let zipResult: DownloadResult | null = null
    if (capturedFrames.length >= 2) {
      const items: DownloadResult[] = capturedFrames.map((frame) => ({
        blob: frame.blob,
        name: frame.filename,
        description: `${frame.width} × ${frame.height} px`,
      }))
      const archiveName = replaceExtension(currentFileName, '-frames.zip')
      zipResult = await createZipBundleResult(items, archiveName, locale, signal)
    }
    if (disposed) return
    renderGallery(zipResult)
  }

  const handleLoadFile = (file: File): void => {
    if (burstAbort) {
      burstAbort.abort()
      burstAbort = null
    }
    revokeVideoUrl()
    clearGallery()
    videoReady = false
    setControlsEnabled(false)
    currentFileName = file.name || 'video.mp4'
    videoUrl = URL.createObjectURL(file)
    video.src = videoUrl
    video.load()
    workspace.hidden = false
    setStatus(statusEl, '')
  }

  const onLoadedMetadata = (): void => {
    if (disposed) return
    videoReady = video.videoWidth > 0 && video.videoHeight > 0
    resolutionEl.textContent = `${video.videoWidth} × ${video.videoHeight} px`
    syncTimelineUi()
    setControlsEnabled(videoReady)
    if (videoReady) {
      setStatus(
        statusEl,
        copy.loaded(
          currentFileName,
          video.videoWidth,
          video.videoHeight,
          formatFrameTimestamp(video.duration),
        ),
      )
    }
  }

  const onVideoError = (): void => {
    if (disposed) return
    videoReady = false
    setControlsEnabled(false)
    setStatus(statusEl, copy.videoError, true)
  }

  const stepBy = (delta: number): void => {
    if (!videoReady) return
    video.pause()
    video.currentTime = stepTimestamp(video.currentTime, delta, video.duration)
    syncTimelineUi()
  }

  const handleCapture = async (): Promise<void> => {
    if (!videoReady) {
      setStatus(statusEl, copy.noVideo, true)
      return
    }
    setBusy(root, captureBtn, true)
    try {
      const format = getSelectedFormat()
      const frame = await captureCurrentVideoFrame(format)
      if (disposed) {
        URL.revokeObjectURL(frame.previewUrl)
        return
      }
      capturedFrames.unshift(frame)
      await refreshZipAndRender()
      setStatus(
        statusEl,
        copy.captured(formatFrameTimestamp(frame.timestamp), frame.width, frame.height, fmtKB(frame.blob.size)),
      )
    } catch {
      if (!disposed) setStatus(statusEl, copy.captureFailed, true)
    } finally {
      if (!disposed) setBusy(root, captureBtn, false)
    }
  }

  const handleBurst = async (): Promise<void> => {
    if (!videoReady || !Number.isFinite(video.duration) || video.duration <= 0) {
      setStatus(statusEl, copy.noVideo, true)
      return
    }
    const timestamps = computeBurstTimestamps(video.duration, BURST_FRAME_COUNT)
    if (timestamps.length === 0) return

    const controller = new AbortController()
    burstAbort = controller
    const previousTime = video.currentTime
    video.pause()

    setControlsEnabled(false)
    cancelBtn.hidden = false
    setBusy(root, burstBtn, true)

    try {
      const format = getSelectedFormat()
      const batch: CapturedFrame[] = []
      for (let i = 0; i < timestamps.length; i += 1) {
        if (controller.signal.aborted || disposed) {
          throw new DOMException('Operation aborted.', 'AbortError')
        }
        const ts = timestamps[i]
        setStatus(statusEl, copy.burstProgress(i + 1, timestamps.length, formatFrameTimestamp(ts)))
        await seekVideoTo(ts, controller.signal)
        const frame = await captureCurrentVideoFrame(format)
        batch.push(frame)
      }
      if (controller.signal.aborted || disposed) {
        for (const frame of batch) URL.revokeObjectURL(frame.previewUrl)
        throw new DOMException('Operation aborted.', 'AbortError')
      }

      capturedFrames.push(...batch)
      setStatus(statusEl, copy.burstPacking)
      await refreshZipAndRender(controller.signal)
      setStatus(statusEl, copy.burstDone(batch.length))
    } catch (error) {
      const aborted = error instanceof DOMException && error.name === 'AbortError'
      if (!disposed) {
        setStatus(statusEl, aborted ? copy.burstCancelled : copy.captureFailed, !aborted)
      }
    } finally {
      burstAbort = null
      cancelBtn.hidden = true
      if (!disposed) {
        setBusy(root, burstBtn, false)
        setControlsEnabled(videoReady)
        if (videoReady && Number.isFinite(previousTime)) {
          video.currentTime = previousTime
          syncTimelineUi()
        }
      }
    }
  }

  const onFileChange = (): void => {
    const file = fileInput.files?.[0]
    if (file) handleLoadFile(file)
  }

  const onDragOver = (event: DragEvent): void => {
    event.preventDefault()
    dropZone.classList.add('dragover')
  }

  const onDragLeave = (): void => {
    dropZone.classList.remove('dragover')
  }

  const onDrop = (event: DragEvent): void => {
    event.preventDefault()
    dropZone.classList.remove('dragover')
    const file = event.dataTransfer?.files?.[0]
    if (file) handleLoadFile(file)
  }

  const onScrubInput = (): void => {
    if (!videoReady) return
    const next = Number.parseFloat(scrubInput.value)
    if (!Number.isFinite(next)) return
    video.pause()
    video.currentTime = stepTimestamp(next, 0, video.duration)
    timestampEl.textContent = formatFrameTimestamp(video.currentTime)
  }

  fileInput.addEventListener('change', onFileChange)
  dropZone.addEventListener('dragover', onDragOver)
  dropZone.addEventListener('dragleave', onDragLeave)
  dropZone.addEventListener('drop', onDrop)
  video.addEventListener('loadedmetadata', onLoadedMetadata)
  video.addEventListener('timeupdate', syncTimelineUi)
  video.addEventListener('seeked', syncTimelineUi)
  video.addEventListener('error', onVideoError)
  scrubInput.addEventListener('input', onScrubInput)
  stepBackSecBtn.addEventListener('click', () => stepBy(-1))
  stepBackFrameBtn.addEventListener('click', () => stepBy(-FRAME_STEP_SECONDS))
  stepFwdFrameBtn.addEventListener('click', () => stepBy(FRAME_STEP_SECONDS))
  stepFwdSecBtn.addEventListener('click', () => stepBy(1))
  captureBtn.addEventListener('click', () => {
    void handleCapture()
  })
  burstBtn.addEventListener('click', () => {
    void handleBurst()
  })
  cancelBtn.addEventListener('click', () => {
    burstAbort?.abort()
  })

  return () => {
    disposed = true
    burstAbort?.abort()
    burstAbort = null
    video.pause()
    video.removeAttribute('src')
    video.load()
    revokeVideoUrl()
    clearGallery()
  }
}

async function blobToPng(blob: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas unavailable')
    ctx.drawImage(bitmap, 0, 0)
    return await canvasBlob(canvas, 'image/png')
  } finally {
    bitmap.close()
    releaseCanvas(canvas)
  }
}

export default { mount }
