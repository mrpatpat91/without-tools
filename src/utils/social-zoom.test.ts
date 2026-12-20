import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('social crop', () => {
  it('offers a centred default, allows an owner adjustment and exports from original pixels', () => {
    const source = readFileSync(new URL('../tools/social.ts', import.meta.url), 'utf8')
    expect(source).toContain('new ManualCropEditor')
    expect(source).toContain('useDefaultSelection: true')
    expect(source).toContain('const selection = cropEditor.getEffectiveSelection()')
    expect(source).toContain('cropRectToPixels(selection')
    expect(source).toContain('renderDecodedImageCrop(currentSource, crop')
    expect(source).not.toContain('centeredImageCrop')
    expect(source).not.toContain('coverScale')
  })
})
