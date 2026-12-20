import type { LocalCsvErrorCode, LocalCsvTable } from './local-csv'

export interface OfficeCsvRequest { buffer: ArrayBuffer; name: string }
export type OfficeCsvResponse =
  | { ok: true; table: LocalCsvTable }
  | { ok: false; code: LocalCsvErrorCode | 'error' }
