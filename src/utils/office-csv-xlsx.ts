import { LocalCsvError, tableFromRows, type LocalCsvLimits, type LocalCsvTable } from './local-csv'

export function isSpreadsheetName(name: string): boolean {
  return /\.xlsx?$/i.test(name)
}

/** Reads the first worksheet of an .xlsx/.xls workbook into a table (SheetJS is loaded lazily). */
export async function parseSpreadsheetBytes(bytes: Uint8Array, limits?: Partial<LocalCsvLimits>): Promise<LocalCsvTable> {
  const XLSX = await import('xlsx')
  let rows: unknown[][]
  try {
    const book = XLSX.read(bytes, { type: 'array', cellDates: false })
    const name = book.SheetNames[0]
    if (!name) throw new LocalCsvError('malformed')
    rows = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[name], { header: 1, raw: false, defval: '', blankrows: false })
  } catch (error) {
    if (error instanceof LocalCsvError) throw error
    throw new LocalCsvError('malformed')
  }
  return tableFromRows(rows, bytes.byteLength, limits)
}
