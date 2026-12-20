export {
  normalizePdfPageRotation,
  reorderPdfPages,
  validatePdfPagePlan,
} from './pdf-page-plan'
export type { PdfPageEdit } from './pdf-page-plan'

import type { PdfPageEdit } from './pdf-page-plan'
import { runPdfWorker } from './pdf-worker'

export interface PdfPageWriteProgress {
  completed: number
  total: number
}

export async function writePdfPages(
  sourceBytes: Uint8Array,
  plan: readonly PdfPageEdit[],
  signal?: AbortSignal,
  onProgress?: (progress: PdfPageWriteProgress) => void,
): Promise<Uint8Array> {
  if (signal?.aborted) throw new DOMException('Operation aborted.', 'AbortError')
  const input = copyBuffer(sourceBytes)
  try {
    const result = await runPdfWorker({
      operation: 'write-pages',
      input,
      options: { plan: plan.map(({ originalIndex, rotation }) => ({ originalIndex, rotation })) },
    }, { signal, onProgress })
    return new Uint8Array(result.data)
  } catch (error) {
    if (signal?.aborted) throw new DOMException('Operation aborted.', 'AbortError')
    throw error
  }
}

function copyBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}
