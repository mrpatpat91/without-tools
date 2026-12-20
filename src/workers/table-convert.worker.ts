import { isOfficeDelimiter } from '../utils/office-decode'
/// <reference lib="webworker" />

import { TABLE_CONVERT_LIMITS, TableConvertError, validateTableInputBytes } from '../utils/table-convert'
import {
  createTableConvertExport,
  createTableConvertPreview,
  disposeTableConvertSession,
  parseTableConvertWorkbook,
  type TableConvertSession,
} from '../utils/table-convert-core'
import type { TableWorkerRequest, TableWorkerResponse } from '../utils/table-convert-worker'

const scope = self as DedicatedWorkerGlobalScope
let session: TableConvertSession | null = null

scope.addEventListener('message', ({ data }: MessageEvent<TableWorkerRequest>) => {
  void handle(data).then(
    (response) => {
      const transfers = response.ok && response.operation === 'export' ? [response.bytes] : []
      scope.postMessage(response, transfers)
    },
    (error) => {
      disposeSession()
      const code = error instanceof TableConvertError ? error.code : 'worker-failed'
      scope.postMessage({ id: validId(data), ok: false, code } satisfies TableWorkerResponse)
    },
  )
})

async function handle(request: TableWorkerRequest): Promise<TableWorkerResponse> {
  const id = validId(request)
  if (request.operation === 'load') {
    disposeSession()
    if (
      !(request.bytes instanceof ArrayBuffer)
      || !['csv', 'xlsx', 'json'].includes(request.format)
      || typeof request.english !== 'boolean'
    ) {
      return { id, ok: false, code: 'invalid-input' }
    }
    try {
      validateTableInputBytes(request.bytes.byteLength, request.format)
      session = parseTableConvertWorkbook(request.bytes, request.format, request.english, isOfficeDelimiter(request.delimiter) ? request.delimiter : 'auto')
      return {
        id,
        ok: true,
        operation: 'load',
        sheetNames: [...session.sheetNames],
        preview: createTableConvertPreview(session, session.sheetNames[0]),
      }
    } catch (error) {
      disposeSession()
      return { id, ok: false, code: error instanceof TableConvertError ? error.code : 'parse-failed' }
    }
  }
  if (
    !session
    || typeof request.sheetName !== 'string'
    || request.sheetName.length < 1
    || request.sheetName.length > TABLE_CONVERT_LIMITS.maxSheetNameCharacters
    || !session.sheetNames.includes(request.sheetName)
  ) {
    return { id, ok: false, code: 'invalid-input' }
  }
  if (request.operation === 'preview') {
    try {
      return { id, ok: true, operation: 'preview', preview: createTableConvertPreview(session, request.sheetName) }
    } catch (error) {
      return { id, ok: false, code: error instanceof TableConvertError ? error.code : 'parse-failed' }
    }
  }
  if (request.operation !== 'export' || !['csv', 'xlsx', 'json'].includes(request.format)) {
    return { id, ok: false, code: 'invalid-input' }
  }
  try {
    if (typeof request.english !== 'boolean') return { id, ok: false, code: 'invalid-input' }
    const output = createTableConvertExport(session, request.sheetName, request.format, request.english)
    return { id, ok: true, operation: 'export', ...output }
  } catch (error) {
    return { id, ok: false, code: error instanceof TableConvertError ? error.code : 'parse-failed' }
  }
}

function disposeSession(): void {
  disposeTableConvertSession(session)
  session = null
}

function validId(value: unknown): number {
  return value && typeof value === 'object' && 'id' in value && Number.isSafeInteger(value.id) ? Number(value.id) : 0
}

export {}
