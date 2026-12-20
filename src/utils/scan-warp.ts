import type { DocumentPoint, DocumentQuad } from './document-corners'

/** Row-major 3x3 matrix (h33 = 1). */
export type Homography = [number, number, number, number, number, number, number, number, number]

/** Solve A·x = b by Gauss-Jordan elimination with partial pivoting (A is n×n, mutated copies). */
export function solveLinearSystem(matrix: number[][], vector: number[]): number[] {
  const n = vector.length
  const a = matrix.map((row, i) => [...row, vector[i]])
  for (let col = 0; col < n; col += 1) {
    let pivot = col
    for (let row = col + 1; row < n; row += 1) if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row
    if (Math.abs(a[pivot][col]) < 1e-12) throw new RangeError('Degenerate corner configuration.')
    ;[a[col], a[pivot]] = [a[pivot], a[col]]
    for (let row = 0; row < n; row += 1) {
      if (row === col) continue
      const factor = a[row][col] / a[col][col]
      if (factor === 0) continue
      for (let k = col; k <= n; k += 1) a[row][k] -= factor * a[col][k]
    }
  }
  return a.map((row, i) => row[n] / row[i])
}

/** Homography mapping the four `from` points onto the four `to` points. */
export function computeHomography(from: readonly DocumentPoint[], to: readonly DocumentPoint[]): Homography {
  if (from.length !== 4 || to.length !== 4) throw new RangeError('Four point pairs are required.')
  const rows: number[][] = []
  const rhs: number[] = []
  for (let i = 0; i < 4; i += 1) {
    const { x, y } = from[i]
    const { x: u, y: v } = to[i]
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y])
    rhs.push(u)
    rows.push([0, 0, 0, x, y, 1, -v * x, -v * y])
    rhs.push(v)
  }
  const h = solveLinearSystem(rows, rhs)
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1]
}

export function applyHomography(h: Homography, point: DocumentPoint): DocumentPoint {
  const w = h[6] * point.x + h[7] * point.y + h[8]
  return { x: (h[0] * point.x + h[1] * point.y + h[2]) / w, y: (h[3] * point.x + h[4] * point.y + h[5]) / w }
}

/**
 * Inverse-mapped bilinear warp: output pixel (x,y) of the flat page is sampled from the source quad.
 * Source and result are RGBA buffers.
 */
export function warpPerspective(
  source: Uint8ClampedArray, sourceWidth: number, sourceHeight: number,
  quad: DocumentQuad, outWidth: number, outHeight: number,
): Uint8ClampedArray {
  const target: DocumentPoint[] = [
    { x: 0, y: 0 }, { x: outWidth - 1, y: 0 }, { x: outWidth - 1, y: outHeight - 1 }, { x: 0, y: outHeight - 1 },
  ]
  const inverse = computeHomography(target, [quad.topLeft, quad.topRight, quad.bottomRight, quad.bottomLeft])
  const out = new Uint8ClampedArray(outWidth * outHeight * 4)
  for (let y = 0; y < outHeight; y += 1) {
    for (let x = 0; x < outWidth; x += 1) {
      const w = inverse[6] * x + inverse[7] * y + 1
      const sx = Math.min(sourceWidth - 1, Math.max(0, (inverse[0] * x + inverse[1] * y + inverse[2]) / w))
      const sy = Math.min(sourceHeight - 1, Math.max(0, (inverse[3] * x + inverse[4] * y + inverse[5]) / w))
      const x0 = Math.floor(sx)
      const y0 = Math.floor(sy)
      const x1 = Math.min(sourceWidth - 1, x0 + 1)
      const y1 = Math.min(sourceHeight - 1, y0 + 1)
      const fx = sx - x0
      const fy = sy - y0
      const o = (y * outWidth + x) * 4
      for (let c = 0; c < 4; c += 1) {
        const top = source[(y0 * sourceWidth + x0) * 4 + c] * (1 - fx) + source[(y0 * sourceWidth + x1) * 4 + c] * fx
        const bottom = source[(y1 * sourceWidth + x0) * 4 + c] * (1 - fx) + source[(y1 * sourceWidth + x1) * 4 + c] * fx
        out[o + c] = top * (1 - fy) + bottom * fy
      }
    }
  }
  return out
}

export function toGrayscale(rgba: Uint8ClampedArray): Uint8ClampedArray {
  const gray = new Uint8ClampedArray(rgba.length / 4)
  for (let i = 0; i < gray.length; i += 1) gray[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2]
  return gray
}

/**
 * Bradley adaptive threshold using an integral image. A pixel becomes black when it is more than
 * `percent` % darker than the mean of its window. Returns a 0/255 gray buffer.
 */
export function bradleyThreshold(
  gray: Uint8ClampedArray, width: number, height: number, percent = 15, windowSize = Math.max(3, Math.floor(Math.min(width, height) / 8)),
): Uint8ClampedArray {
  const stride = width + 1
  const integral = new Float64Array(stride * (height + 1))
  for (let y = 0; y < height; y += 1) {
    let rowSum = 0
    for (let x = 0; x < width; x += 1) {
      rowSum += gray[y * width + x]
      integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1] + rowSum
    }
  }
  const half = Math.max(1, windowSize >> 1)
  const out = new Uint8ClampedArray(width * height)
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - half)
    const y1 = Math.min(height - 1, y + half)
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - half)
      const x1 = Math.min(width - 1, x + half)
      const count = (x1 - x0 + 1) * (y1 - y0 + 1)
      const sum = integral[(y1 + 1) * stride + x1 + 1] - integral[y0 * stride + x1 + 1]
        - integral[(y1 + 1) * stride + x0] + integral[y0 * stride + x0]
      out[y * width + x] = gray[y * width + x] * count <= sum * (100 - percent) / 100 ? 0 : 255
    }
  }
  return out
}
