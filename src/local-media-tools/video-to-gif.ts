import type { ToolContext } from '../types'
import { required } from '../utils/dom'
import { replaceExtension } from '../utils/files'
import { localGifCapabilities, renderLocalGif } from '../utils/local-gif'
import { assertGifPlan, fitGifOutput, type LocalVideoMetadata } from '../utils/local-media-policy'
import { mountBoundedVideoTool } from './mount'
import type { VideoToolOutput } from './types'

export interface VideoGifPlan {
  start: number
  duration: number
  fps: number
  width: number
}

export function planVideoGif(metadata: LocalVideoMetadata, start: number, duration: number, fps: number, width: number): VideoGifPlan {
  if (![start, duration, fps, width].every(Number.isFinite)
    || start < 0
    || duration <= 0
    || !Number.isInteger(fps)
    || fps < 1
    || !Number.isInteger(width)
    || width < 1
    || start + duration > metadata.duration + .001) {
    throw new RangeError('Choose a valid local GIF range and dimensions.')
  }
  // fitGifOutput also validates realistic width/height limits; frame and
  // duration limits are enforced at renderer entry before any pixel capture.
  fitGifOutput(metadata.width, metadata.height, width)
  assertGifPlan(start, duration, Math.ceil(duration * fps))
  return { start, duration, fps, width }
}

export function mount(context: ToolContext): () => void {
  return mountBoundedVideoTool(context, {
    id: 'videogif',
    capability: localGifCapabilities,
    controls: (prefix, english) => `
      <div class="videogif-options">
        <label class="frow"><span class="fl">${english ? 'Start (seconds)' : 'Start (Sekunden)'}</span><input id="${prefix}-start" type="number" min="0" step="0.1" value="0" inputmode="decimal"></label>
        <label class="frow"><span class="fl">${english ? 'Duration (seconds)' : 'Dauer (Sekunden)'}</span><input id="${prefix}-duration" type="number" min="0.1" max="30" step="0.1" value="5" inputmode="decimal"></label>
        <label class="frow"><span class="fl">FPS</span><select id="${prefix}-fps"><option value="8">8</option><option value="12" selected>12</option><option value="15">15</option></select></label>
        <label class="frow"><span class="fl">${english ? 'Width' : 'Breite'}</span><select id="${prefix}-width"><option value="320">320 px</option><option value="480" selected>480 px</option><option value="640">640 px</option></select></label>
      </div>
      <div class="row">
        <label class="check-label"><input id="${prefix}-dither" type="checkbox" checked><span>${english ? 'Floyd–Steinberg dithering (smoother gradients)' : 'Floyd–Steinberg-Dithering (weichere Verläufe)'}</span></label>
      </div>
      <p class="videogif-note">${english ? 'GIF is bounded to 30 seconds, 450 frames and 640 px per edge. Uses fast WebCodecs decoding (MP4/MOV) with adaptive 256-colour median-cut palettes and optional dithering.' : 'GIF ist auf 30 Sekunden, 450 Bilder und 640 px je Kante begrenzt. Nutzt schnelles WebCodecs-Decoding (MP4/MOV) mit adaptiven 256-Farben-Median-Cut-Paletten und optionalem Dithering.'}</p>
    `,
    initializeControls: (root, prefix, { params }, invalidate) => {
      const start = required<HTMLInputElement>(root, `#${prefix}-start`)
      const duration = required<HTMLInputElement>(root, `#${prefix}-duration`)
      const fps = required<HTMLSelectElement>(root, `#${prefix}-fps`)
      const width = required<HTMLSelectElement>(root, `#${prefix}-width`)
      const dither = required<HTMLInputElement>(root, `#${prefix}-dither`)
      if (typeof params.start_seconds === 'number') start.value = String(params.start_seconds)
      if (typeof params.duration_seconds === 'number') duration.value = String(params.duration_seconds)
      if (params.fps === 8 || params.fps === 12 || params.fps === 15) fps.value = String(params.fps)
      if (params.width === 320 || params.width === 480 || params.width === 640) width.value = String(params.width)
      if (typeof params.dither === 'boolean') dither.checked = params.dither
      for (const element of [start, duration, fps, width, dither]) {
        element.addEventListener('input', invalidate)
        element.addEventListener('change', invalidate)
      }
    },
    onSourceLoaded: (root, prefix, metadata, invalidate) => {
      const startInput = required<HTMLInputElement>(root, `#${prefix}-start`)
      const durationInput = required<HTMLInputElement>(root, `#${prefix}-duration`)
      const startValue = Number(startInput.value)
      const safeStart = Number.isFinite(startValue) && startValue >= 0 && startValue < metadata.duration ? startValue : 0
      if (safeStart !== startValue) startInput.value = '0'
      const available = Math.max(0.1, Math.floor((metadata.duration - safeStart) * 10) / 10)
      const requestedDuration = Number(durationInput.value)
      if (!Number.isFinite(requestedDuration) || requestedDuration <= 0 || safeStart + requestedDuration > metadata.duration + 0.001) {
        durationInput.value = String(Math.min(30, available))
      }
      invalidate()
    },
    canRun: (root, prefix, metadata) => {
      const start = Number(required<HTMLInputElement>(root, `#${prefix}-start`).value)
      const duration = Number(required<HTMLInputElement>(root, `#${prefix}-duration`).value)
      const fps = Number(required<HTMLSelectElement>(root, `#${prefix}-fps`).value)
      const width = Number(required<HTMLSelectElement>(root, `#${prefix}-width`).value)
      try {
        planVideoGif(metadata, start, duration, fps, width)
        return true
      } catch {
        return false
      }
    },
    validationError: (root, prefix, metadata, _file, english) => {
      const start = Number(required<HTMLInputElement>(root, `#${prefix}-start`).value)
      const duration = Number(required<HTMLInputElement>(root, `#${prefix}-duration`).value)
      const fps = Number(required<HTMLSelectElement>(root, `#${prefix}-fps`).value)
      const width = Number(required<HTMLSelectElement>(root, `#${prefix}-width`).value)
      try {
        planVideoGif(metadata, start, duration, fps, width)
        return undefined
      } catch {
        const maxDuration = Math.min(30, Math.floor(metadata.duration * 10) / 10)
        return english
          ? `Choose a start and duration within the video (0 to ${metadata.duration.toFixed(1)} s, at most ${maxDuration} s and 450 frames).`
          : `Bitte Start und Dauer innerhalb des Videos wählen (0 bis ${metadata.duration.toFixed(1)} s, höchstens ${maxDuration} s und 450 Bilder).`
      }
    },
    run: async ({ root, video, file, metadata, signal, english, onProgress }): Promise<VideoToolOutput> => {
      const start = Number(required<HTMLInputElement>(root, '#videogif-start').value)
      const duration = Number(required<HTMLInputElement>(root, '#videogif-duration').value)
      const fps = Number(required<HTMLSelectElement>(root, '#videogif-fps').value)
      const width = Number(required<HTMLSelectElement>(root, '#videogif-width').value)
      const dither = required<HTMLInputElement>(root, '#videogif-dither').checked
      const plan = planVideoGif(metadata, start, duration, fps, width)
      const rendered = await renderLocalGif(video, { ...plan, file, dither, signal, onProgress })
      const engineLabel = rendered.engine === 'webcodecs'
        ? (english ? 'fast WebCodecs' : 'schnelles WebCodecs')
        : (english ? 'frame-by-frame fallback' : 'Einzelbild-Rückfall')
      const paletteLabel = dither
        ? (english ? 'median-cut + dither' : 'Median-Cut + Dithering')
        : (english ? 'median-cut palette' : 'Median-Cut-Palette')
      return {
        blob: rendered.blob,
        name: replaceExtension(file.name, english ? '-clip.gif' : '-ausschnitt.gif'),
        description: `${rendered.frames} ${english ? 'frames' : 'Bilder'} · ${rendered.duration.toFixed(2)} s · ${paletteLabel} · ${engineLabel}`,
        verification: { kind: 'gif', width: rendered.width, height: rendered.height, frames: rendered.frames, duration: rendered.duration },
      }
    },
  })
}
