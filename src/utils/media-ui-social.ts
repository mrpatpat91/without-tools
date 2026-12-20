/**
 * Interactive crop geometry and canvas preview helpers for social video export.
 */

export interface SocialFocus {
  x: number
  y: number
}

export interface CropRect {
  sx: number
  sy: number
  sw: number
  sh: number
}

export interface PreviewLayout {
  frameRect: { x: number, y: number, width: number, height: number }
  cropWidthFrac: number
  cropHeightFrac: number
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5
  return value < 0 ? 0 : value > 1 ? 1 : value
}

export function clampFocus(focus: SocialFocus): SocialFocus {
  return { x: clamp01(focus.x), y: clamp01(focus.y) }
}

/**
 * Exact crop rectangle in source pixels matching `drawSocial(..., 'fill', focus)`.
 */
export function computeSocialCropRect(
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number,
  focus: SocialFocus = { x: 0.5, y: 0.5 },
): CropRect {
  if (sourceWidth <= 0 || sourceHeight <= 0 || targetWidth <= 0 || targetHeight <= 0) {
    throw new RangeError('Invalid video or target dimensions.')
  }
  const scale = Math.max(targetWidth / sourceWidth, targetHeight / sourceHeight)
  const sw = targetWidth / scale
  const sh = targetHeight / scale
  const safe = clampFocus(focus)
  const sx = (sourceWidth - sw) * safe.x
  const sy = (sourceHeight - sh) * safe.y
  return { sx, sy, sw, sh }
}

/**
 * Converts a pointer position over the preview frame into a normalized focus
 * point `(fx, fy)` that centres the fill crop window on the pointer.
 */
export function focusFromCropPointer(
  pointerX: number,
  pointerY: number,
  layout: PreviewLayout,
): SocialFocus {
  const { frameRect, cropWidthFrac, cropHeightFrac } = layout
  const nx = frameRect.width > 0 ? (pointerX - frameRect.x) / frameRect.width : 0.5
  const ny = frameRect.height > 0 ? (pointerY - frameRect.y) / frameRect.height : 0.5
  const slackX = 1 - cropWidthFrac
  const slackY = 1 - cropHeightFrac
  const x = slackX > 1e-6 ? clamp01((nx - cropWidthFrac / 2) / slackX) : 0.5
  const y = slackY > 1e-6 ? clamp01((ny - cropHeightFrac / 2) / slackY) : 0.5
  return { x, y }
}

/**
 * Renders the current video frame onto a preview canvas with the active fill
 * crop overlay (dimmed outer region, rule-of-thirds lines, focus crosshair) or
 * fit letterbox preview.
 */
export function drawSocialCropPreview(
  canvas: HTMLCanvasElement,
  video: HTMLVideoElement,
  targetWidth: number,
  targetHeight: number,
  mode: 'fill' | 'fit',
  focus: SocialFocus,
): PreviewLayout | null {
  const context = canvas.getContext('2d')
  const sourceWidth = video.videoWidth
  const sourceHeight = video.videoHeight
  if (!context || !sourceWidth || !sourceHeight) return null

  const cw = canvas.width
  const ch = canvas.height
  context.clearRect(0, 0, cw, ch)
  context.fillStyle = '#111317'
  context.fillRect(0, 0, cw, ch)

  if (mode === 'fit') {
    // Draw the target aspect frame centred in canvas, then fit the video inside it.
    const frameScale = Math.min((cw - 16) / targetWidth, (ch - 16) / targetHeight)
    const fw = targetWidth * frameScale
    const fh = targetHeight * frameScale
    const fx = (cw - fw) / 2
    const fy = (ch - fh) / 2
    context.fillStyle = '#000'
    context.fillRect(fx, fy, fw, fh)
    const vidScale = Math.min(fw / sourceWidth, fh / sourceHeight)
    const vw = sourceWidth * vidScale
    const vh = sourceHeight * vidScale
    if (video.readyState >= 2) {
      context.drawImage(video, fx + (fw - vw) / 2, fy + (fh - vh) / 2, vw, vh)
    }
    context.strokeStyle = '#4f8cff'
    context.lineWidth = 2
    context.strokeRect(fx + 1, fy + 1, fw - 2, fh - 2)
    return {
      frameRect: { x: fx, y: fy, width: fw, height: fh },
      cropWidthFrac: 1,
      cropHeightFrac: 1,
    }
  }

  // Fill mode: draw full source frame centred in canvas, then overlay crop box.
  const fitScale = Math.min((cw - 12) / sourceWidth, (ch - 12) / sourceHeight)
  const fw = sourceWidth * fitScale
  const fh = sourceHeight * fitScale
  const fx = (cw - fw) / 2
  const fy = (ch - fh) / 2
  if (video.readyState >= 2) {
    context.drawImage(video, fx, fy, fw, fh)
  } else {
    context.fillStyle = '#20242c'
    context.fillRect(fx, fy, fw, fh)
  }

  const crop = computeSocialCropRect(sourceWidth, sourceHeight, targetWidth, targetHeight, focus)
  const cx = fx + crop.sx * fitScale
  const cy = fy + crop.sy * fitScale
  const cropW = crop.sw * fitScale
  const cropH = crop.sh * fitScale

  // Dim outside the crop window (four rectangles around the crop box)
  context.fillStyle = 'rgba(0, 0, 0, 0.58)'
  context.fillRect(fx, fy, fw, Math.max(0, cy - fy))
  context.fillRect(fx, cy + cropH, fw, Math.max(0, fy + fh - (cy + cropH)))
  context.fillRect(fx, cy, Math.max(0, cx - fx), cropH)
  context.fillRect(cx + cropW, cy, Math.max(0, fx + fw - (cx + cropW)), cropH)

  // Rule of thirds subtle grid inside crop window
  context.strokeStyle = 'rgba(255, 255, 255, 0.28)'
  context.lineWidth = 1
  for (const frac of [1 / 3, 2 / 3]) {
    context.beginPath()
    context.moveTo(cx + cropW * frac, cy)
    context.lineTo(cx + cropW * frac, cy + cropH)
    context.moveTo(cx, cy + cropH * frac)
    context.lineTo(cx + cropW, cy + cropH * frac)
    context.stroke()
  }

  // Crop border
  context.strokeStyle = '#4f8cff'
  context.lineWidth = 2
  context.strokeRect(cx + 1, cy + 1, Math.max(1, cropW - 2), Math.max(1, cropH - 2))

  // Focus crosshair at centre of crop window
  const midX = cx + cropW / 2
  const midY = cy + cropH / 2
  context.strokeStyle = '#ffffff'
  context.lineWidth = 1.5
  context.beginPath()
  context.arc(midX, midY, 5, 0, Math.PI * 2)
  context.moveTo(midX - 10, midY)
  context.lineTo(midX + 10, midY)
  context.moveTo(midX, midY - 10)
  context.lineTo(midX, midY + 10)
  context.stroke()

  return {
    frameRect: { x: fx, y: fy, width: fw, height: fh },
    cropWidthFrac: crop.sw / sourceWidth,
    cropHeightFrac: crop.sh / sourceHeight,
  }
}
