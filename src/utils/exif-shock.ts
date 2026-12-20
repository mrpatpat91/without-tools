import type { Locale } from '../types'
import type { ExifSummary } from './exif-metadata'

export type ExifRiskLevel = 'high' | 'medium' | 'clean'

export type ExifLeakCategory =
  | 'gps'
  | 'camera'
  | 'lens'
  | 'captured'
  | 'modified'
  | 'author'
  | 'copyright'
  | 'software'

export interface ExifGpsCoords {
  latitude: number
  longitude: number
  formatted: string
}

export interface ExifLeakedItem {
  category: ExifLeakCategory
  value: string
}

export interface ExifPrivacyAssessment {
  level: ExifRiskLevel
  hasGps: boolean
  gps: ExifGpsCoords | null
  openStreetMapUrl: string | null
  leakedItems: ExifLeakedItem[]
}

export interface ExifLocalizedLeakedItem {
  category: ExifLeakCategory
  label: string
  value: string
}

export interface ExifRiskSummary {
  level: ExifRiskLevel
  badge: string
  headline: string
  explanation: string
  leakedLabels: ExifLocalizedLeakedItem[]
  mapLinkLabel: string | null
  stripCtaLabel: string
  copyJsonLabel: string
}

export type ExifRiskInput = Partial<ExifSummary> & {
  latitude?: number
  longitude?: number
}

const LEAK_FIELD_ORDER: Array<{ category: Exclude<ExifLeakCategory, 'gps'>; key: keyof ExifSummary }> = [
  { category: 'camera', key: 'camera' },
  { category: 'lens', key: 'lens' },
  { category: 'captured', key: 'captured' },
  { category: 'modified', key: 'modified' },
  { category: 'author', key: 'author' },
  { category: 'copyright', key: 'copyright' },
  { category: 'software', key: 'software' },
]

export function parseGpsCoordinates(input: ExifRiskInput): ExifGpsCoords | null {
  if (typeof input.latitude === 'number' && typeof input.longitude === 'number' && isValidLatLon(input.latitude, input.longitude)) {
    return formatGpsCoords(input.latitude, input.longitude)
  }
  if (typeof input.location === 'string') {
    const match = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/u.exec(input.location)
    if (match) {
      const latitude = Number(match[1])
      const longitude = Number(match[2])
      if (isValidLatLon(latitude, longitude)) {
        return formatGpsCoords(latitude, longitude)
      }
    }
  }
  return null
}

export function buildOpenStreetMapUrl(latitude: number, longitude: number, zoom = 15): string | null {
  if (!isValidLatLon(latitude, longitude)) return null
  const clampedZoom = Math.min(19, Math.max(1, Math.round(zoom)))
  const lat = latitude.toFixed(5)
  const lon = longitude.toFixed(5)
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=${clampedZoom}/${lat}/${lon}`
}

export function assessExifPrivacyRisk(data: ExifRiskInput): ExifPrivacyAssessment {
  const gps = parseGpsCoordinates(data)
  const leakedItems: ExifLeakedItem[] = []

  if (gps) {
    leakedItems.push({ category: 'gps', value: gps.formatted })
  }

  for (const { category, key } of LEAK_FIELD_ORDER) {
    const raw = data[key]
    if (typeof raw === 'string' && raw.trim().length > 0) {
      leakedItems.push({ category, value: raw.trim() })
    }
  }

  const level: ExifRiskLevel = gps ? 'high' : leakedItems.length > 0 ? 'medium' : 'clean'
  const openStreetMapUrl = gps ? buildOpenStreetMapUrl(gps.latitude, gps.longitude) : null

  return {
    level,
    hasGps: gps !== null,
    gps,
    openStreetMapUrl,
    leakedItems,
  }
}

export function buildExifRiskSummary(assessment: ExifPrivacyAssessment, locale: Locale): ExifRiskSummary {
  const english = locale === 'en'
  const leakedLabels: ExifLocalizedLeakedItem[] = assessment.leakedItems.map((item) => ({
    category: item.category,
    label: categoryLabel(item.category, english),
    value: item.value,
  }))

  const mapLinkLabel = assessment.openStreetMapUrl
    ? (english ? 'Open coordinates on OpenStreetMap ↗' : 'Koordinaten auf OpenStreetMap öffnen ↗')
    : null
  const stripCtaLabel = english
    ? 'Strip all metadata losslessly (1 click) →'
    : 'Alle Metadaten verlustfrei entfernen (1 Klick) →'
  const copyJsonLabel = english ? 'Copy EXIF JSON' : 'EXIF-JSON kopieren'

  if (assessment.level === 'high') {
    return {
      level: 'high',
      badge: english ? 'HIGH RISK' : 'HOHES RISIKO',
      headline: english
        ? 'HIGH PRIVACY RISK — This photo leaks your exact GPS location'
        : 'HOHES DATENSCHUTZ-RISIKO — Dieses Foto verrät deinen genauen GPS-Standort',
      explanation: english
        ? 'Anyone with this file can pinpoint where and when it was taken. Strip metadata before sharing.'
        : 'Jeder mit dieser Datei kann genau sehen, wo und wann sie aufgenommen wurde. Metadaten vor dem Teilen entfernen.',
      leakedLabels,
      mapLinkLabel,
      stripCtaLabel,
      copyJsonLabel,
    }
  }

  if (assessment.level === 'medium') {
    return {
      level: 'medium',
      badge: english ? 'MEDIUM RISK' : 'MITTLERES RISIKO',
      headline: english
        ? 'MEDIUM PRIVACY RISK — This photo embeds identifying device or time metadata'
        : 'MITTLERES DATENSCHUTZ-RISIKO — Dieses Foto enthält Geräte- oder Zeit-Metadaten',
      explanation: english
        ? 'No GPS coordinates were found, but camera, timestamp, software or author details are still embedded.'
        : 'Keine GPS-Koordinaten gefunden, aber Kamera-, Zeit-, Software- oder Urheberangaben sind noch eingebettet.',
      leakedLabels,
      mapLinkLabel,
      stripCtaLabel,
      copyJsonLabel,
    }
  }

  return {
    level: 'clean',
    badge: english ? 'CLEAN' : 'SAUBER',
    headline: english
      ? 'CLEAN — No identifying EXIF or GPS metadata found'
      : 'SAUBER — Keine identifizierenden EXIF- oder GPS-Daten gefunden',
    explanation: english
      ? 'This file does not expose GPS coordinates, camera model, timestamps or author tags. Safe to share.'
      : 'Diese Datei verrät weder GPS-Standort noch Kamera, Aufnahmezeit oder Urheber. Sicher zum Teilen.',
    leakedLabels,
    mapLinkLabel,
    stripCtaLabel,
    copyJsonLabel,
  }
}

export function formatExifJson(
  filename: string,
  summary: ExifSummary,
  assessment: ExifPrivacyAssessment,
): string {
  return JSON.stringify(
    {
      file: filename,
      riskLevel: assessment.level,
      gps: assessment.gps
        ? {
            latitude: assessment.gps.latitude,
            longitude: assessment.gps.longitude,
          }
        : null,
      metadata: summary,
    },
    null,
    2,
  )
}

function categoryLabel(category: ExifLeakCategory, english: boolean): string {
  switch (category) {
    case 'gps':
      return english ? 'GPS coordinates' : 'GPS-Koordinaten'
    case 'camera':
      return english ? 'Camera / phone' : 'Kamera / Smartphone'
    case 'lens':
      return english ? 'Lens' : 'Objektiv'
    case 'captured':
      return english ? 'Capture timestamp' : 'Aufnahmezeitpunkt'
    case 'modified':
      return english ? 'Modified timestamp' : 'Änderungszeitpunkt'
    case 'author':
      return english ? 'Author' : 'Urheber'
    case 'copyright':
      return 'Copyright'
    case 'software':
      return 'Software'
  }
}

function isValidLatLon(latitude: unknown, longitude: unknown): latitude is number {
  return (
    typeof latitude === 'number' &&
    typeof longitude === 'number' &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  )
}

function formatGpsCoords(latitude: number, longitude: number): ExifGpsCoords {
  return {
    latitude,
    longitude,
    formatted: `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`,
  }
}
