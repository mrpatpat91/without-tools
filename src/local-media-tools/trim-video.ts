import type { ToolContext } from '../types'
import { required } from '../utils/dom'
import { replaceExtension } from '../utils/files'
import { fitVideoOutput, parseMediaTime, type LocalVideoMetadata } from '../utils/local-media-policy'
import {
  buildTrimThumbnailStrip,
  clampTrimRange,
  drawTrimTimeline,
  formatTrimSeconds,
} from '../utils/media-ui-trim'
import { isLikelyMp4, remuxMp4Lossless } from '../utils/webcodecs-media'
import { engineSummary, renderVideoFast } from './fast-render'
import { mountBoundedVideoTool } from './mount'
import type { VideoToolOutput } from './types'

export interface VideoTrimPlan {
  start: number
  end: number
  outputWidth: number
  outputHeight: number
}

export function planVideoTrim(metadata: LocalVideoMetadata, startValue: string, endValue: string): VideoTrimPlan {
  const start = parseMediaTime(startValue)
  const end = parseMediaTime(endValue)
  if (start === null || end === null || end <= start || end > metadata.duration + .001) {
    throw new RangeError('Choose a valid start and end inside the locally decoded video duration.')
  }
  const output = fitVideoOutput(metadata.width, metadata.height)
  return { start, end, outputWidth: output.width, outputHeight: output.height }
}

export function mount(context: ToolContext): () => void {
  let currentDuration = 0
  let currentVideo: HTMLVideoElement | null = null
  let thumbnails: HTMLCanvasElement | null = null

  const dispose = mountBoundedVideoTool(context, {
    id: 'videotrim',
    // Lossless MP4/MOV keyframe cuts work in every browser without WebCodecs or MediaRecorder.
    capability: () => ({ supported: true }),
    controls: (prefix, english) => `
      <div class="videotrim-scrubber">
        <canvas class="preview-canvas" id="${prefix}-strip" width="640" height="72" aria-label="${english ? 'Video trim timeline preview' : 'Zeitleiste für Videoschnitt'}"></canvas>
        <div class="videotrim-times">
          <label class="frow"><span class="fl">${english ? 'Start scrubber' : 'Start-Regler'} (<span id="${prefix}-start-readout">0 s</span>)</span><input id="${prefix}-start-range" type="range" min="0" max="10" step="0.05" value="0"></label>
          <label class="frow"><span class="fl">${english ? 'End scrubber' : 'Ende-Regler'} (<span id="${prefix}-end-readout">0 s</span>)</span><input id="${prefix}-end-range" type="range" min="0" max="10" step="0.05" value="10"></label>
        </div>
        <div class="row">
          <button class="btn ghost" id="${prefix}-mark-start" type="button">${english ? 'Set start at playhead' : 'Start auf Wiedergabeposition'}</button>
          <button class="btn ghost" id="${prefix}-mark-end" type="button">${english ? 'Set end at playhead' : 'Ende auf Wiedergabeposition'}</button>
        </div>
      </div>
      <div class="videotrim-times">
        <label class="frow"><span class="fl">${english ? 'Start' : 'Start'}</span><input id="${prefix}-start" type="text" inputmode="decimal" autocomplete="off" placeholder="0"></label>
        <label class="frow"><span class="fl">${english ? 'End' : 'Ende'}</span><input id="${prefix}-end" type="text" inputmode="decimal" autocomplete="off" placeholder="0:10"></label>
      </div>
      <div class="row">
        <label class="check-label"><input id="${prefix}-lossless" type="checkbox"><span>${english ? 'Fast lossless cut (keyframe-aligned, MP4/MOV)' : 'Schneller verlustfreier Schnitt (Keyframe-genau, MP4/MOV)'}</span></label>
      </div>
      <p class="videotrim-hint" id="${prefix}-hint">${english ? 'Use seconds, m:ss or h:mm:ss. Frame-accurate trim re-encodes with WebCodecs; lossless cut copies packets directly from the nearest preceding keyframe.' : 'Sekunden, m:ss oder h:mm:ss verwenden. Bildgenaues Schneiden codiert per WebCodecs neu; verlustfreier Schnitt kopiert Pakete direkt ab dem vorherigen Keyframe.'}</p>
    `,
    initializeControls: (root, prefix, { params }, invalidate) => {
      const strip = required<HTMLCanvasElement>(root, `#${prefix}-strip`)
      const start = required<HTMLInputElement>(root, `#${prefix}-start`)
      const end = required<HTMLInputElement>(root, `#${prefix}-end`)
      const startRange = required<HTMLInputElement>(root, `#${prefix}-start-range`)
      const endRange = required<HTMLInputElement>(root, `#${prefix}-end-range`)
      const startReadout = required<HTMLElement>(root, `#${prefix}-start-readout`)
      const endReadout = required<HTMLElement>(root, `#${prefix}-end-readout`)
      const markStart = required<HTMLButtonElement>(root, `#${prefix}-mark-start`)
      const markEnd = required<HTMLButtonElement>(root, `#${prefix}-mark-end`)
      const lossless = required<HTMLInputElement>(root, `#${prefix}-lossless`)

      if (typeof params.start === 'string') start.value = params.start
      if (typeof params.end === 'string') end.value = params.end
      if (params.lossless === true) lossless.checked = true

      const redraw = (): void => {
        if (currentDuration <= 0) return
        const s = parseMediaTime(start.value) ?? Number(startRange.value)
        const e = parseMediaTime(end.value) ?? Number(endRange.value)
        startReadout.textContent = `${formatTrimSeconds(s)} s`
        endReadout.textContent = `${formatTrimSeconds(e)} s`
        drawTrimTimeline(strip, currentDuration, { start: s, end: e }, currentVideo?.currentTime ?? 0, thumbnails)
      }

      const applyRange = (nextStart: number, nextEnd: number, changed: 'start' | 'end', seekTo?: number): void => {
        if (currentDuration <= 0) return
        const clamped = clampTrimRange(nextStart, nextEnd, currentDuration, changed)
        start.value = formatTrimSeconds(clamped.start)
        end.value = formatTrimSeconds(clamped.end)
        startRange.value = String(clamped.start)
        endRange.value = String(clamped.end)
        if (seekTo !== undefined && currentVideo && Number.isFinite(seekTo)) {
          currentVideo.currentTime = Math.max(0, Math.min(currentDuration, seekTo))
        }
        redraw()
        invalidate()
      }

      startRange.addEventListener('input', () => {
        const val = Number(startRange.value)
        applyRange(val, Number(endRange.value), 'start', val)
      })
      endRange.addEventListener('input', () => {
        const val = Number(endRange.value)
        applyRange(Number(startRange.value), val, 'end', val)
      })

      start.addEventListener('input', () => {
        const parsed = parseMediaTime(start.value)
        if (parsed !== null && currentDuration > 0) {
          startRange.value = String(Math.max(0, Math.min(currentDuration, parsed)))
        }
        redraw()
        invalidate()
      })
      end.addEventListener('input', () => {
        const parsed = parseMediaTime(end.value)
        if (parsed !== null && currentDuration > 0) {
          endRange.value = String(Math.max(0, Math.min(currentDuration, parsed)))
        }
        redraw()
        invalidate()
      })

      markStart.addEventListener('click', () => {
        if (!currentVideo || currentDuration <= 0) return
        const currentEnd = parseMediaTime(end.value) ?? currentDuration
        applyRange(currentVideo.currentTime, currentEnd, 'start')
      })
      markEnd.addEventListener('click', () => {
        if (!currentVideo || currentDuration <= 0) return
        const currentStart = parseMediaTime(start.value) ?? 0
        applyRange(currentStart, currentVideo.currentTime, 'end')
      })

      // Click on timeline strip seeks the preview video to that position.
      strip.addEventListener('pointerdown', (event) => {
        if (!currentVideo || currentDuration <= 0) return
        const rect = strip.getBoundingClientRect()
        if (!rect.width) return
        const frac = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
        currentVideo.currentTime = frac * currentDuration
        redraw()
      })

      lossless.addEventListener('change', invalidate)
    },
    onSourceLoaded: (root, prefix, metadata, invalidate, handle) => {
      currentDuration = metadata.duration
      currentVideo = handle?.video ?? null
      thumbnails = null
      const strip = required<HTMLCanvasElement>(root, `#${prefix}-strip`)
      const start = required<HTMLInputElement>(root, `#${prefix}-start`)
      const end = required<HTMLInputElement>(root, `#${prefix}-end`)
      const startRange = required<HTMLInputElement>(root, `#${prefix}-start-range`)
      const endRange = required<HTMLInputElement>(root, `#${prefix}-end-range`)
      const startReadout = required<HTMLElement>(root, `#${prefix}-start-readout`)
      const endReadout = required<HTMLElement>(root, `#${prefix}-end-readout`)
      const lossless = required<HTMLInputElement>(root, `#${prefix}-lossless`)

      if (!start.value.trim()) start.value = '0'
      if (!end.value.trim()) end.value = formatTrimSeconds(metadata.duration)
      const step = metadata.duration > 60 ? '0.1' : '0.05'
      startRange.min = '0'
      startRange.max = String(metadata.duration)
      startRange.step = step
      endRange.min = '0'
      endRange.max = String(metadata.duration)
      endRange.step = step

      const parsedStart = parseMediaTime(start.value) ?? 0
      const parsedEnd = parseMediaTime(end.value) ?? metadata.duration
      const clamped = clampTrimRange(parsedStart, parsedEnd, metadata.duration, 'start')
      start.value = formatTrimSeconds(clamped.start)
      end.value = formatTrimSeconds(clamped.end)
      startRange.value = String(clamped.start)
      endRange.value = String(clamped.end)
      startReadout.textContent = `${formatTrimSeconds(clamped.start)} s`
      endReadout.textContent = `${formatTrimSeconds(clamped.end)} s`

      const mp4 = handle ? isLikelyMp4(handle.file) : false
      lossless.disabled = !mp4
      if (!mp4) lossless.checked = false

      const redraw = (): void => {
        const s = parseMediaTime(start.value) ?? clamped.start
        const e = parseMediaTime(end.value) ?? clamped.end
        drawTrimTimeline(strip, metadata.duration, { start: s, end: e }, handle?.video.currentTime ?? 0, thumbnails)
      }
      handle?.video.addEventListener('timeupdate', redraw)
      handle?.video.addEventListener('seeked', redraw)
      redraw()
      invalidate()

      if (handle) {
        void buildTrimThumbnailStrip(handle.file, metadata.duration, strip.width, strip.height, handle.signal)
          .then((built) => {
            if (handle.signal.aborted || !built) return
            thumbnails = built
            redraw()
          })
      }
    },
    canRun: (root, prefix, metadata) => {
      const start = required<HTMLInputElement>(root, `#${prefix}-start`)
      const end = required<HTMLInputElement>(root, `#${prefix}-end`)
      try {
        planVideoTrim(metadata, start.value, end.value)
        return true
      } catch {
        return false
      }
    },
    validationError: (root, prefix, metadata, _file, english) => {
      const start = required<HTMLInputElement>(root, `#${prefix}-start`)
      const end = required<HTMLInputElement>(root, `#${prefix}-end`)
      try {
        planVideoTrim(metadata, start.value, end.value)
        return undefined
      } catch {
        return english
          ? `Choose a valid start and end within the video duration (0 to ${formatTrimSeconds(metadata.duration)} s).`
          : `Bitte gültigen Start und gültiges Ende innerhalb der Videolänge wählen (0 bis ${formatTrimSeconds(metadata.duration)} s).`
      }
    },
    run: async ({ root, video, file, metadata, signal, english, onProgress }): Promise<VideoToolOutput> => {
      const start = required<HTMLInputElement>(root, '#videotrim-start')
      const end = required<HTMLInputElement>(root, '#videotrim-end')
      const lossless = required<HTMLInputElement>(root, '#videotrim-lossless')
      const plan = planVideoTrim(metadata, start.value, end.value)

      let losslessFellBack = false
      if (lossless.checked && isLikelyMp4(file)) {
        const remuxed = await remuxMp4Lossless(file, {
          dropAudio: false,
          start: plan.start,
          end: plan.end,
          signal,
          onProgress,
        })
        if (remuxed) {
          const actualDuration = Math.max(0.05, remuxed.actualEnd - remuxed.actualStart)
          return {
            blob: remuxed.blob,
            name: replaceExtension(file.name, english ? '-trimmed.mp4' : '-zugeschnitten.mp4'),
            description: english
              ? `lossless cut (keyframe start ${formatTrimSeconds(remuxed.actualStart)} s, requested ${formatTrimSeconds(plan.start)} s)`
              : `verlustfreier Schnitt (Keyframe-Start ${formatTrimSeconds(remuxed.actualStart)} s, gewünscht ${formatTrimSeconds(plan.start)} s)`,
            verification: {
              kind: 'video-lossless',
              width: remuxed.width,
              height: remuxed.height,
              expectedDuration: actualDuration,
              durationTolerance: Math.min(2, Math.max(0.25, actualDuration * 0.15)),
            },
          }
        }
        losslessFellBack = true
      }

      const rendered = await renderVideoFast(file, video, {
        start: plan.start,
        end: plan.end,
        outputWidth: plan.outputWidth,
        outputHeight: plan.outputHeight,
        includeAudio: true,
        signal,
        onProgress,
        english,
      })
      const fallbackNote = losslessFellBack
        ? (english ? ' · lossless unavailable, re-encoded' : ' · verlustfrei nicht möglich, neu codiert')
        : ''
      return {
        blob: rendered.blob,
        name: replaceExtension(file.name, english ? `-trimmed${rendered.extension}` : `-zugeschnitten${rendered.extension}`),
        description: `${english ? 'range verified against decoded timestamps' : 'Bereich gegen dekodierte Zeitstempel geprüft'} · ${audioSummary(rendered.sourceAudioPresent, rendered.includesAudio, english)} · ${engineSummary(rendered, english)}${fallbackNote}`,
        verification: { kind: 'video', options: { width: rendered.width, height: rendered.height, expectedDuration: rendered.duration, audio: rendered.includesAudio } },
      }
    },
  })

  return () => {
    currentVideo = null
    thumbnails = null
    dispose()
  }
}

function audioSummary(sourcePresent: boolean, retained: boolean, english: boolean): string {
  if (retained) return english ? 'audio retained' : 'Audio beibehalten'
  if (sourcePresent) return english ? 'audio could not be copied locally' : 'Tonspur konnte lokal nicht übernommen werden'
  return english ? 'source has no audio track' : 'Quelle hat keine Tonspur'
}
