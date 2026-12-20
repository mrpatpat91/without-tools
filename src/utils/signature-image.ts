export const MAX_SIGNATURE_IMAGE_PIXELS = 16_000_000
export const WHITE_BACKGROUND_CUTOFF = 10
export const OPAQUE_INK_DISTANCE = 192
export const SIGNATURE_ALPHA_GAMMA = 0.75
export const VISIBLE_SIGNATURE_ALPHA = 8

export interface SignatureImageBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface SignatureImageResult {
  pixels: Uint8ClampedArray
  bounds: SignatureImageBounds | null
  backgroundRemoved: boolean
  hadTransparency: boolean
}

export type SignatureRasterKind = 'png' | 'jpeg' | 'webp'

/** Detects only supported raster formats by their file signatures. */
export function detectSignatureRasterKind(bytes: Uint8Array): SignatureRasterKind | null {
  if (
    bytes.length >= 8
    && bytes[0] === 0x89
    && bytes[1] === 0x50
    && bytes[2] === 0x4e
    && bytes[3] === 0x47
    && bytes[4] === 0x0d
    && bytes[5] === 0x0a
    && bytes[6] === 0x1a
    && bytes[7] === 0x0a
  ) return 'png'

  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg'

  if (
    bytes.length >= 12
    && bytes[0] === 0x52
    && bytes[1] === 0x49
    && bytes[2] === 0x46
    && bytes[3] === 0x46
    && bytes[8] === 0x57
    && bytes[9] === 0x45
    && bytes[10] === 0x42
    && bytes[11] === 0x50
  ) return 'webp'

  return null
}

/**
 * Makes a white background transparent without mutating the supplied RGBA pixels.
 * Images that already contain any transparency are copied byte-for-byte instead.
 */
export function removeSignatureBackground(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): SignatureImageResult {
  assertSignaturePixels(rgba, width, height)
  const pixels = new Uint8ClampedArray(rgba)
  const hadTransparency = hasTransparency(pixels)

  if (hadTransparency) {
    return {
      pixels,
      bounds: findVisibleAlphaBounds(pixels, width, height),
      backgroundRemoved: false,
      hadTransparency: true,
    }
  }

  let backgroundRemoved = false
  for (let offset = 0; offset < pixels.length; offset += 4) {
    const red = pixels[offset]
    const green = pixels[offset + 1]
    const blue = pixels[offset + 2]
    const distanceFromWhite = 255 - Math.min(red, green, blue)
    const alpha = alphaForWhiteDistance(distanceFromWhite)

    if (alpha < 255) backgroundRemoved = true
    pixels[offset + 3] = alpha
    if (alpha === 0) {
      pixels[offset] = 0
      pixels[offset + 1] = 0
      pixels[offset + 2] = 0
      continue
    }
    if (alpha === 255) continue

    const normalizedAlpha = alpha / 255
    pixels[offset] = unmatteWhite(red, normalizedAlpha)
    pixels[offset + 1] = unmatteWhite(green, normalizedAlpha)
    pixels[offset + 2] = unmatteWhite(blue, normalizedAlpha)
  }

  return {
    pixels,
    bounds: findVisibleAlphaBounds(pixels, width, height),
    backgroundRemoved,
    hadTransparency: false,
  }
}

/** Returns the smallest x/y/width/height rectangle containing visible alpha. */
export function findVisibleAlphaBounds(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  minimumAlpha = VISIBLE_SIGNATURE_ALPHA,
): SignatureImageBounds | null {
  assertSignaturePixels(rgba, width, height)
  if (!Number.isInteger(minimumAlpha) || minimumAlpha < 1 || minimumAlpha > 255) {
    throw new RangeError('minimumAlpha must be an integer from 1 to 255.')
  }

  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const alpha = rgba[(y * width + x) * 4 + 3]
      if (alpha < minimumAlpha) continue
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
    }
  }

  if (maxX < minX || maxY < minY) return null
  return {
    x: minX,
    y: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  }
}

function assertSignaturePixels(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new RangeError('Signature image dimensions must be positive integers.')
  }
  if (width > MAX_SIGNATURE_IMAGE_PIXELS / height) {
    throw new RangeError(`Signature images are limited to ${MAX_SIGNATURE_IMAGE_PIXELS} pixels.`)
  }
  const expectedLength = width * height * 4
  if (rgba.length !== expectedLength) {
    throw new RangeError(`Expected ${expectedLength} RGBA values, received ${rgba.length}.`)
  }
}

function hasTransparency(rgba: Uint8Array | Uint8ClampedArray): boolean {
  for (let offset = 3; offset < rgba.length; offset += 4) {
    if (rgba[offset] < 255) return true
  }
  return false
}

function alphaForWhiteDistance(distance: number): number {
  if (distance <= WHITE_BACKGROUND_CUTOFF) return 0
  if (distance >= OPAQUE_INK_DISTANCE) return 255
  const normalized = (distance - WHITE_BACKGROUND_CUTOFF) / (OPAQUE_INK_DISTANCE - WHITE_BACKGROUND_CUTOFF)
  return Math.round(255 * Math.pow(normalized, SIGNATURE_ALPHA_GAMMA))
}

function unmatteWhite(channel: number, alpha: number): number {
  return Math.round((channel - 255 * (1 - alpha)) / alpha)
}
