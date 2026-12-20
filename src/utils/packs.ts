import type { LocalizedText, ToolRoute } from '../types'

export type PackId = 'all' | 'claude' | 'students' | 'privacy' | 'freelancer' | 'dev' | 'creator'

export interface PersonaPack {
  readonly id: PackId
  readonly label: LocalizedText
  readonly tagline: LocalizedText
  readonly toolIds: readonly string[]
}

export const PERSONA_PACKS: readonly PersonaPack[] = [
  {
    id: 'all',
    label: {
      en: 'All tools',
      de: 'Alle Tools',
    },
    tagline: {
      en: 'Every browser-local tool — 100% private, 0 KB uploaded, works offline.',
      de: 'Alle Browser-Tools — 100 % lokal, 0 KB Upload, funktioniert offline.',
    },
    toolIds: [],
  },
  {
    id: 'claude',
    label: {
      en: 'Claude Toolkit',
      de: 'Claude-Toolkit',
    },
    tagline: {
      en: 'Beat the 30 MB Project cap, 100-page PDF blind spot, length limits & export chats to Markdown — 0 KB uploaded.',
      de: '30-MB-Projektlimit, 100-Seiten-PDF-Grenze, Kontext-Limits & Chat-Export nach Markdown lösen — 0 KB Upload.',
    },
    toolIds: [
      'aichatexport',
      'aiwatermark',
      'promptmask',
      'llmpack',
      'pdfsplit',
      'pdfcompress',
      'tableconvert',
      'envscan',
      'localsummarize',
      'pdftext',
    ],
  },
  {
    id: 'students',
    label: {
      en: 'Students',
      de: 'Studium & Schule',
    },
    tagline: {
      en: 'Lecture PDFs to LLM context, OCR, word counts & study tools — 100% free, no login.',
      de: 'Vorlesungs-PDFs für KI bündeln, OCR, Wörter zählen & Hausarbeiten-Tools — 100 % kostenfrei.',
    },
    toolIds: [
      'aiwatermark',
      'localsummarize',
      'llmpack',
      'chatwrapped',
      'mdpdf',
      'merge',
      'pdfsplit',
      'pdfcompress',
      'ocr',
      'voice',
      'wordcount',
      'unicodestrip',
      'pdfpages',
      'pdftext',
      'pdfdocx',
      'cv',
      'scan',
      'img2pdf',
    ],
  },
  {
    id: 'privacy',
    label: {
      en: 'Privacy & Safety',
      de: 'Datenschutz & Schutz',
    },
    tagline: {
      en: 'Scrub prompts before ChatGPT, redact IDs & PDFs, strip photo GPS, encrypt files.',
      de: 'Prompts vor ChatGPT anonymisieren, Ausweise & PDFs schwärzen, Foto-GPS löschen, Dateien verschlüsseln.',
    },
    toolIds: [
      'linkclean',
      'aiwatermark',
      'envscan',
      'chatwrapped',
      'promptmask',
      'idcopy',
      'redact',
      'exifview',
      'exif',
      'fileencrypt',
      'pdfpassword',
      'fingerprint',
      'password',
      'hash',
      'unicodestrip',
    ],
  },
  {
    id: 'freelancer',
    label: {
      en: 'Freelancer & B2B',
      de: 'Selbstständige & Büro',
    },
    tagline: {
      en: 'View XRechnung/ZUGFeRD e-invoices, create invoices, SEPA QR codes, sign & archive PDFs.',
      de: 'XRechnung/ZUGFeRD öffnen, Rechnungen erstellen, SEPA-GiroCode, PDFs unterschreiben & PDF/A.',
    },
    toolIds: [
      'erechnung',
      'invoice',
      'epcqr',
      'sign',
      'pdfa',
      'pdfcompress',
      'merge',
      'redact',
      'csv',
      'tableconvert',
      'tablemerge',
      'ki',
      'scan',
    ],
  },
  {
    id: 'dev',
    label: {
      en: 'Developers',
      de: 'Entwickler',
    },
    tagline: {
      en: 'Format JSON/SQL/YAML, inspect JWTs, test regex, pack repo context — 0 secrets leaked.',
      de: 'JSON/SQL/YAML formatieren, JWT prüfen, Regex testen, Repo-Kontext packen — 0 Daten-Leak.',
    },
    toolIds: [
      'envscan',
      'aiwatermark',
      'jsonformat',
      'jwtbase64',
      'sqlformat',
      'yamljson',
      'regextester',
      'cronparse',
      'uuidgen',
      'colorconvert',
      'llmpack',
      'promptmask',
      'diff',
      'favicon',
      'hash',
      'unicodestrip',
    ],
  },
  {
    id: 'creator',
    label: {
      en: 'Creators & Media',
      de: 'Creator & Medien',
    },
    tagline: {
      en: 'Beautify screenshots, extract 4K video frames, trim/compress video, Whisper subtitles.',
      de: 'Screenshots verschönern, 4K-Video-Stills, Video schneiden/komprimieren, Whisper-Untertitel.',
    },
    toolIds: [
      'chatwrapped',
      'aiwatermark',
      'linkclean',
      'shotframe',
      'videoframe',
      'videosocial',
      'videocompress',
      'videotrim',
      'videogif',
      'videomute',
      'videoaudio',
      'audioprocess',
      'voice',
      'social',
      'convert',
      'shrink',
      'background',
      'upscale',
      'wm',
    ],
  },
]

const PACK_BY_ID: ReadonlyMap<PackId, PersonaPack> = new Map(
  PERSONA_PACKS.map((pack) => [pack.id, pack]),
)

export function getPackById(id: string | null | undefined): PersonaPack | undefined {
  if (!id) return undefined
  const normalized = id.trim().toLowerCase() as PackId
  return PACK_BY_ID.get(normalized)
}

export function parsePackParam(search: string): PackId | null {
  if (!search) return null
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const raw = params.get('pack')
  if (!raw) return null
  const pack = getPackById(raw)
  return pack ? pack.id : null
}

export function filterRoutesByPack<T extends Pick<ToolRoute, 'id'>>(
  routes: readonly T[],
  packId: PackId | null | undefined,
): T[] {
  if (!packId || packId === 'all') {
    return [...routes]
  }
  const pack = PACK_BY_ID.get(packId)
  if (!pack) {
    return [...routes]
  }
  const allowed = new Set(pack.toolIds)
  return routes.filter((route) => allowed.has(route.id))
}
