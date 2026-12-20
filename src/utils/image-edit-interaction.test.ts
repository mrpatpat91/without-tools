import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { imageEditCropOrientationLabels, imageEditFixedRatio, imageEditOutputSize, imageEditRotationDelta } from '../tools/imageedit'

describe('interactive image crop controls', () => {
  it('keeps the visible rotation direction after a single-axis mirror', () => {
    expect(imageEditRotationDelta('right', false, false)).toBe(1)
    expect(imageEditRotationDelta('left', false, false)).toBe(-1)
    expect(imageEditRotationDelta('right', true, false)).toBe(-1)
    expect(imageEditRotationDelta('left', false, true)).toBe(1)
    expect(imageEditRotationDelta('right', true, true)).toBe(1)
  })

  it('creates a usable exact-ratio output for source crops smaller than one ratio unit', () => {
    expect(imageEditOutputSize({ width: 8, height: 4.5 }, { ratio: { width: 16, height: 9 } })).toEqual({ width: 16, height: 9 })
  })

  it('switches every non-square fixed ratio to its reciprocal without duplicating ratio choices', () => {
    expect(imageEditFixedRatio('1:1', true)).toEqual({ width: 1, height: 1 })
    expect(imageEditFixedRatio('4:3', true)).toEqual({ width: 3, height: 4 })
    expect(imageEditFixedRatio('3:2', true)).toEqual({ width: 2, height: 3 })
    expect(imageEditFixedRatio('16:9', true)).toEqual({ width: 9, height: 16 })
    expect(imageEditFixedRatio('free', true)).toBeNull()
    expect(imageEditFixedRatio('original', true)).toBeNull()
  })

  it('announces the current ratio and the explicit reciprocal target in both languages', () => {
    expect(imageEditCropOrientationLabels('en', '3:2', 'landscape')).toEqual({
      text: 'Orientation: Landscape · 3:2',
      ariaLabel: 'Crop orientation: Landscape 3:2. Switch to Portrait 2:3.',
    })
    expect(imageEditCropOrientationLabels('de', '16:9', 'portrait')).toEqual({
      text: 'Ausrichtung: Hochformat · 9:16',
      ariaLabel: 'Ausrichtung des Ausschnitts: Hochformat 9:16. Zu Querformat 16:9 wechseln.',
    })
    expect(imageEditCropOrientationLabels('en', '1:1', 'landscape')).toBeNull()
  })

  it('uses an immediate default, keeps manual edits separate and exports original pixels', () => {
    const tool = readFileSync(new URL('../tools/imageedit.ts', import.meta.url), 'utf8')
    const editor = readFileSync(new URL('./manual-crop-editor.ts', import.meta.url), 'utf8')
    const styles = readFileSync(new URL('../style.css', import.meta.url), 'utf8')
    expect(tool).toContain('new ManualCropEditor')
    expect(tool).toContain('useDefaultSelection: true')
    expect(tool).toContain('const selection = cropEditor.getEffectiveSelection()')
    expect(tool).toContain('const previousSelection = cropEditor.getSelection()')
    expect(tool).toContain('mapImageCropBetweenTransforms(')
    expect(tool).toContain('id="imageedit-orientation"')
    expect(tool).toContain("params.orientation === 'portrait'")
    expect(tool).toContain('imageEditFixedRatio(mode, cropOrientation === \'portrait\')')
    expect(tool).toContain('imageEditCropOrientationLabels')
    expect(tool).toContain('imageEditSupportsCropOrientation')
    expect(tool).toContain('cropRectToPixels(selection')
    expect(tool).toContain("cropSelect.value === 'original' ? {} : currentConstraint(transform)")
    expect(tool).toContain('renderTransformedImageCrop(currentSource')
    expect(tool).not.toContain('positionedImageCrop(')
    expect(styles).toContain('.manual-crop-viewport')
    expect(styles).toContain('touch-action: none')
    expect(editor).toContain("this.viewport.addEventListener('pointerdown'")
    expect(editor).toContain("this.stage.addEventListener('keydown'")
    expect(editor).toContain('getEffectiveSelection(): CropRect | null')
    expect(editor).toContain('centeredCropRect(this.sourceBounds(), this.constraint, 1)')
    expect(editor).toContain("useDefault: 'Standard verwenden'")
    expect(editor).toContain("start: 'Start with keyboard'")
    expect(editor).toContain("event.key === 'Enter' || event.key === ' '")
    expect(editor).toContain('CROP_HANDLES.map')
  })
})
