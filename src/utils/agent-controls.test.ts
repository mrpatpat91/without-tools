import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { requireNumericInputByteLimit, selectPrimaryFileInput, validateInputFiles, validateRouteInputFiles } from './agent-controls'
import type { ToolInputLimits, ToolRoute } from '../types'

const limits: ToolInputLimits = {
  max_input_bytes: 10 * 1024 * 1024,
  max_files: 2,
  max_total_bytes: 15 * 1024 * 1024,
}

const streamedOneFileLimits: ToolInputLimits = {
  max_input_bytes: null,
  max_files: 1,
  max_total_bytes: null,
}

function sizedFile(name: string, size: number): File {
  return { name, size } as File
}

describe('file input limits', () => {
  it('rejects an oversized file before a parser can read it', () => {
    const file = sizedFile('large.pdf', 11 * 1024 * 1024)

    expect(validateInputFiles([file], limits, 'de')).toContain('10 MiB')
  })

  it('rejects excessive file count and combined bytes', () => {
    expect(validateInputFiles([
      sizedFile('one.pdf', 1),
      sizedFile('two.pdf', 1),
      sizedFile('three.pdf', 1),
    ], limits, 'en')).toContain('no more than 2')
    expect(validateInputFiles([
      sizedFile('one.pdf', 8 * 1024 * 1024),
      sizedFile('two.pdf', 8 * 1024 * 1024),
    ], limits, 'en')).toContain('combined limit')
  })

  it('accepts files inside every declared limit', () => {
    expect(validateInputFiles([
      sizedFile('one.pdf', 7 * 1024 * 1024),
      sizedFile('two.pdf', 8 * 1024 * 1024),
    ], limits, 'de')).toBeNull()
  })

  it('labels binary byte limits as MiB and GiB', () => {
    const gibibyteLimit: ToolInputLimits = {
      max_input_bytes: 2 * 1024 ** 3,
      max_files: 1,
      max_total_bytes: 2 * 1024 ** 3,
    }

    expect(validateInputFiles([sizedFile('large.bin', 3 * 1024 ** 3)], gibibyteLimit, 'en')).toContain('2 GiB')
  })

  it('allows a streamed file above the former product cap while retaining safe size arithmetic', () => {
    expect(validateInputFiles([sizedFile('archive.iso', 512 * 1024 * 1024 + 1)], streamedOneFileLimits, 'en')).toBeNull()
    expect(validateInputFiles([sizedFile('unsafe.bin', Number.MAX_SAFE_INTEGER + 1)], streamedOneFileLimits, 'en'))
      .toContain('cannot safely measure')
  })

  it('keeps the streamed no-cap form out of numeric decoder paths', () => {
    expect(requireNumericInputByteLimit(limits)).toBe(limits.max_input_bytes)
    expect(() => requireNumericInputByteLimit(streamedOneFileLimits)).toThrow('requires numeric file byte limits')
  })

  it('applies table-convert format-specific text limits before reading', () => {
    const route = {
      id: 'tableconvert',
      inputLimits: {
        max_input_bytes: 256 * 1024 * 1024,
        max_files: 1,
        max_total_bytes: 256 * 1024 * 1024,
      },
    } as ToolRoute
    expect(validateRouteInputFiles([sizedFile('rows.csv', 64 * 1024 * 1024)], route, 'en')).toBeNull()
    expect(validateRouteInputFiles([sizedFile('rows.json', 64 * 1024 * 1024 + 1)], route, 'en'))
      .toContain('CSV and JSON input is limited to 64 MiB')
    expect(validateRouteInputFiles([sizedFile('rows.xlsx', 64 * 1024 * 1024 + 1)], route, 'en')).toBeNull()
  })

  it('does not rewrite an unchanged policy text node from inside its child-list observer', () => {
    const source = readFileSync(new URL('./agent-controls.ts', import.meta.url), 'utf8')

    expect(source).toContain('if (note.textContent !== noteText) note.textContent = noteText')
    expect(source).not.toMatch(/\n\s*note\.textContent = locale ===/u)
  })

  it('selects the primary file picker when a tool exposes secondary pickers like logo or draft', () => {
    const fakeInput = (id: string, name = '') => ({
      id,
      name,
      getAttribute: () => null,
    }) as unknown as HTMLInputElement

    const wmLogo = fakeInput('wm-logo')
    const wmFiles = fakeInput('wm-files')
    expect(selectPrimaryFileInput([wmLogo, wmFiles])).toBe(wmFiles)

    const invLogo = fakeInput('invoice-logo')
    const invDraft = fakeInput('invoice-draft-import')
    expect(selectPrimaryFileInput([invLogo, invDraft])).toBe(invLogo)
  })

  it('does not throw when optional file pickers exist on a route without inputLimits', () => {
    const source = readFileSync(new URL('./agent-controls.ts', import.meta.url), 'utf8')
    expect(source).not.toContain("throw new Error(locale === 'en' ? 'The file limit is missing.'")
  })
})
