import { describe, expect, it } from 'vitest'
import {
  assessExifPrivacyRisk,
  buildExifRiskSummary,
  buildOpenStreetMapUrl,
  formatExifJson,
  parseGpsCoordinates,
} from './exif-shock'

describe('exif-shock', () => {
  describe('parseGpsCoordinates & buildOpenStreetMapUrl', () => {
    it('parses location strings into coordinates and builds click-only OpenStreetMap URLs', () => {
      const gps = parseGpsCoordinates({ location: '48.13715, 11.57612' })
      expect(gps).toEqual({
        latitude: 48.13715,
        longitude: 11.57612,
        formatted: '48.13715, 11.57612',
      })
      expect(buildOpenStreetMapUrl(48.13715, 11.57612)).toBe(
        'https://www.openstreetmap.org/?mlat=48.13715&mlon=11.57612#map=15/48.13715/11.57612',
      )
    })

    it('accepts negative coordinates and numeric latitude/longitude', () => {
      const gps = parseGpsCoordinates({ latitude: -33.86882, longitude: 151.20929 })
      expect(gps).toEqual({
        latitude: -33.86882,
        longitude: 151.20929,
        formatted: '-33.86882, 151.20929',
      })
    })

    it('rejects out-of-range or malformed coordinates', () => {
      expect(parseGpsCoordinates({ location: '95.00000, 11.57612' })).toBeNull()
      expect(parseGpsCoordinates({ location: '48.13715, 181.00000' })).toBeNull()
      expect(parseGpsCoordinates({ location: 'not-a-coord' })).toBeNull()
      expect(buildOpenStreetMapUrl(Number.NaN, 11.5)).toBeNull()
    })
  })

  describe('assessExifPrivacyRisk', () => {
    it('returns high risk when GPS is present and lists all leaked items', () => {
      const assessment = assessExifPrivacyRisk({
        hasMetadata: true,
        location: '52.52001, 13.40495',
        camera: 'Apple iPhone 15 Pro',
        lens: 'iPhone 15 Pro back triple camera 6.765mm f/1.78',
        captured: '2026:05:14 14:22:09',
        author: 'Jane Doe',
        copyright: '© 2026 Jane Doe',
        software: 'iOS 19.1',
      })

      expect(assessment.level).toBe('high')
      expect(assessment.hasGps).toBe(true)
      expect(assessment.openStreetMapUrl).toBe(
        'https://www.openstreetmap.org/?mlat=52.52001&mlon=13.40495#map=15/52.52001/13.40495',
      )
      expect(assessment.leakedItems.map((item) => item.category)).toEqual([
        'gps',
        'camera',
        'lens',
        'captured',
        'author',
        'copyright',
        'software',
      ])
    })

    it('returns medium risk when no GPS is present but device, timestamp, software or author exists', () => {
      const assessment = assessExifPrivacyRisk({
        hasMetadata: true,
        camera: 'Sony ILCE-7M4',
        captured: '2026:05:14 14:22:09',
        software: 'Adobe Lightroom 7.2',
      })

      expect(assessment.level).toBe('medium')
      expect(assessment.hasGps).toBe(false)
      expect(assessment.gps).toBeNull()
      expect(assessment.openStreetMapUrl).toBeNull()
      expect(assessment.leakedItems).toEqual([
        { category: 'camera', value: 'Sony ILCE-7M4' },
        { category: 'captured', value: '2026:05:14 14:22:09' },
        { category: 'software', value: 'Adobe Lightroom 7.2' },
      ])
    })

    it('returns clean when no identifying EXIF or GPS metadata is found', () => {
      const assessment = assessExifPrivacyRisk({
        hasMetadata: false,
        dimensions: '1920 × 1080',
      })

      expect(assessment.level).toBe('clean')
      expect(assessment.hasGps).toBe(false)
      expect(assessment.openStreetMapUrl).toBeNull()
      expect(assessment.leakedItems).toEqual([])
    })
  })

  describe('buildExifRiskSummary', () => {
    it('builds punchy EN and DE summaries for high risk', () => {
      const assessment = assessExifPrivacyRisk({
        hasMetadata: true,
        location: '48.13715, 11.57612',
        camera: 'Apple iPhone 15 Pro',
      })

      const en = buildExifRiskSummary(assessment, 'en')
      expect(en.level).toBe('high')
      expect(en.headline).toBe('HIGH PRIVACY RISK — This photo leaks your exact GPS location')
      expect(en.mapLinkLabel).toBe('Open coordinates on OpenStreetMap ↗')
      expect(en.stripCtaLabel).toContain('Strip all metadata')
      expect(en.copyJsonLabel).toBe('Copy EXIF JSON')
      expect(en.leakedLabels[0]).toEqual({
        category: 'gps',
        label: 'GPS coordinates',
        value: '48.13715, 11.57612',
      })

      const de = buildExifRiskSummary(assessment, 'de')
      expect(de.level).toBe('high')
      expect(de.headline).toBe('HOHES DATENSCHUTZ-RISIKO — Dieses Foto verrät deinen genauen GPS-Standort')
      expect(de.mapLinkLabel).toBe('Koordinaten auf OpenStreetMap öffnen ↗')
      expect(de.stripCtaLabel).toContain('Alle Metadaten')
      expect(de.copyJsonLabel).toBe('EXIF-JSON kopieren')
    })

    it('builds EN and DE summaries for medium and clean assessments without map links', () => {
      const medium = assessExifPrivacyRisk({ hasMetadata: true, camera: 'Canon EOS R5' })
      const clean = assessExifPrivacyRisk({ hasMetadata: false })

      expect(buildExifRiskSummary(medium, 'en').mapLinkLabel).toBeNull()
      expect(buildExifRiskSummary(medium, 'de').badge).toBe('MITTLERES RISIKO')
      expect(buildExifRiskSummary(clean, 'en').badge).toBe('CLEAN')
      expect(buildExifRiskSummary(clean, 'de').badge).toBe('SAUBER')
    })
  })

  describe('formatExifJson', () => {
    it('serializes file, riskLevel, gps and metadata as pretty JSON', () => {
      const summary = {
        hasMetadata: true,
        camera: 'Apple iPhone 15 Pro',
        location: '48.13715, 11.57612',
      }
      const assessment = assessExifPrivacyRisk(summary)
      const parsed = JSON.parse(formatExifJson('vacation.jpg', summary, assessment)) as {
        file: string
        riskLevel: string
        gps: { latitude: number; longitude: number } | null
        metadata: typeof summary
      }

      expect(parsed.file).toBe('vacation.jpg')
      expect(parsed.riskLevel).toBe('high')
      expect(parsed.gps).toEqual({ latitude: 48.13715, longitude: 11.57612 })
      expect(parsed.metadata).toEqual(summary)
    })
  })
})
