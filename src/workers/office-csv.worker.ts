/// <reference lib="webworker" />

import { LocalCsvError, parseLocalCsv } from '../utils/local-csv'
import { isSpreadsheetName, parseSpreadsheetBytes } from '../utils/office-csv-xlsx'
import type { OfficeCsvRequest, OfficeCsvResponse } from '../utils/office-csv-protocol'

const scope = self as DedicatedWorkerGlobalScope

scope.addEventListener('message', ({ data }: MessageEvent<OfficeCsvRequest>) => {
  void (async () => {
    try {
      const bytes = new Uint8Array(data.buffer)
      const table = isSpreadsheetName(data.name)
        ? await parseSpreadsheetBytes(bytes)
        : await parseLocalCsv(bytes, { fallbackEncoding: 'windows-1252' })
      scope.postMessage({ ok: true, table } satisfies OfficeCsvResponse)
    } catch (error) {
      const code = error instanceof LocalCsvError ? error.code : 'error'
      scope.postMessage({ ok: false, code } satisfies OfficeCsvResponse)
    }
  })()
})
