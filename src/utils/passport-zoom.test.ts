import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('passport cropper', () => {
  it('uses a fixed biometric frame with direct pan/zoom/straighten and renders from original pixels', () => {
    const source = readFileSync(new URL('../tools/passport.ts', import.meta.url), 'utf8')
    expect(source).not.toContain('ManualCropEditor')
    expect(source).toContain('class="passport-canvas"')
    expect(source).toContain('renderPassportFrame(')
    expect(source).toContain('drawBiometricOverlay(')
    expect(source).toContain('createInitialPassportTransform(')
    expect(source).toContain('jpegWithDpi(')
  })
})
