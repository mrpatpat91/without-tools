/**
 * Pure-TypeScript colour quantiser for GIF frames: histogram median cut
 * (≤256 colours) plus optional Floyd–Steinberg error diffusion.
 * No dependencies, no dynamic code.
 */

const BITS = 5
const LEVELS = 1 << BITS
const BINS = LEVELS * LEVELS * LEVELS

interface Box {
  keys: number[]
  count: number
}

function binKey(r: number, g: number, b: number): number {
  return ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)
}

function channelOf(key: number, channel: 0 | 1 | 2): number {
  return channel === 0 ? key >> 10 : channel === 1 ? (key >> 5) & 31 : key & 31
}

/** Composite RGBA over black, matching the GIF writer's opaque output. */
function opaque(value: number, alpha: number): number {
  return alpha === 255 ? value : Math.round(value * alpha / 255)
}

/**
 * Returns a flat RGB palette (length = 3 × colours, colours ≤ maxColors).
 * Always returns at least one colour.
 */
export function medianCutPalette(rgba: ArrayLike<number>, maxColors = 256): Uint8Array {
  const limit = Math.max(1, Math.min(256, Math.floor(maxColors)))
  const counts = new Uint32Array(BINS)
  const sums = new Float64Array(BINS * 3)
  for (let index = 0; index + 3 < rgba.length; index += 4) {
    const alpha = rgba[index + 3]
    const r = opaque(rgba[index], alpha)
    const g = opaque(rgba[index + 1], alpha)
    const b = opaque(rgba[index + 2], alpha)
    const key = binKey(r, g, b)
    counts[key] += 1
    sums[key * 3] += r
    sums[key * 3 + 1] += g
    sums[key * 3 + 2] += b
  }
  const all: number[] = []
  let total = 0
  for (let key = 0; key < BINS; key += 1) {
    if (counts[key]) {
      all.push(key)
      total += counts[key]
    }
  }
  if (!all.length) return Uint8Array.of(0, 0, 0)
  const boxes: Box[] = [{ keys: all, count: total }]
  while (boxes.length < limit) {
    // Split the most populated box that still holds more than one colour.
    let pick = -1
    for (let index = 0; index < boxes.length; index += 1) {
      if (boxes[index].keys.length > 1 && (pick < 0 || boxes[index].count > boxes[pick].count)) pick = index
    }
    if (pick < 0) break
    const box = boxes[pick]
    const ranges: [number, number][] = [[LEVELS, -1], [LEVELS, -1], [LEVELS, -1]]
    for (const key of box.keys) {
      for (const channel of [0, 1, 2] as const) {
        const value = channelOf(key, channel)
        if (value < ranges[channel][0]) ranges[channel][0] = value
        if (value > ranges[channel][1]) ranges[channel][1] = value
      }
    }
    let widest: 0 | 1 | 2 = 0
    for (const channel of [1, 2] as const) {
      if (ranges[channel][1] - ranges[channel][0] > ranges[widest][1] - ranges[widest][0]) widest = channel
    }
    const sorted = box.keys.slice().sort((a, b) => channelOf(a, widest) - channelOf(b, widest) || a - b)
    let running = 0
    let cut = 0
    for (; cut < sorted.length - 1; cut += 1) {
      running += counts[sorted[cut]]
      if (running * 2 >= box.count) break
    }
    cut = Math.min(sorted.length - 2, cut)
    const left = sorted.slice(0, cut + 1)
    const right = sorted.slice(cut + 1)
    const leftCount = left.reduce((sum, key) => sum + counts[key], 0)
    boxes.splice(pick, 1, { keys: left, count: leftCount }, { keys: right, count: box.count - leftCount })
  }
  const palette = new Uint8Array(boxes.length * 3)
  boxes.forEach((box, index) => {
    let r = 0
    let g = 0
    let b = 0
    for (const key of box.keys) {
      r += sums[key * 3]
      g += sums[key * 3 + 1]
      b += sums[key * 3 + 2]
    }
    palette[index * 3] = Math.round(r / box.count)
    palette[index * 3 + 1] = Math.round(g / box.count)
    palette[index * 3 + 2] = Math.round(b / box.count)
  })
  return palette
}

/** Pads a flat RGB palette with black to exactly 256 entries (GIF colour table). */
export function padPalette256(palette: Uint8Array): Uint8Array {
  const table = new Uint8Array(768)
  table.set(palette.subarray(0, 768))
  return table
}

function nearestFinder(palette: Uint8Array): (r: number, g: number, b: number) => number {
  const count = palette.length / 3
  const cache = new Int16Array(BINS).fill(-1)
  return (r, g, b) => {
    const key = binKey(r, g, b)
    const cached = cache[key]
    if (cached >= 0) return cached
    // Evaluate at the bin centre so the cache is exact for its key.
    const cr = (r & 0xf8) | 4
    const cg = (g & 0xf8) | 4
    const cb = (b & 0xf8) | 4
    let best = 0
    let bestDistance = Infinity
    for (let index = 0; index < count; index += 1) {
      const dr = palette[index * 3] - cr
      const dg = palette[index * 3 + 1] - cg
      const db = palette[index * 3 + 2] - cb
      const distance = dr * dr * 2 + dg * dg * 4 + db * db * 3
      if (distance < bestDistance) {
        bestDistance = distance
        best = index
        if (!distance) break
      }
    }
    cache[key] = best
    return best
  }
}

/** Maps RGBA pixels to palette indices, optionally with Floyd–Steinberg dithering. */
export function quantizeToPalette(rgba: ArrayLike<number>, width: number, height: number, palette: Uint8Array, dither: boolean): Uint8Array {
  if (rgba.length !== width * height * 4) throw new RangeError('Pixel buffer does not match the frame size.')
  const find = nearestFinder(palette)
  const indices = new Uint8Array(width * height)
  if (!dither) {
    for (let source = 0, target = 0; target < indices.length; source += 4, target += 1) {
      const alpha = rgba[source + 3]
      indices[target] = find(opaque(rgba[source], alpha), opaque(rgba[source + 1], alpha), opaque(rgba[source + 2], alpha))
    }
    return indices
  }
  const stride = (width + 2) * 3
  let current = new Float32Array(stride)
  let next = new Float32Array(stride)
  const clamp = (value: number): number => value < 0 ? 0 : value > 255 ? 255 : value
  for (let y = 0; y < height; y += 1) {
    next.fill(0)
    for (let x = 0; x < width; x += 1) {
      const source = (y * width + x) * 4
      const alpha = rgba[source + 3]
      const slot = (x + 1) * 3
      const r = clamp(opaque(rgba[source], alpha) + current[slot])
      const g = clamp(opaque(rgba[source + 1], alpha) + current[slot + 1])
      const b = clamp(opaque(rgba[source + 2], alpha) + current[slot + 2])
      const index = find(Math.round(r), Math.round(g), Math.round(b))
      indices[y * width + x] = index
      const errors = [r - palette[index * 3], g - palette[index * 3 + 1], b - palette[index * 3 + 2]]
      for (let channel = 0; channel < 3; channel += 1) {
        const error = errors[channel]
        current[slot + 3 + channel] += error * 7 / 16
        next[slot - 3 + channel] += error * 3 / 16
        next[slot + channel] += error * 5 / 16
        next[slot + 3 + channel] += error / 16
      }
    }
    const swap = current
    current = next
    next = swap
  }
  return indices
}

export interface QuantizedFrame {
  indices: Uint8Array
  palette: Uint8Array
}

export function quantizeFrame(rgba: ArrayLike<number>, width: number, height: number, options: { dither?: boolean, maxColors?: number } = {}): QuantizedFrame {
  const palette = medianCutPalette(rgba, options.maxColors ?? 256)
  return { palette, indices: quantizeToPalette(rgba, width, height, palette, Boolean(options.dither)) }
}
