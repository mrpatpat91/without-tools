import { describe, expect, it } from 'vitest'
import { paletteToCssVariables, paletteToJson } from './image-colors'

describe('palette export', () => {
  const colors = [{ r: 255, g: 0, b: 0 }, { r: 0, g: 0, b: 255 }]
  it('writes CSS variables', () => {
    const css = paletteToCssVariables(colors)
    expect(css).toContain('--palette-1:')
    expect(css).toContain('--palette-2:')
    expect(css.startsWith(':root {')).toBe(true)
  })
  it('writes JSON', () => {
    const parsed = JSON.parse(paletteToJson(colors))
    expect(parsed.colors).toHaveLength(2)
    expect(parsed.colors[0].rgb).toEqual({ r: 255, g: 0, b: 0 })
  })
})
