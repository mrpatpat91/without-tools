export interface DigitalSourceType {
  uri: string
  description: string
}

const XMP_HEADER = new TextEncoder().encode('http://ns.adobe.com/xap/1.0/\u0000')

export function xmpPacket(type: DigitalSourceType): string {
  return '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>'
    + '<x:xmpmeta xmlns:x="adobe:ns:meta/">'
    + '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
    + '<rdf:Description rdf:about=""'
    + ' xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/"'
    + ' xmlns:dc="http://purl.org/dc/elements/1.1/">'
    + `<Iptc4xmpExt:DigitalSourceType>${escapeXml(type.uri)}</Iptc4xmpExt:DigitalSourceType>`
    + `<dc:description><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(type.description)}</rdf:li></rdf:Alt></dc:description>`
    + '</rdf:Description></rdf:RDF></x:xmpmeta>'
    + '<?xpacket end="w"?>'
}

export function injectXmp(bytes: Uint8Array, xml: string): Uint8Array {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('XMP kann nur in JPG geschrieben werden.')
  const source = removeExistingStandardXmp(bytes)
  const payload = new Uint8Array(XMP_HEADER.length + new TextEncoder().encode(xml).length)
  payload.set(XMP_HEADER)
  payload.set(new TextEncoder().encode(xml), XMP_HEADER.length)
  const length = payload.length + 2
  if (length > 65_535) throw new Error('XMP-Daten sind zu groß.')
  const segment = new Uint8Array(4 + payload.length)
  segment[0] = 0xff
  segment[1] = 0xe1
  segment[2] = (length >> 8) & 255
  segment[3] = length & 255
  segment.set(payload, 4)
  let offset = 2
  if (source[2] === 0xff && source[3] === 0xe0) offset = 4 + ((source[4] << 8) | source[5])
  const output = new Uint8Array(source.length + segment.length)
  output.set(source.subarray(0, offset), 0)
  output.set(segment, offset)
  output.set(source.subarray(offset), offset + segment.length)
  return output
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function removeExistingStandardXmp(bytes: Uint8Array): Uint8Array {
  const retained: Uint8Array[] = []
  let cursor = 0
  let offset = 2
  let removed = false

  while (offset + 1 < bytes.length && bytes[offset] === 0xff) {
    const markerStart = offset
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1
    const marker = bytes[offset]
    if (marker === 0xda || marker === 0xd9) break
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 1
      continue
    }
    if (offset + 2 >= bytes.length) break
    const length = (bytes[offset + 1] << 8) | bytes[offset + 2]
    if (length < 2) break
    const payloadStart = offset + 3
    const segmentEnd = offset + 1 + length
    if (segmentEnd > bytes.length) break

    if (marker === 0xe1 && startsWith(bytes, payloadStart, XMP_HEADER)) {
      retained.push(bytes.subarray(cursor, markerStart))
      cursor = segmentEnd
      removed = true
    }
    offset = segmentEnd
  }

  if (!removed) return bytes
  retained.push(bytes.subarray(cursor))
  const length = retained.reduce((total, part) => total + part.length, 0)
  const output = new Uint8Array(length)
  let outputOffset = 0
  for (const part of retained) {
    output.set(part, outputOffset)
    outputOffset += part.length
  }
  return output
}

function startsWith(bytes: Uint8Array, offset: number, prefix: Uint8Array): boolean {
  if (offset + prefix.length > bytes.length) return false
  for (let index = 0; index < prefix.length; index += 1) {
    if (bytes[offset + index] !== prefix[index]) return false
  }
  return true
}
