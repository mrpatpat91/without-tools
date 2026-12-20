export interface PdfCompressStructureRequest {
  input: ArrayBuffer
  targetBytes: number
  wasmUrl: string
}

export type PdfCompressStructureResponse =
  | { type: 'progress'; step: number; total: number }
  | { type: 'done'; bytes: ArrayBuffer; level: number; replaced: number; reached: boolean; savedBytes: number }
  | { type: 'error' }
