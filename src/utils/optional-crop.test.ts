import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('immediately usable image crops', () => {
  it('enables the shared default in every crop-based image tool', () => {
    for (const name of ['imageedit', 'social', 'favicon', 'idcopy']) {
      const source = readFileSync(new URL(`../tools/${name}.ts`, import.meta.url), 'utf8')
      expect(source, name).toContain('useDefaultSelection: true')
      expect(source, name).toContain('cropEditor.getEffectiveSelection()')
    }
  })

  it('keeps only explicit image-edit crops when mapping a rotation', () => {
    const source = readFileSync(new URL('../tools/imageedit.ts', import.meta.url), 'utf8')
    expect(source).toContain('const previousSelection = cropEditor.getSelection()')
    expect(source).toContain('const selection = cropEditor.getEffectiveSelection()')
  })

  it('returns clear to a visible default instead of disabling the result', () => {
    const editor = readFileSync(new URL('./manual-crop-editor.ts', import.meta.url), 'utf8')
    expect(editor).toContain('this.selection = null')
    expect(editor).toContain('const selection = this.effectiveSelection()')
    expect(editor).toContain('this.clearButton.disabled = !this.selection')
    expect(editor).toContain("this.startButton.hidden = this.useDefaultSelection")
  })

  it('continues a one-finger adjustment from its current crop when pinch starts', () => {
    const editor = readFileSync(new URL('./manual-crop-editor.ts', import.meta.url), 'utf8')
    expect(editor).toContain('this.startPinch(this.selection ?? this.interaction.startSelection, this.interaction.rollbackSelection)')
  })
})
