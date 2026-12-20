import type { ToolContext } from '../types'
import { required } from '../utils/dom'
import { fmtDecimalMB, fmtKB, replaceExtension } from '../utils/files'
import {
  LOCAL_VIDEO_MAX_OUTPUT_BYTES,
  estimateVideoBitrate,
  fitVideoOutput,
  type LocalVideoMetadata,
} from '../utils/local-media-policy'
import { engineSummary, renderVideoFast } from './fast-render'
import { mountBoundedVideoTool } from './mount'
import type { VideoToolOutput } from './types'

export interface VideoCompressionPlan {
  requestedTargetBytes: number
  targetBytes: number
  outputWidth: number
  outputHeight: number
  videoBitsPerSecond: number
}

export function planVideoCompression(metadata: LocalVideoMetadata, targetMB: number, sourceBytes: number): VideoCompressionPlan {
  if (!Number.isFinite(targetMB) || targetMB <= 0) throw new RangeError('Choose a positive local target size.')
  // `target_mb` is an existing public decimal-MB parameter. Keep that API
  // meaning rather than silently redefining it as a binary MiB input.
  const requestedTargetBytes = Math.floor(targetMB * 1_000_000)
  if (!Number.isSafeInteger(requestedTargetBytes) || requestedTargetBytes < 1 || requestedTargetBytes > LOCAL_VIDEO_MAX_OUTPUT_BYTES) {
    throw new RangeError('The local target size must fit inside the safe output envelope.')
  }
  if (!Number.isSafeInteger(sourceBytes) || sourceBytes < 2) throw new RangeError('The local source size is invalid.')
  // A compression target above the source can only encourage growth. Retain
  // the requested API value for disclosure, but cap the effective recorder
  // budget to a real 10% reduction. The finished Blob is also rejected unless
  // it is strictly smaller than the selected source.
  const targetBytes = Math.min(requestedTargetBytes, Math.max(1, Math.floor(sourceBytes * .9)))
  const output = fitVideoOutput(metadata.width, metadata.height)
  return {
    requestedTargetBytes,
    targetBytes,
    outputWidth: output.width,
    outputHeight: output.height,
    videoBitsPerSecond: estimateVideoBitrate(targetBytes, metadata.duration, true),
  }
}

export function mount(context: ToolContext): () => void {
  return mountBoundedVideoTool(context, {
    id: 'videocompress',
    controls: (prefix, english) => `
      <div class="videocompress-options">
        <label class="frow"><span class="fl">${english ? 'Target' : 'Ziel'}</span>
          <select id="${prefix}-target"><option value="16">16 MB</option><option value="25" selected>25 MB</option><option value="custom">${english ? 'Custom' : 'Eigene Größe'}</option></select>
        </label>
        <label class="frow"><span class="fl">MB</span><input id="${prefix}-custom" type="number" min="0.125" max="256" step="0.125" inputmode="decimal" value="25"></label>
      </div>
      <p class="videocompress-note">${english ? 'The target guides the local encoder (fast WebCodecs for MP4/MOV, real-time recorder otherwise) and is capped below the source size. A result is kept only after local decoding and only when it is strictly smaller; an unreachable target is reported, never faked.' : 'Das Ziel steuert den lokalen Encoder (schnelles WebCodecs für MP4/MOV, sonst Echtzeit-Recorder) und wird unter die Quellgröße begrenzt. Ein Ergebnis bleibt nur nach lokaler Dekodierung und nur dann erhalten, wenn es wirklich kleiner ist; ein unerreichbares Ziel wird gemeldet, nie vorgetäuscht.'}</p>
    `,
    initializeControls: (root, prefix, { params }, invalidate) => {
      const target = required<HTMLSelectElement>(root, `#${prefix}-target`)
      const custom = required<HTMLInputElement>(root, `#${prefix}-custom`)
      const parameter = typeof params.target_mb === 'number' ? params.target_mb : Number(params.target_mb)
      if (Number.isFinite(parameter) && parameter > 0) {
        if (parameter === 16 || parameter === 25) target.value = String(parameter)
        else {
          target.value = 'custom'
          custom.value = String(parameter)
        }
      }
      const sync = (): void => {
        custom.disabled = target.value !== 'custom'
        invalidate()
      }
      target.addEventListener('change', sync)
      custom.addEventListener('input', invalidate)
      sync()
    },
    canRun: (root, prefix, metadata, file) => {
      const target = required<HTMLSelectElement>(root, `#${prefix}-target`)
      const custom = required<HTMLInputElement>(root, `#${prefix}-custom`)
      try {
        planVideoCompression(metadata, target.value === 'custom' ? Number(custom.value) : Number(target.value), file.size)
        return true
      } catch {
        return false
      }
    },
    validationError: (root, prefix, metadata, file, english) => {
      const target = required<HTMLSelectElement>(root, `#${prefix}-target`)
      const custom = required<HTMLInputElement>(root, `#${prefix}-custom`)
      const targetMB = target.value === 'custom' ? Number(custom.value) : Number(target.value)
      try {
        planVideoCompression(metadata, targetMB, file.size)
        return undefined
      } catch {
        return english
          ? 'Enter a target size between 0.125 MB and 256 MB.'
          : 'Bitte eine Zielgröße zwischen 0,125 MB und 256 MB eingeben.'
      }
    },
    run: async ({ root, video, file, metadata, signal, english, onProgress }): Promise<VideoToolOutput> => {
      const prefix = 'videocompress'
      const target = required<HTMLSelectElement>(root, `#${prefix}-target`)
      const custom = required<HTMLInputElement>(root, `#${prefix}-custom`)
      const targetMB = target.value === 'custom' ? Number(custom.value) : Number(target.value)
      const plan = planVideoCompression(metadata, targetMB, file.size)
      const rendered = await renderVideoFast(file, video, {
        start: 0,
        end: metadata.duration,
        outputWidth: plan.outputWidth,
        outputHeight: plan.outputHeight,
        includeAudio: true,
        videoBitsPerSecond: plan.videoBitsPerSecond,
        audioBitsPerSecond: 96_000,
        signal,
        onProgress,
        english,
      })
      if (rendered.blob.size >= file.size) {
        throw new RangeError('The local compression result would not be smaller than the selected source.')
      }
      const reached = rendered.blob.size <= plan.targetBytes
      return {
        blob: rendered.blob,
        name: replaceExtension(file.name, english ? `-compressed${rendered.extension}` : `-komprimiert${rendered.extension}`),
        description: `${fmtKB(file.size)} → ${reached ? (english ? 'target reached' : 'Ziel erreicht') : (english ? 'target not reached' : 'Ziel nicht erreicht')} (${fmtDecimalMB(plan.targetBytes)}) · ${audioSummary(rendered.sourceAudioPresent, rendered.includesAudio, english)} · ${engineSummary(rendered, english)}`,
        verification: { kind: 'video', options: { width: rendered.width, height: rendered.height, expectedDuration: rendered.duration, audio: rendered.includesAudio } },
      }
    },
  })
}

function audioSummary(sourcePresent: boolean, retained: boolean, english: boolean): string {
  if (retained) return english ? 'audio retained' : 'Audio beibehalten'
  if (sourcePresent) return english ? 'audio could not be copied locally' : 'Tonspur konnte lokal nicht übernommen werden'
  return english ? 'source has no audio track' : 'Quelle hat keine Tonspur'
}
