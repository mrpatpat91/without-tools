import type { ToolContext } from '../types'
import { required } from '../utils/dom'
import { replaceExtension } from '../utils/files'
import type { LocalVideoMetadata } from '../utils/local-media-policy'
import {
  clampFocus,
  drawSocialCropPreview,
  focusFromCropPointer,
  type PreviewLayout,
  type SocialFocus,
} from '../utils/media-ui-social'
import { drawSocial } from '../utils/webcodecs-media'
import { engineSummary, renderVideoFast } from './fast-render'
import { mountBoundedVideoTool } from './mount'
import type { VideoToolOutput } from './types'

export type SocialVideoPreset = 'vertical' | 'portrait' | 'square' | 'landscape'
export type SocialVideoMode = 'fill' | 'fit'

export interface SocialVideoPlan {
  width: number
  height: number
  mode: SocialVideoMode
}

const PRESET_DIMENSIONS: Record<SocialVideoPreset, { width: number, height: number, label: string }> = {
  vertical: { width: 1080, height: 1920, label: '9:16' },
  portrait: { width: 1080, height: 1350, label: '4:5' },
  square: { width: 1080, height: 1080, label: '1:1' },
  landscape: { width: 1920, height: 1080, label: '16:9' },
}

export function parseSocialPreset(value: unknown): SocialVideoPreset {
  if (value === 'portrait' || value === '4:5') return 'portrait'
  if (value === 'square' || value === '1:1') return 'square'
  if (value === 'landscape' || value === '16:9') return 'landscape'
  return 'vertical'
}

export function planSocialVideo(metadata: LocalVideoMetadata, preset: SocialVideoPreset, mode: SocialVideoMode): SocialVideoPlan {
  const target = PRESET_DIMENSIONS[preset]
  if (!target) throw new RangeError('Choose a supported social video layout.')
  if (mode !== 'fill' && mode !== 'fit') throw new RangeError('Choose fill or fit for the local social layout.')
  const plan: SocialVideoPlan = { width: target.width, height: target.height, mode }
  if (mode === 'fit') {
    const scale = Math.min(plan.width / metadata.width, plan.height / metadata.height)
    if (metadata.width * scale < 1 || metadata.height * scale < 1) {
      throw new RangeError('Video aspect ratio cannot be represented safely in the selected social layout.')
    }
  }
  return plan
}

export function mount(context: ToolContext): () => void {
  let currentVideo: HTMLVideoElement | null = null
  let currentLayout: PreviewLayout | null = null
  let focus: SocialFocus = { x: 0.5, y: 0.5 }

  const dispose = mountBoundedVideoTool(context, {
    id: 'videosocial',
    controls: (prefix, english) => `
      <div class="videosocial-options">
        <label class="frow"><span class="fl">${english ? 'Format' : 'Format'}</span><select id="${prefix}-format">
          <option value="vertical">9:16 · 1080 × 1920</option>
          <option value="portrait">4:5 · 1080 × 1350</option>
          <option value="square">1:1 · 1080 × 1080</option>
          <option value="landscape">16:9 · 1920 × 1080</option>
        </select></label>
        <label class="frow"><span class="fl">${english ? 'Framing' : 'Einpassung'}</span><select id="${prefix}-mode"><option value="fill">${english ? 'Fill (crop)' : 'Füllen (Zuschnitt)'}</option><option value="fit">${english ? 'Fit with black bars' : 'Einpassen mit schwarzen Rändern'}</option></select></label>
      </div>
      <div class="videosocial-preview-wrap">
        <canvas class="preview-canvas" id="${prefix}-crop-preview" width="480" height="270" aria-label="${english ? 'Interactive crop preview on current video frame' : 'Interaktive Zuschnitt-Vorschau auf dem aktuellen Videobild'}"></canvas>
      </div>
      <div class="videosocial-options" id="${prefix}-focus-controls">
        <label class="frow"><span class="fl">${english ? 'Horizontal focus' : 'Horizontaler Fokus'} (<span id="${prefix}-focus-x-value">50%</span>)</span><input id="${prefix}-focus-x" type="range" min="0" max="100" step="1" value="50"></label>
        <label class="frow"><span class="fl">${english ? 'Vertical focus' : 'Vertikaler Fokus'} (<span id="${prefix}-focus-y-value">50%</span>)</span><input id="${prefix}-focus-y" type="range" min="0" max="100" step="1" value="50"></label>
      </div>
      <div class="row" id="${prefix}-focus-actions">
        <button class="btn ghost" id="${prefix}-focus-reset" type="button">${english ? 'Center crop' : 'Zuschnitt zentrieren'}</button>
      </div>
      <p class="videosocial-note">${english ? 'Drag the preview or move the focus sliders to choose the crop focal point in Fill mode. Scrub the video above to check framing at any timestamp.' : 'Ziehe die Vorschau oder bewege die Fokus-Regler, um den Bildausschnitt im Modus Füllen zu wählen. Spule im Video oben, um den Ausschnitt an beliebigen Stellen zu prüfen.'}</p>
    `,
    initializeControls: (root, prefix, { params }, invalidate) => {
      const preset = required<HTMLSelectElement>(root, `#${prefix}-format`)
      const mode = required<HTMLSelectElement>(root, `#${prefix}-mode`)
      const canvas = required<HTMLCanvasElement>(root, `#${prefix}-crop-preview`)
      const focusControls = required<HTMLElement>(root, `#${prefix}-focus-controls`)
      const focusActions = required<HTMLElement>(root, `#${prefix}-focus-actions`)
      const focusX = required<HTMLInputElement>(root, `#${prefix}-focus-x`)
      const focusY = required<HTMLInputElement>(root, `#${prefix}-focus-y`)
      const focusXValue = required<HTMLElement>(root, `#${prefix}-focus-x-value`)
      const focusYValue = required<HTMLElement>(root, `#${prefix}-focus-y-value`)
      const focusReset = required<HTMLButtonElement>(root, `#${prefix}-focus-reset`)

      preset.value = parseSocialPreset(params.preset)
      mode.value = params.fit === 'fit' ? 'fit' : 'fill'

      const syncFocusUI = (): void => {
        const pctX = Math.round(focus.x * 100)
        const pctY = Math.round(focus.y * 100)
        focusX.value = String(pctX)
        focusY.value = String(pctY)
        focusXValue.textContent = `${pctX}%`
        focusYValue.textContent = `${pctY}%`
        const isFit = mode.value === 'fit'
        focusControls.hidden = isFit
        focusActions.hidden = isFit
        focusX.disabled = isFit
        focusY.disabled = isFit
        focusReset.disabled = isFit
      }

      const redraw = (): void => {
        if (!currentVideo) return
        const target = PRESET_DIMENSIONS[parseSocialPreset(preset.value)]
        const activeMode: SocialVideoMode = mode.value === 'fit' ? 'fit' : 'fill'
        currentLayout = drawSocialCropPreview(canvas, currentVideo, target.width, target.height, activeMode, focus)
      }

      preset.addEventListener('change', () => {
        redraw()
        invalidate()
      })
      mode.addEventListener('change', () => {
        syncFocusUI()
        redraw()
        invalidate()
      })
      focusX.addEventListener('input', () => {
        focus = clampFocus({ x: Number(focusX.value) / 100, y: focus.y })
        syncFocusUI()
        redraw()
        invalidate()
      })
      focusY.addEventListener('input', () => {
        focus = clampFocus({ x: focus.x, y: Number(focusY.value) / 100 })
        syncFocusUI()
        redraw()
        invalidate()
      })
      focusReset.addEventListener('click', () => {
        focus = { x: 0.5, y: 0.5 }
        syncFocusUI()
        redraw()
        invalidate()
      })

      let dragging = false
      const updateFromPointer = (event: PointerEvent): void => {
        if (!currentLayout || mode.value === 'fit') return
        const rect = canvas.getBoundingClientRect()
        if (!rect.width || !rect.height) return
        const px = ((event.clientX - rect.left) / rect.width) * canvas.width
        const py = ((event.clientY - rect.top) / rect.height) * canvas.height
        focus = focusFromCropPointer(px, py, currentLayout)
        syncFocusUI()
        redraw()
        invalidate()
      }
      canvas.addEventListener('pointerdown', (event) => {
        if (mode.value === 'fit' || !currentLayout) return
        dragging = true
        canvas.setPointerCapture(event.pointerId)
        updateFromPointer(event)
      })
      canvas.addEventListener('pointermove', (event) => {
        if (!dragging) return
        updateFromPointer(event)
      })
      const stopDrag = (event: PointerEvent): void => {
        if (!dragging) return
        dragging = false
        if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId)
      }
      canvas.addEventListener('pointerup', stopDrag)
      canvas.addEventListener('pointercancel', stopDrag)

      syncFocusUI()
    },
    onSourceLoaded: (root, prefix, _metadata, _invalidate, handle) => {
      currentVideo = handle?.video ?? null
      currentLayout = null
      const preset = required<HTMLSelectElement>(root, `#${prefix}-format`)
      const mode = required<HTMLSelectElement>(root, `#${prefix}-mode`)
      const canvas = required<HTMLCanvasElement>(root, `#${prefix}-crop-preview`)

      const redraw = (): void => {
        if (!handle?.video) return
        const target = PRESET_DIMENSIONS[parseSocialPreset(preset.value)]
        const activeMode: SocialVideoMode = mode.value === 'fit' ? 'fit' : 'fill'
        currentLayout = drawSocialCropPreview(canvas, handle.video, target.width, target.height, activeMode, focus)
      }

      handle?.video.addEventListener('loadeddata', redraw)
      handle?.video.addEventListener('seeked', redraw)
      handle?.video.addEventListener('timeupdate', redraw)
      redraw()
    },
    canRun: (root, prefix, metadata) => {
      const preset = parseSocialPreset(required<HTMLSelectElement>(root, `#${prefix}-format`).value)
      const mode: SocialVideoMode = required<HTMLSelectElement>(root, `#${prefix}-mode`).value === 'fit' ? 'fit' : 'fill'
      try { planSocialVideo(metadata, preset, mode); return true } catch { return false }
    },
    run: async ({ root, video, file, metadata, signal, english, onProgress }): Promise<VideoToolOutput> => {
      const presetElement = required<HTMLSelectElement>(root, '#videosocial-format')
      const modeElement = required<HTMLSelectElement>(root, '#videosocial-mode')
      const preset = parseSocialPreset(presetElement.value)
      const mode: SocialVideoMode = modeElement.value === 'fit' ? 'fit' : 'fill'
      const plan = planSocialVideo(metadata, preset, mode)
      const activeFocus = clampFocus(focus)
      const rendered = await renderVideoFast(file, video, {
        start: 0,
        end: metadata.duration,
        outputWidth: plan.width,
        outputHeight: plan.height,
        includeAudio: true,
        draw: (canvas, source, width, height) => drawSocial(
          { context: canvas, source, sourceWidth: source.videoWidth, sourceHeight: source.videoHeight, width, height },
          plan.mode,
          activeFocus,
        ),
        drawSource: (input) => drawSocial(input, plan.mode, activeFocus),
        signal,
        onProgress,
        english,
      })
      const presetLabel = PRESET_DIMENSIONS[preset].label
      const focusSummary = mode === 'fill' && (Math.abs(activeFocus.x - 0.5) > 0.01 || Math.abs(activeFocus.y - 0.5) > 0.01)
        ? ` · ${english ? 'focus' : 'Fokus'} ${Math.round(activeFocus.x * 100)}%/${Math.round(activeFocus.y * 100)}%`
        : ''
      return {
        blob: rendered.blob,
        name: replaceExtension(file.name, `-social${rendered.extension}`),
        description: `${presetLabel} · ${mode === 'fill' ? (english ? 'fill' : 'füllen') : (english ? 'fit' : 'einpassen')}${focusSummary} · ${audioSummary(rendered.sourceAudioPresent, rendered.includesAudio, english)} · ${engineSummary(rendered, english)}`,
        verification: { kind: 'video', options: { width: rendered.width, height: rendered.height, expectedDuration: rendered.duration, audio: rendered.includesAudio } },
      }
    },
  })

  return () => {
    currentVideo = null
    currentLayout = null
    dispose()
  }
}

function audioSummary(sourcePresent: boolean, retained: boolean, english: boolean): string {
  if (retained) return english ? 'audio retained' : 'Audio beibehalten'
  if (sourcePresent) return english ? 'audio could not be copied locally' : 'Tonspur konnte lokal nicht übernommen werden'
  return english ? 'source has no audio track' : 'Quelle hat keine Tonspur'
}
