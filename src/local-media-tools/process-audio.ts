import type { ToolContext } from '../types'
import { required } from '../utils/dom'
import { replaceExtension } from '../utils/files'
import { parseMediaTime } from '../utils/local-media-policy'
import {
  computeWaveformPeaks,
  decodeFileToAudioBuffer,
  drawWaveform,
  instantAudioCapabilities,
  processAudioInstant,
  supportsM4aEncoding,
} from '../utils/media-ui-audio'
import { mountBoundedAudioTool } from './mount'
import type { AudioToolOutput } from './types'

export type AudioOutputFormat = 'wav' | 'm4a'

export interface AudioProcessOptions {
  gainDb?: number
  fadeIn?: number
  fadeOut?: number
  format?: AudioOutputFormat
}

export interface AudioProcessPlan {
  start: number
  end: number
  normalize: boolean
  gainDb: number
  fadeIn: number
  fadeOut: number
  format: AudioOutputFormat
}

export function planAudioProcess(
  duration: number,
  startValue: string,
  endValue: string,
  normalize: boolean,
  options: AudioProcessOptions = {},
): AudioProcessPlan {
  const start = startValue.trim() ? parseMediaTime(startValue) : 0
  const end = endValue.trim() ? parseMediaTime(endValue) : duration
  if (start === null || end === null || !Number.isFinite(duration) || duration <= 0 || start < 0 || end <= start || end > duration + .001) {
    throw new RangeError('Choose a valid local audio range.')
  }
  const gainDb = options.gainDb ?? 0
  const fadeIn = options.fadeIn ?? 0
  const fadeOut = options.fadeOut ?? 0
  const format: AudioOutputFormat = options.format === 'm4a' ? 'm4a' : 'wav'
  if (!Number.isFinite(gainDb) || gainDb < -24 || gainDb > 24) {
    throw new RangeError('Gain must be between −24 dB and +24 dB.')
  }
  if (!Number.isFinite(fadeIn) || fadeIn < 0 || fadeIn > 60 || !Number.isFinite(fadeOut) || fadeOut < 0 || fadeOut > 60) {
    throw new RangeError('Fade durations must be between 0 and 60 seconds.')
  }
  return { start, end, normalize, gainDb, fadeIn, fadeOut, format }
}

/** Old links may still contain obsolete format parameters such as MP3. */
export function audioProcessPlatformNote(value: unknown, english: boolean): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined
  const lower = value.trim().toLowerCase()
  if (lower === 'wav' || lower === 'm4a') return undefined
  const requested = value.trim().slice(0, 16).toUpperCase()
  return english
    ? `The unsupported ${requested} format setting is ignored. This browser processor creates 16-bit PCM WAV or M4A (when WebCodecs audio encoding is supported).`
    : `Die nicht unterstützte Format-Einstellung ${requested} wird ignoriert. Diese Browser-Verarbeitung erstellt 16-Bit-PCM-WAV oder M4A (sofern WebCodecs-Audio-Encoding verfügbar ist).`
}

function formatSeconds(seconds: number): string {
  return Number(Math.max(0, seconds).toFixed(2)).toString()
}

function formatGainLabel(db: number): string {
  const rounded = Number(db.toFixed(1))
  return `${rounded > 0 ? '+' : ''}${rounded} dB`
}

export function mount(context: ToolContext): () => void {
  let cachedBuffer: AudioBuffer | null = null
  let cachedPeaks: Float32Array | null = null
  let currentDuration = 0
  let currentAudio: HTMLAudioElement | null = null
  let m4aOptionAdded = false

  const dispose = mountBoundedAudioTool(context, {
    id: 'audioprocess',
    capability: instantAudioCapabilities,
    controls: (prefix, english) => `
      <div class="audioprocess-waveform-wrap">
        <canvas class="preview-canvas" id="${prefix}-waveform" width="640" height="120" aria-label="${english ? 'Audio waveform preview with selected range' : 'Audiowellenform-Vorschau mit gewähltem Bereich'}"></canvas>
        <p class="audioprocess-time-hint">${english ? 'Drag across the waveform to select a trim range, or enter exact timestamps below.' : 'Ziehe über die Wellenform, um einen Schnittbereich zu wählen, oder gib unten exakte Zeiten ein.'}</p>
      </div>
      <div class="audioprocess-options">
        <label class="frow"><span class="fl">${english ? 'Start (optional)' : 'Start (optional)'}</span><input id="${prefix}-start" type="text" inputmode="decimal" autocomplete="off" placeholder="0"></label>
        <label class="frow"><span class="fl">${english ? 'End (optional)' : 'Ende (optional)'}</span><input id="${prefix}-end" type="text" inputmode="decimal" autocomplete="off" placeholder="m:ss"></label>
        <label class="frow"><span class="fl">${english ? 'Gain' : 'Verstärkung'} (<span id="${prefix}-gain-value">0 dB</span>)</span><input id="${prefix}-gain" type="range" min="-24" max="24" step="0.5" value="0"></label>
        <label class="frow"><span class="fl">${english ? 'Level' : 'Pegel'}</span><select id="${prefix}-volume"><option value="unchanged">${english ? 'Keep level' : 'Pegel behalten'}</option><option value="normalize">${english ? 'Normalize peak to −1 dBFS' : 'Spitze auf −1 dBFS normalisieren'}</option></select></label>
        <label class="frow"><span class="fl">${english ? 'Fade in (s)' : 'Einblenden (s)'}</span><input id="${prefix}-fadein" type="number" min="0" max="60" step="0.1" value="0"></label>
        <label class="frow"><span class="fl">${english ? 'Fade out (s)' : 'Ausblenden (s)'}</span><input id="${prefix}-fadeout" type="number" min="0" max="60" step="0.1" value="0"></label>
        <label class="frow"><span class="fl">${english ? 'Output format' : 'Ausgabeformat'}</span><select id="${prefix}-format"><option value="wav">WAV (16-bit PCM)</option></select></label>
      </div>
      <p class="audioprocess-note" id="${prefix}-info">${english ? 'Processes audio instantaneously offline using Web Audio (OfflineAudioContext) without real-time playback.' : 'Verarbeitet Audio sofort offline per Web Audio (OfflineAudioContext) ohne Echtzeit-Wiedergabe.'}</p>
      <p class="audioprocess-note" id="${prefix}-platform-note" hidden></p>
    `,
    initializeControls: (root, prefix, { params, locale }, invalidate) => {
      const english = locale === 'en'
      const waveform = required<HTMLCanvasElement>(root, `#${prefix}-waveform`)
      const start = required<HTMLInputElement>(root, `#${prefix}-start`)
      const end = required<HTMLInputElement>(root, `#${prefix}-end`)
      const gain = required<HTMLInputElement>(root, `#${prefix}-gain`)
      const gainValue = required<HTMLElement>(root, `#${prefix}-gain-value`)
      const fadeIn = required<HTMLInputElement>(root, `#${prefix}-fadein`)
      const fadeOut = required<HTMLInputElement>(root, `#${prefix}-fadeout`)
      const volume = required<HTMLSelectElement>(root, `#${prefix}-volume`)
      const format = required<HTMLSelectElement>(root, `#${prefix}-format`)
      const platformNote = required<HTMLElement>(root, `#${prefix}-platform-note`)

      if (typeof params.start === 'string') start.value = params.start
      if (typeof params.end === 'string') end.value = params.end
      volume.value = params.volume === 'normalize' ? 'normalize' : 'unchanged'
      gainValue.textContent = formatGainLabel(Number(gain.value))

      const requestedFormat = typeof params.format === 'string' ? params.format.trim().toLowerCase() : ''
      const message = audioProcessPlatformNote(params.format, english)
      if (message) {
        platformNote.hidden = false
        platformNote.textContent = message
      }

      // Probe WebCodecs audio encoding; only offer M4A when supported.
      void supportsM4aEncoding().then((supported) => {
        if (!supported) {
          if (requestedFormat === 'm4a') {
            platformNote.hidden = false
            platformNote.textContent = english
              ? 'M4A encoding is not supported in this browser; output will use 16-bit PCM WAV instead.'
              : 'M4A-Encoding wird in diesem Browser nicht unterstützt; die Ausgabe nutzt stattdessen 16-Bit-PCM-WAV.'
          }
          return
        }
        if (!m4aOptionAdded) {
          const opt = document.createElement('option')
          opt.value = 'm4a'
          opt.textContent = 'M4A (AAC / Opus)'
          format.appendChild(opt)
          m4aOptionAdded = true
        }
        if (requestedFormat === 'm4a') format.value = 'm4a'
      })

      const redrawWaveform = (): void => {
        if (!cachedPeaks || currentDuration <= 0) return
        const s = start.value.trim() ? (parseMediaTime(start.value) ?? 0) : 0
        const e = end.value.trim() ? (parseMediaTime(end.value) ?? currentDuration) : currentDuration
        const startFrac = Math.max(0, Math.min(1, s / currentDuration))
        const endFrac = Math.max(startFrac, Math.min(1, e / currentDuration))
        const playheadFrac = currentAudio && currentDuration > 0 ? currentAudio.currentTime / currentDuration : undefined
        drawWaveform(waveform, cachedPeaks, { startFrac, endFrac, playheadFrac })
      }

      gain.addEventListener('input', () => {
        gainValue.textContent = formatGainLabel(Number(gain.value))
        invalidate()
      })
      for (const element of [start, end]) {
        element.addEventListener('input', () => {
          redrawWaveform()
          invalidate()
        })
      }
      for (const element of [fadeIn, fadeOut, volume, format]) {
        element.addEventListener('input', invalidate)
        element.addEventListener('change', invalidate)
      }

      // Drag on waveform canvas to pick start/end range
      let dragAnchorFrac: number | null = null
      const fracFromPointer = (event: PointerEvent): number => {
        const rect = waveform.getBoundingClientRect()
        if (!rect.width) return 0
        return Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
      }
      waveform.addEventListener('pointerdown', (event) => {
        if (currentDuration <= 0) return
        waveform.setPointerCapture(event.pointerId)
        dragAnchorFrac = fracFromPointer(event)
      })
      waveform.addEventListener('pointermove', (event) => {
        if (dragAnchorFrac === null || currentDuration <= 0) return
        const currentFrac = fracFromPointer(event)
        const low = Math.min(dragAnchorFrac, currentFrac)
        const high = Math.max(dragAnchorFrac, currentFrac)
        if (high - low < 0.005) return
        start.value = formatSeconds(low * currentDuration)
        end.value = formatSeconds(high * currentDuration)
        redrawWaveform()
        invalidate()
      })
      const finishDrag = (event: PointerEvent): void => {
        if (dragAnchorFrac === null) return
        if (waveform.hasPointerCapture(event.pointerId)) waveform.releasePointerCapture(event.pointerId)
        dragAnchorFrac = null
      }
      waveform.addEventListener('pointerup', finishDrag)
      waveform.addEventListener('pointercancel', finishDrag)
    },
    onSourceLoaded: (root, prefix, metadata, _invalidate, handle) => {
      cachedBuffer = null
      cachedPeaks = null
      currentDuration = metadata.duration
      currentAudio = handle?.audio ?? null
      const waveform = required<HTMLCanvasElement>(root, `#${prefix}-waveform`)
      const start = required<HTMLInputElement>(root, `#${prefix}-start`)
      const end = required<HTMLInputElement>(root, `#${prefix}-end`)

      const redraw = (): void => {
        if (!cachedPeaks || currentDuration <= 0) return
        const s = start.value.trim() ? (parseMediaTime(start.value) ?? 0) : 0
        const e = end.value.trim() ? (parseMediaTime(end.value) ?? currentDuration) : currentDuration
        drawWaveform(waveform, cachedPeaks, {
          startFrac: Math.max(0, Math.min(1, s / currentDuration)),
          endFrac: Math.max(0, Math.min(1, e / currentDuration)),
          playheadFrac: handle?.audio ? handle.audio.currentTime / currentDuration : undefined,
        })
      }

      handle?.audio.addEventListener('timeupdate', redraw)
      handle?.audio.addEventListener('seeked', redraw)

      // Clear previous drawing while decoding waveform
      const ctx = waveform.getContext('2d')
      if (ctx) {
        ctx.fillStyle = '#14161a'
        ctx.fillRect(0, 0, waveform.width, waveform.height)
      }

      if (!handle) return
      void decodeFileToAudioBuffer(handle.file, handle.signal)
        .then((buffer) => {
          if (handle.signal.aborted) return
          cachedBuffer = buffer
          const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) => buffer.getChannelData(i))
          cachedPeaks = computeWaveformPeaks(channels, 160)
          redraw()
        })
        .catch(() => {
          // Waveform preview is best-effort; processing will surface decode errors if any.
        })
    },
    canRun: (root, prefix, metadata) => {
      try {
        readPlan(root, prefix, metadata.duration)
        return true
      } catch {
        return false
      }
    },
    validationError: (root, prefix, metadata, english) => {
      try {
        readPlan(root, prefix, metadata.duration)
        return undefined
      } catch {
        return english
          ? `Choose a valid start, end (0 to ${metadata.duration.toFixed(1)} s), gain (−24 to +24 dB) and fade durations.`
          : `Bitte gültigen Start, gültiges Ende (0 bis ${metadata.duration.toFixed(1)} s), Verstärkung (−24 bis +24 dB) und Blenden wählen.`
      }
    },
    run: async ({ root, audio, file, signal, english, onProgress }): Promise<AudioToolOutput> => {
      const plan = readPlan(root, 'audioprocess', audio.duration)
      const rendered = await processAudioInstant(file, { ...plan, signal, onProgress }, cachedBuffer)
      const ext = rendered.format === 'm4a' ? '.m4a' : '.wav'
      const parts: string[] = []
      parts.push(rendered.format === 'm4a'
        ? (english ? `M4A (${(rendered.codec ?? 'aac').toUpperCase()})` : `M4A (${(rendered.codec ?? 'aac').toUpperCase()})`)
        : (english ? '16-bit PCM WAV' : '16-Bit-PCM-WAV'))
      if (rendered.fellBackToWav) {
        parts.push(english ? 'M4A unavailable — fell back to WAV' : 'M4A nicht verfügbar – Rückfall auf WAV')
      }
      if (plan.gainDb !== 0) parts.push(`${formatGainLabel(plan.gainDb)}`)
      if (plan.fadeIn > 0 || plan.fadeOut > 0) {
        parts.push(english ? `fade ${plan.fadeIn}s / ${plan.fadeOut}s` : `Blende ${plan.fadeIn}s / ${plan.fadeOut}s`)
      }
      if (rendered.normalized) {
        parts.push(english ? 'normalized to −1 dBFS' : 'auf −1 dBFS normalisiert')
      }
      return {
        blob: rendered.blob,
        name: replaceExtension(file.name, `${english ? '-processed' : '-bearbeitet'}${ext}`),
        description: parts.join(' · '),
        expectedDuration: rendered.duration,
        format: rendered.format,
        channels: rendered.channels,
        sampleRate: rendered.sampleRate,
      }
    },
  })
  return () => {
    cachedBuffer = null
    cachedPeaks = null
    currentAudio = null
    dispose()
  }
}

function readPlan(root: HTMLElement, prefix: string, duration: number): AudioProcessPlan {
  const start = required<HTMLInputElement>(root, `#${prefix}-start`).value
  const end = required<HTMLInputElement>(root, `#${prefix}-end`).value
  const gainDb = Number(required<HTMLInputElement>(root, `#${prefix}-gain`).value)
  const fadeIn = Number(required<HTMLInputElement>(root, `#${prefix}-fadein`).value)
  const fadeOut = Number(required<HTMLInputElement>(root, `#${prefix}-fadeout`).value)
  const normalize = required<HTMLSelectElement>(root, `#${prefix}-volume`).value === 'normalize'
  const formatValue = required<HTMLSelectElement>(root, `#${prefix}-format`).value
  const format: AudioOutputFormat = formatValue === 'm4a' ? 'm4a' : 'wav'
  return planAudioProcess(duration, start, end, normalize, { gainDb, fadeIn, fadeOut, format })
}
