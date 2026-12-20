import { describe, expect, it } from 'vitest'
import { resolveMetadataUrl } from './seo'

describe('SEO-Metadaten-URLs', () => {
  it('behält den konfigurierten Produktions-Origin auf einer Preview-Domain', () => {
    expect(resolveMetadataUrl(
      '/en/social-media-image-sizes/',
      'https://werkzeuge.example.de/',
      'http://localhost:4173',
    )).toBe('https://werkzeuge.example.de/en/social-media-image-sizes/')
  })

  it('übernimmt nur den Origin und nicht den Pfad einer Service-Worker-Fallbackseite', () => {
    expect(resolveMetadataUrl(
      '/pdf-komprimieren/',
      'https://werkzeuge.example.de/en/',
      'http://localhost:4173',
    )).toBe('https://werkzeuge.example.de/pdf-komprimieren/')
  })

  it('verwendet ohne absolute Build-Metadaten den aktuellen Origin', () => {
    expect(resolveMetadataUrl('/passwort-generator/', '/', 'http://localhost:4173'))
      .toBe('http://localhost:4173/passwort-generator/')
  })
})
