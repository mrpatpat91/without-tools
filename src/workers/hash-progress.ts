/**
 * SHA-256 still reads 1 MiB chunks, but reports at most once per 16 MiB so a
 * long local hash cannot overwhelm the main-thread message queue. Completion
 * is always reported even when the final interval is smaller.
 */
export const HASH_PROGRESS_REPORT_BYTES = 16 * 1_048_576

export function shouldReportHashProgress(
  lastReportedBytes: number,
  processedBytes: number,
  totalBytes: number,
): boolean {
  return processedBytes === totalBytes
    || processedBytes - lastReportedBytes >= HASH_PROGRESS_REPORT_BYTES
}
