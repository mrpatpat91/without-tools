import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

function toolSource(name: string): string {
  return readFileSync(new URL(`../tools/${name}.ts`, import.meta.url), 'utf8')
}

describe('visible file-limit copy', () => {
  it('distinguishes signing source and prepared-output envelopes', () => {
    const source = toolSource('sign')

    expect(source).toContain('source image up to 150 MiB · prepared signature up to 20 MiB')
    expect(source).toContain('Quellbild bis 150 MiB · vorbereitete Unterschrift bis 20 MiB')
    expect(source).toContain('PDF up to 150 MiB')
    expect(source).toContain('PDF bis 150 MiB')
  })

  it('keeps the hash claim scoped to the product cap rather than technically unlimited', () => {
    const source = toolSource('hash')

    expect(source).toContain('no product file-size cap; browser, filesystem and runtime limits can still apply.')
    expect(source).toContain('ohne Produkt-Dateigrößengrenze gestreamt; Browser, Dateisystem und Laufzeit können dennoch Grenzen setzen.')
    expect(source).not.toMatch(/unlimited/i)
  })
})
