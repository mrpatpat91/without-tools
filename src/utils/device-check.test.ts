import { describe, expect, it } from 'vitest'
import { formatKeyboardEventValue, resolveDeviceFeatureState } from './device-check'

describe('device feature state', () => {
  it('requires a secure context before checking browser APIs', () => {
    expect(resolveDeviceFeatureState({
      secureContext: false,
      hasGetUserMedia: true,
      hasRequiredApi: true,
    })).toBe('insecure')
  })

  it('distinguishes missing media and feature APIs from available support', () => {
    expect(resolveDeviceFeatureState({ secureContext: true, hasGetUserMedia: false })).toBe('unsupported')
    expect(resolveDeviceFeatureState({ secureContext: true, hasGetUserMedia: true, hasRequiredApi: false })).toBe('unsupported')
    expect(resolveDeviceFeatureState({ secureContext: true, hasGetUserMedia: true })).toBe('available')
  })
})

describe('keyboard display formatting', () => {
  it('shows ordinary keys and physical codes unchanged', () => {
    expect(formatKeyboardEventValue({ key: 'a', code: 'KeyA' }, 'de')).toEqual({ key: 'a', code: 'KeyA' })
  })

  it('localises space and unknown key values', () => {
    expect(formatKeyboardEventValue({ key: ' ', code: 'Space' }, 'de')).toEqual({ key: 'Leertaste', code: 'Space' })
    expect(formatKeyboardEventValue({ key: 'Unidentified', code: '' }, 'en')).toEqual({ key: 'Unknown', code: '—' })
  })

  it('labels dead keys without hiding their event code', () => {
    expect(formatKeyboardEventValue({ key: 'Dead', code: 'Quote' }, 'en')).toEqual({ key: 'Dead key', code: 'Quote' })
  })
})
