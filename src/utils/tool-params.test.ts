import { describe, expect, it } from 'vitest'
import { parseRouteToolParameters, parseToolParameter, parseToolParameters } from './tool-params'
import type { ToolParameterDefinition } from '../types'
import tools from '../generated/tools.json'

const definitions: ToolParameterDefinition[] = [
  { name: 'target_kb', type: 'integer', min: 1, max: 51_200, control_id: 'shrink-kb' },
  { name: 'format', type: 'enum', values: ['jpg', 'webp'] },
  { name: 'visible', type: 'boolean' },
  { name: 'scale', type: 'number', min: .1, max: 8 },
  { name: 'label', type: 'string', max_length: 32, pattern: '^[a-z]+$' },
]

describe('tool URL parameters', () => {
  it('parses only declared, valid and single values', () => {
    expect(parseToolParameters(definitions, new URLSearchParams(
      'target_kb=500&format=webp&visible=0&scale=1.5&label=hello&unknown=x',
    ))).toEqual({ target_kb: 500, format: 'webp', visible: false, scale: 1.5, label: 'hello' })
  })

  it('silently ignores invalid, out-of-range and duplicate values', () => {
    expect(parseToolParameters(definitions, new URLSearchParams(
      'target_kb=0&format=png&visible=maybe&scale=Infinity&label=a&label=b',
    ))).toEqual({})
  })

  it('uses strict integer syntax and finite numeric bounds', () => {
    expect(parseToolParameter(definitions[0], '12.5')).toBeUndefined()
    expect(parseToolParameter(definitions[0], '500')).toBe(500)
    expect(parseToolParameter(definitions[3], '8.01')).toBeUndefined()
    expect(parseToolParameter(definitions[4], 'Hello')).toBeUndefined()
    expect(parseToolParameter(definitions[4], 'a'.repeat(33))).toBeUndefined()
  })

  it('accepts upscale 2×/4× scale, detail boost, and output format while discarding unsupported scales', () => {
    const upscale = tools.find((tool) => tool.id === 'upscale')
    expect(upscale?.params.map((parameter) => parameter.name)).toEqual(['scale', 'detail', 'format'])
    expect(parseToolParameters(
      upscale?.params as ToolParameterDefinition[],
      new URLSearchParams('scale=4&detail=crisp&format=png'),
    )).toEqual({ scale: '4', detail: 'crisp', format: 'png' })
    expect(parseToolParameters(
      upscale?.params as ToolParameterDefinition[],
      new URLSearchParams('scale=8&format=webp'),
    )).toEqual({ format: 'webp' })
  })

  it('allows only the declared crop orientation for image editing', () => {
    const imageedit = tools.find((tool) => tool.id === 'imageedit')
    expect(imageedit?.params.map((parameter) => parameter.name)).toEqual(['crop', 'orientation', 'format'])
    expect(parseToolParameters(
      imageedit?.params as ToolParameterDefinition[],
      new URLSearchParams('crop=3%3A2&orientation=portrait&format=png&direction=portrait'),
    )).toEqual({ crop: '3:2', orientation: 'portrait', format: 'png' })
  })

  it('passes only exact removed enum values to their original route for visible migration notes', () => {
    for (const [id, query, expected] of [
      ['voice', 'model=base', { model: 'base' }],
      ['videoaudio', 'bitrate_kbps=192', { bitrate_kbps: '192' }],
      ['audioprocess', 'format=mp3', { format: 'mp3' }],
    ] as const) {
      const tool = tools.find((entry) => entry.id === id)
      expect(tool?.params.some((parameter) => parameter.name in expected)).toBe(false)
      expect(parseRouteToolParameters(
        id,
        tool?.params as ToolParameterDefinition[],
        new URLSearchParams(query),
      )).toEqual(expected)
    }
  })

  it('keeps legacy migration parsing fail-closed and route-scoped', () => {
    const voice = tools.find((tool) => tool.id === 'voice')
    const definitions = voice?.params as ToolParameterDefinition[]
    expect(parseRouteToolParameters('voice', definitions, new URLSearchParams('model=large'))).toEqual({})
    expect(parseRouteToolParameters('voice', definitions, new URLSearchParams('model=base&model=tiny'))).toEqual({})
    expect(parseRouteToolParameters('hash', [], new URLSearchParams('model=base&format=mp3&bitrate_kbps=192'))).toEqual({})
    expect(parseRouteToolParameters(
      'audioprocess',
      [{ name: 'format', type: 'enum', values: ['wav'] }],
      new URLSearchParams('format=mp3'),
    )).toEqual({})
  })
})
