import { describe, expect, it } from 'vitest'
import { computeCenterCrop, computeContainSize, detectJpgOrPngFormat } from './office2-image'

describe('office2 image helpers', () => {
  it('accepts only JPG and PNG files', () => {
    expect(detectJpgOrPngFormat({ name: 'photo.jpg', type: 'image/jpeg' })).toBe('jpeg')
    expect(detectJpgOrPngFormat({ name: 'logo.PNG', type: '' })).toBe('png')
    expect(detectJpgOrPngFormat({ name: 'vector.svg', type: 'image/svg+xml' })).toBeNull()
    expect(detectJpgOrPngFormat({ name: 'photo.webp', type: 'image/webp' })).toBeNull()
  })

  it('crops landscape and tall images to square or 3:4 portrait without upscaling', () => {
    expect(computeCenterCrop(1200, 800, 'square', 480)).toEqual({
      sx: 200,
      sy: 0,
      sw: 800,
      sh: 800,
      targetWidth: 480,
      targetHeight: 480,
    })

    expect(computeCenterCrop(1200, 800, 'portrait', 480)).toEqual({
      sx: 300,
      sy: 0,
      sw: 600,
      sh: 800,
      targetWidth: 360,
      targetHeight: 480,
    })

    expect(computeCenterCrop(200, 200, 'square', 480)).toEqual({
      sx: 0,
      sy: 0,
      sw: 200,
      sh: 200,
      targetWidth: 200,
      targetHeight: 200,
    })
  })

  it('scales logos proportionally inside a target bounding box', () => {
    expect(computeContainSize(400, 100, 140, 48)).toEqual({ width: 140, height: 35 })
    expect(computeContainSize(100, 200, 140, 48)).toEqual({ width: 24, height: 48 })
  })
})
