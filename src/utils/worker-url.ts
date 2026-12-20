export interface WorkerLocation {
  href: string
  origin: string
}

/**
 * Resolve an application asset from either a normal page worker or an inline
 * Blob worker. A Blob URL cannot be used as the base for a root-relative URL,
 * but its Location still exposes the creator page's origin.
 */
export function sameOriginWorkerURL(input: string, location: WorkerLocation): string {
  if (!location.origin || location.origin === 'null') {
    throw new Error('Worker assets require an HTTP(S) application origin.')
  }
  const base = new URL('/', `${location.origin}/`)
  const url = new URL(input, base)
  if (url.origin !== base.origin) throw new Error('Worker assets must use the same origin.')
  return url.href
}
