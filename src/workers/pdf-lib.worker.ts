/// <reference lib="webworker" />

import { PdfCoreFailure, executePdfOperation } from './pdf-lib-core'
import type { PdfWorkerRequest, PdfWorkerResponse, PdfWorkerResult } from './pdf-lib-protocol'

const workerScope: DedicatedWorkerGlobalScope = self as DedicatedWorkerGlobalScope

workerScope.addEventListener('message', (event: MessageEvent<PdfWorkerRequest>) => {
  void processRequest(event.data)
})

async function processRequest(request: PdfWorkerRequest): Promise<void> {
  try {
    const result = await executePdfOperation(request, (progress) => {
      const response: PdfWorkerResponse = { type: 'progress', progress }
      workerScope.postMessage(response)
    })
    const response: PdfWorkerResponse = { type: 'result', result }
    workerScope.postMessage(response, resultTransferables(result))
  } catch (error) {
    // Only stable codes and numeric bounds cross the worker boundary. Parser details stay in the console.
    console.error('[pdf-lib-worker] PDF operation failed.', error)
    const response: PdfWorkerResponse = error instanceof PdfCoreFailure
      ? { type: 'error', code: error.code, details: error.details }
      : { type: 'error', code: 'operation-failed' }
    workerScope.postMessage(response)
  }
}

function resultTransferables(result: PdfWorkerResult): Transferable[] {
  if (result.operation === 'metadata-read') return []
  if (result.operation === 'split') return result.outputs.map(({ data }) => data)
  return [result.data]
}
