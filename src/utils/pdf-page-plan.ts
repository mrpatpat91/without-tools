export interface PdfPageEdit {
  originalIndex: number
  rotation: number
}

export function reorderPdfPages<T>(pages: readonly T[], oldIndex: number, newIndex: number): T[] {
  const reordered = [...pages]
  if (
    !Number.isInteger(oldIndex)
    || !Number.isInteger(newIndex)
    || oldIndex < 0
    || newIndex < 0
    || oldIndex >= reordered.length
    || newIndex >= reordered.length
    || oldIndex === newIndex
  ) return reordered

  const [moved] = reordered.splice(oldIndex, 1)
  reordered.splice(newIndex, 0, moved)
  return reordered
}

export function normalizePdfPageRotation(angle: number): number {
  if (!Number.isFinite(angle) || !Number.isInteger(angle) || angle % 90 !== 0) {
    throw new Error('PDF page rotation must be a multiple of 90 degrees.')
  }
  return ((angle % 360) + 360) % 360
}

export function validatePdfPagePlan(plan: readonly PdfPageEdit[], sourcePageCount: number): PdfPageEdit[] {
  if (!Number.isSafeInteger(sourcePageCount) || sourcePageCount < 1) {
    throw new Error('The source PDF contains no pages.')
  }
  if (!plan.length) throw new Error('At least one PDF page is required.')

  return plan.map(({ originalIndex, rotation }) => {
    if (!Number.isSafeInteger(originalIndex) || originalIndex < 0 || originalIndex >= sourcePageCount) {
      throw new Error('The PDF page plan contains an invalid source page.')
    }
    return { originalIndex, rotation: normalizePdfPageRotation(rotation) }
  })
}
