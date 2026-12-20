export type DeviceFeatureState = 'available' | 'insecure' | 'unsupported'
export type DeviceCheckLocale = 'de' | 'en'

export interface DeviceFeatureSupport {
  secureContext: boolean
  hasGetUserMedia: boolean
  hasRequiredApi?: boolean
}

export interface KeyboardEventValue {
  key: string
  code: string
}

export interface KeyboardDisplayValue {
  key: string
  code: string
}

export function resolveDeviceFeatureState({
  secureContext,
  hasGetUserMedia,
  hasRequiredApi = true,
}: DeviceFeatureSupport): DeviceFeatureState {
  if (!secureContext) return 'insecure'
  return hasGetUserMedia && hasRequiredApi ? 'available' : 'unsupported'
}

export function formatKeyboardEventValue(
  event: KeyboardEventValue,
  locale: DeviceCheckLocale,
): KeyboardDisplayValue {
  const key = event.key === ' '
    ? (locale === 'en' ? 'Space' : 'Leertaste')
    : !event.key || event.key === 'Unidentified'
      ? (locale === 'en' ? 'Unknown' : 'Unbekannt')
      : event.key === 'Dead'
        ? (locale === 'en' ? 'Dead key' : 'Tottaste')
        : event.key
  return {
    key,
    code: event.code || '—',
  }
}
