import { isOfficeDelimiter } from '../utils/office-decode'
/// <reference lib="webworker" />

import {
  buildTableMergePlan,
  commonTableColumns,
  createTableMergeCsvParts,
  iterateTableMergeRows,
  type NormalizedMergeTable,
  type TableMergePlan,
} from '../utils/table-merge'
import {
  createTableMergeXlsxBytes,
  parseMergeTableBytes,
  TABLE_MERGE_LIMITS,
  TableMergeInputError,
  validateMergeTableCollection,
} from '../utils/table-merge-file'
import type {
  TableMergePreviewData,
  TableMergeWorkerRequest,
  TableMergeWorkerResponse,
} from '../utils/table-merge-worker'

const PREVIEW_ROWS = 6
const PREVIEW_COLUMNS = 10
const scope = self as DedicatedWorkerGlobalScope
let tables: NormalizedMergeTable[] = []
let activePlan: TableMergePlan | null = null

scope.addEventListener('message', ({ data }: MessageEvent<TableMergeWorkerRequest>) => {
  void handle(data).then(
    (response) => {
      const transfers = response.ok && response.operation === 'export' ? [response.bytes] : []
      scope.postMessage(response, transfers)
    },
    () => {
      scope.postMessage({ id: validId(data), ok: false, code: 'worker-failed' } satisfies TableMergeWorkerResponse)
    },
  )
})

async function handle(request: TableMergeWorkerRequest): Promise<TableMergeWorkerResponse> {
  const id = validId(request)
  if (request.operation === 'load') return loadTables(id, request)
  if (request.operation === 'plan') return createPlan(id, request)
  if (request.operation === 'export') return exportPlan(id, request.format)
  return { id, ok: false, code: 'invalid-input' }
}

function loadTables(
  id: number,
  request: Extract<TableMergeWorkerRequest, { operation: 'load' }>,
): TableMergeWorkerResponse {
  tables = []
  activePlan = null
  if (
    !Array.isArray(request.files)
    || request.files.length < 2
    || request.files.length > TABLE_MERGE_LIMITS.maxFiles
    || typeof request.fallbackHeader !== 'string'
    || !request.fallbackHeader.trim()
    || request.fallbackHeader.length > 64
  ) return { id, ok: false, code: 'invalid-input' }

  let totalBytes = 0
  for (const file of request.files) {
    if (!file || !['csv', 'xlsx'].includes(file.format) || !(file.bytes instanceof ArrayBuffer)) {
      return { id, ok: false, code: 'invalid-input' }
    }
    totalBytes += file.bytes.byteLength
    if (
      file.bytes.byteLength > TABLE_MERGE_LIMITS.maxInputBytes
      || !Number.isSafeInteger(totalBytes)
      || totalBytes > TABLE_MERGE_LIMITS.maxTotalInputBytes
    ) return { id, ok: false, code: 'limits' }
  }

  const parsed = []
  for (let index = 0; index < request.files.length; index += 1) {
    const file = request.files[index]
    try {
      parsed.push(parseMergeTableBytes(file.bytes, file.format, request.fallbackHeader, isOfficeDelimiter(request.delimiter) ? request.delimiter : 'auto'))
    } catch (error) {
      const code = error instanceof TableMergeInputError ? error.code : 'parse-failed'
      return { id, ok: false, code, fileIndex: index }
    }
  }
  try {
    validateMergeTableCollection(parsed)
  } catch (error) {
    const code = error instanceof TableMergeInputError ? error.code : 'limits'
    return { id, ok: false, code }
  }
  tables = parsed.map(({ table }) => table)
  return {
    id,
    ok: true,
    operation: 'load',
    commonColumns: commonTableColumns(tables),
    inputRowCount: tables.reduce((total, table) => total + table.rows.length, 0),
  }
}

function createPlan(
  id: number,
  request: Extract<TableMergeWorkerRequest, { operation: 'plan' }>,
): TableMergeWorkerResponse {
  activePlan = null
  if (tables.length < 2) return { id, ok: false, code: 'not-loaded' }
  if (request.mode !== 'append' && request.mode !== 'deduplicate') {
    return { id, ok: false, code: 'invalid-input' }
  }
  if (
    request.mode === 'deduplicate'
    && (typeof request.keyColumn !== 'string' || !commonTableColumns(tables).includes(request.keyColumn))
  ) return { id, ok: false, code: 'invalid-key' }

  try {
    const plan = buildTableMergePlan(tables, request.mode, request.keyColumn)
    activePlan = plan
    const preview: TableMergePreviewData = {
      columns: [...plan.columns],
      rows: [],
      rowCount: plan.rowCount,
    }
    for (const row of iterateTableMergeRows(plan)) {
      preview.rows.push(row.slice(0, PREVIEW_COLUMNS))
      if (preview.rows.length >= PREVIEW_ROWS) break
    }
    return { id, ok: true, operation: 'plan', preview }
  } catch {
    return { id, ok: false, code: request.mode === 'deduplicate' ? 'invalid-key' : 'invalid-input' }
  }
}

async function exportPlan(id: number, format: unknown): Promise<TableMergeWorkerResponse> {
  const plan = activePlan
  if (!plan) return { id, ok: false, code: 'not-loaded' }
  try {
    if (format === 'xlsx') {
      const bytes = createTableMergeXlsxBytes(plan.columns, iterateTableMergeRows(plan))
      return { id, ok: true, operation: 'export', bytes }
    }
    const parts = createTableMergeCsvParts(
      plan,
      1_048_576,
      TABLE_MERGE_LIMITS.maxOutputBytes - 3,
    )
    const bytes = await new Blob(['\uFEFF', ...parts], { type: 'text/csv;charset=utf-8' }).arrayBuffer()
    if (bytes.byteLength > TABLE_MERGE_LIMITS.maxOutputBytes) {
      return { id, ok: false, code: 'export-too-large' }
    }
    return { id, ok: true, operation: 'export', bytes }
  } catch (error) {
    return { id, ok: false, code: error instanceof RangeError ? 'export-too-large' : 'parse-failed' }
  }
}

function validId(value: unknown): number {
  return value && typeof value === 'object' && 'id' in value && Number.isSafeInteger(value.id) ? Number(value.id) : 0
}

export {}
