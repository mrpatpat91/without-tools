export interface FaviconPng {
  size: number
  bytes: Uint8Array
}

/** Builds a PNG-in-ICO file (ICONDIR + ICONDIRENTRY per image + PNG payloads). */
export function buildIco(images: readonly FaviconPng[]): Uint8Array {
  if (!images.length || images.length > 0xffff) throw new RangeError('Invalid icon count.')
  const headerSize = 6 + 16 * images.length
  const total = images.reduce((sum, image) => sum + image.bytes.length, headerSize)
  const out = new Uint8Array(total)
  const view = new DataView(out.buffer)
  view.setUint16(0, 0, true)
  view.setUint16(2, 1, true)
  view.setUint16(4, images.length, true)
  let offset = headerSize
  images.forEach((image, index) => {
    if (image.size < 1 || image.size > 256) throw new RangeError('ICO size must be 1-256.')
    const entry = 6 + index * 16
    out[entry] = image.size === 256 ? 0 : image.size
    out[entry + 1] = image.size === 256 ? 0 : image.size
    out[entry + 2] = 0
    out[entry + 3] = 0
    view.setUint16(entry + 4, 1, true)
    view.setUint16(entry + 6, 32, true)
    view.setUint32(entry + 8, image.bytes.length, true)
    view.setUint32(entry + 12, offset, true)
    out.set(image.bytes, offset)
    offset += image.bytes.length
  })
  return out
}

export function faviconManifest(name = 'App'): string {
  return JSON.stringify({
    name,
    short_name: name,
    icons: [
      { src: '/android-chrome-192x192.png', sizes: '192x192', type: 'image/png' },
      { src: '/android-chrome-512x512.png', sizes: '512x512', type: 'image/png' },
    ],
    theme_color: '#ffffff',
    background_color: '#ffffff',
    display: 'standalone',
  }, null, 2) + '\n'
}

export function faviconHtmlSnippet(): string {
  return [
    '<link rel="icon" href="/favicon.ico" sizes="48x48">',
    '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">',
    '<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">',
    '<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">',
    '<link rel="manifest" href="/site.webmanifest">',
  ].join('\n')
}
