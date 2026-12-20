import { diffWordsWithSpace } from 'diff'
import type { Change } from 'diff'

export interface DiffWorkerRequest {
  left: string
  right: string
}

export type DiffWorkerErrorCode = 'worker-error'

export type DiffWorkerResponse =
  | { ok: true; changes: Change[] }
  | { ok: false; code: DiffWorkerErrorCode }

export function computeWordDiff(
  left: string,
  right: string,
): DiffWorkerResponse {
  return { ok: true, changes: diffWordsWithSpace(left, right) }
}

interface WorkerScopeLike {
  constructor?: { name?: string }
  postMessage(message: DiffWorkerResponse): void
  addEventListener(type: 'message', listener: (event: MessageEvent<DiffWorkerRequest>) => void): void
}

const workerScope = globalThis as unknown as WorkerScopeLike
if (
  typeof document === 'undefined'
  && workerScope.constructor?.name === 'DedicatedWorkerGlobalScope'
  && typeof workerScope.addEventListener === 'function'
  && typeof workerScope.postMessage === 'function'
) {
  workerScope.addEventListener('message', ({ data }) => {
    try {
      workerScope.postMessage(computeWordDiff(data.left, data.right))
    } catch {
      workerScope.postMessage({ ok: false, code: 'worker-error' })
    }
  })
}
