import { describe, expect, it } from 'vitest'
import { injectXmp, xmpPacket } from './xmp'

const decoder = new TextDecoder()

function app1Payload(bytes: Uint8Array, offset: number): Uint8Array {
  expect(bytes[offset]).toBe(0xff)
  expect(bytes[offset + 1]).toBe(0xe1)
  const declaredLength = (bytes[offset + 2] << 8) | bytes[offset + 3]
  return bytes.subarray(offset + 4, offset + 2 + declaredLength)
}

describe('XMP-Paket', () => {
  it('enthält Quelltyp und Beschreibung im erwarteten IPTC/XMP-Schema', () => {
    const xml = xmpPacket({
      uri: 'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia',
      description: 'KI-generiert – lokal gekennzeichnet.',
    })

    expect(xml).toContain('<Iptc4xmpExt:DigitalSourceType>http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia</Iptc4xmpExt:DigitalSourceType>')
    expect(xml).toContain('<rdf:li xml:lang="x-default">KI-generiert – lokal gekennzeichnet.</rdf:li>')
    expect(xml).toMatch(/^<\?xpacket begin=/)
    expect(xml).toMatch(/<\?xpacket end="w"\?>$/)
  })

  it('maskiert dynamische Werte als XML-Inhalt', () => {
    const xml = xmpPacket({ uri: 'https://example.test/?a=1&b=2', description: '<KI> & "Bild"' })
    expect(xml).toContain('https://example.test/?a=1&amp;b=2')
    expect(xml).toContain('&lt;KI&gt; &amp; &quot;Bild&quot;')
    expect(xml).not.toContain('<KI>')
  })
})

describe('XMP-Injektion in JPEG', () => {
  it('setzt ein APP1-Segment direkt hinter den SOI-Marker', () => {
    const source = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9])
    const sourceBefore = Uint8Array.from(source)
    const xml = '<x:xmpmeta>Größe ✓</x:xmpmeta>'
    const result = injectXmp(source, xml)
    const payload = app1Payload(result, 2)

    expect(source).toEqual(sourceBefore)
    expect(decoder.decode(payload)).toBe(`http://ns.adobe.com/xap/1.0/\u0000${xml}`)
    expect(Array.from(result.subarray(result.length - 2))).toEqual([0xff, 0xd9])
  })

  it('erhält ein vorhandenes JFIF/APP0-Segment vor dem neuen XMP-Segment', () => {
    const source = Uint8Array.from([
      0xff, 0xd8,
      0xff, 0xe0, 0x00, 0x04, 0x12, 0x34,
      0xff, 0xd9,
    ])
    const result = injectXmp(source, '<x:xmpmeta/>')

    expect(Array.from(result.subarray(0, 8))).toEqual(Array.from(source.subarray(0, 8)))
    expect(decoder.decode(app1Payload(result, 8))).toContain('<x:xmpmeta/>')
    expect(Array.from(result.subarray(result.length - 2))).toEqual([0xff, 0xd9])
  })

  it('weist Nicht-JPEGs und zu große APP1-Nutzdaten zurück', () => {
    expect(() => injectXmp(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]), '<x/>')).toThrow(
      'XMP kann nur in JPG geschrieben werden.',
    )
    expect(() => injectXmp(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]), 'x'.repeat(70_000))).toThrow(
      'XMP-Daten sind zu groß.',
    )
  })

  it('ersetzt ein vorhandenes Standard-XMP-Paket statt widersprüchliche Pakete anzuhängen', () => {
    const source = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9])
    const first = injectXmp(source, '<x:xmpmeta>alt</x:xmpmeta>')
    const second = injectXmp(first, '<x:xmpmeta>neu</x:xmpmeta>')
    const text = decoder.decode(second)

    expect(text.match(/http:\/\/ns\.adobe\.com\/xap\/1\.0\//g)).toHaveLength(1)
    expect(text).not.toContain('alt')
    expect(text).toContain('neu')
  })
})
