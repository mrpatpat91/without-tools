import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { resolveIdCopyCrop } from '../tools/idcopy'

describe('optional ID-copy crop', () => {
  it('keeps the full source immediately usable without forcing a crop', () => {
    expect(resolveIdCopyCrop({ x: 0, y: 0, width: 1200, height: 800 }, 1200, 800)).toEqual({
      x: 0,
      y: 0,
      width: 1200,
      height: 800,
    })
  })

  it('covers fractional crop edges with complete source pixels', () => {
    expect(resolveIdCopyCrop({ x: 10.25, y: 20.75, width: 100.5, height: 50.5 }, 1200, 800)).toEqual({
      x: 10,
      y: 21,
      width: 101,
      height: 51,
    })
  })

  it('moves an overhanging crop back inside the original image', () => {
    expect(resolveIdCopyCrop({ x: 1150, y: 20, width: 100, height: 50 }, 1200, 800)).toEqual({
      x: 1100,
      y: 20,
      width: 100,
      height: 50,
    })
  })

  it('creates the cropped pixels before constructing the redaction editor', () => {
    const source = readFileSync(new URL('../tools/idcopy.ts', import.meta.url), 'utf8')
    expect(source).toContain('useDefaultSelection: true')
    expect(source).toContain('cropEditor.getEffectiveSelection()')
    expect(source.indexOf('cropped = renderIdCopyCrop(source, selection)')).toBeLessThan(source.indexOf('new RedactionEditor(canvas, cropped)'))
    expect(source).toContain('Existing redaction bars were removed.')
    expect(source).toContain('Vorhandene Schwärzungsbalken wurden entfernt.')
  })
})
