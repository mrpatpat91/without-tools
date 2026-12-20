import type { DecodedImage } from './image'
import { MAX_CANVAS_EDGE, MAX_CANVAS_PIXELS, canvasBlob, fillJpegBackground, releaseCanvas, toCanvas } from './image'

export interface TargetSizeResult {
  blob: Blob
  reached: boolean
}

export async function compressJpegToTarget(image: DecodedImage, targetBytes: number): Promise<TargetSizeResult> {
  let maxDimension = safeInitialDimension(image.width, image.height)
  let best: Blob | null = null
  let smallest: Blob | null = null

  for (let round = 0; round < 10 && !best; round += 1) {
    const canvas = toCanvas(image, maxDimension)
    try {
      fillJpegBackground(canvas)
      let lower = 0.05
      let upper = 0.95
      let candidate: Blob | null = null
      for (let iteration = 0; iteration < 7; iteration += 1) {
        const quality = (lower + upper) / 2
        const blob = await canvasBlob(canvas, 'image/jpeg', quality)
        if (!smallest || blob.size < smallest.size) smallest = blob
        if (blob.size <= targetBytes) {
          candidate = blob
          lower = quality
        } else {
          upper = quality
        }
      }
      if (candidate) {
        best = candidate
      } else {
        const minBlob = await canvasBlob(canvas, 'image/jpeg', 0.05)
        if (!smallest || minBlob.size < smallest.size) smallest = minBlob
        if (maxDimension <= 160) best = smallest
      }
    } finally {
      releaseCanvas(canvas)
    }
    if (!best) maxDimension = Math.max(160, Math.round(maxDimension * 0.72))
  }

  const finalBlob = best ?? smallest
  if (!finalBlob) throw new Error('Zielgröße konnte nicht berechnet werden.')
  return { blob: finalBlob, reached: finalBlob.size <= targetBytes }
}

function safeInitialDimension(width: number, height: number): number {
  const longest = Math.max(width, height)
  const pixelScale = Math.min(1, Math.sqrt(MAX_CANVAS_PIXELS / (width * height)))
  return Math.max(1, Math.floor(Math.min(longest * pixelScale, MAX_CANVAS_EDGE)))
}
