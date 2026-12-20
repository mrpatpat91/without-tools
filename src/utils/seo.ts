export function resolveMetadataUrl(
  path: string,
  staticCanonical: string | null | undefined,
  runtimeOrigin: string,
): string {
  let origin = runtimeOrigin
  if (staticCanonical && /^https?:\/\//i.test(staticCanonical)) {
    try {
      origin = new URL(staticCanonical).origin
    } catch {
      // Use the runtime origin when generated metadata is malformed.
    }
  }
  return new URL(path, `${origin.replace(/\/$/, '')}/`).href
}
