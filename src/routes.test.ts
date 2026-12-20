import { describe, expect, it } from 'vitest'
import { routesByLocale, toolCatalog } from './catalog'

const routesDe = routesByLocale.de
const routesEn = routesByLocale.en

const expectedIds = [
  'convert',
  'shrink',
  'background',
  'wm',
  'upscale',
  'imagecollage',
  'imagecolors',
  'img2pdf',
  'merge',
  'pdfsplit',
  'pdfextract',
  'pdfimages',
  'pdftext',
  'pdfcompare',
  'form',
  'scan',
  'sign',
  'pdfpages',
  'pdfwatermark',
  'pdfnumbers',
  'pdfmetadata',
  'pdfcompress',
  'ocr',
  'ki',
  'exif',
  'exifview',
  'idcopy',
  'redact',
  'csv',
  'tableconvert',
  'diff',
  'qr',
  'passport',
  'voice',
  'social',
  'imageedit',
  'imageresize',
  'cv',
  'favicon',
  'password',
  'hash',
  'unittime',
  'screenrecord',
  'devicecheck',
  'contactfiles',
  'zipfiles',
  'invoice',
  'pdfxlsx',
  'pdfembeddedimages',
  'tablemerge',
  'pdfpassword',
  'pdfdocx',
  'pdfa',
  'videocompress',
  'videoconvert',
  'videoaudio',
  'videotrim',
  'videogif',
  'videomute',
  'videosocial',
  'audioprocess',
  'jsonformat',
  'jwtbase64',
  'wordcount',
  'regextester',
  'mdpdf',
  'sqlformat',
  'yamljson',
  'cronparse',
  'uuidgen',
  'colorconvert',
  'promptmask',
  'llmpack',
  'erechnung',
  'unicodestrip',
  'shotframe',
  'fingerprint',
  'fileencrypt',
  'epcqr',
  'videoframe',
  'chatwrapped',
  'linkclean',
  'envscan',
  'localsummarize',
  'aiwatermark',
  'aichatexport',
  'docconvert',
  'sheetconvert',
]

const inventories = [
  { locale: 'de', routes: routesDe },
  { locale: 'en', routes: routesEn },
] as const
const toolModules = import.meta.glob([
  './tools/*.ts',
])

describe('zweisprachiges Routen-Inventar', () => {
  it('enthält je Sprache genau dieselben 88 Web-Werkzeug-IDs', () => {
    expect(routesDe).toHaveLength(88)
    expect(routesEn).toHaveLength(88)
    expect(routesDe.map(({ id }) => id)).toEqual(routesEn.map(({ id }) => id))
    expect(new Set(routesDe.map(({ id }) => id))).toEqual(new Set(expectedIds))
    expect(routesDe.some(({ id }) => id === 'background')).toBe(true)
    expect(routesEn.some(({ id }) => id === 'background')).toBe(true)
  })

  it('verwendet innerhalb jeder Sprache eindeutige URL-taugliche Slugs', () => {
    const staticPaths = new Set<string>()

    for (const { locale, routes } of inventories) {
      const ids = routes.map(({ id }) => id)
      const slugs = routes.map(({ slug }) => slug)
      expect(new Set(ids).size, `${locale}: IDs`).toBe(ids.length)
      expect(new Set(slugs).size, `${locale}: Slugs`).toBe(slugs.length)

      for (const slug of slugs) {
        expect(slug, `${locale}: ${slug}`).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
        const path = routes.find((entry) => entry.slug === slug)?.path ?? ''
        expect(staticPaths.has(path), `doppelter Pfad ${path}`).toBe(false)
        staticPaths.add(path)
      }
    }
  })

  it('liefert in beiden Sprachen vollständige SEO- und FAQ-Texte', () => {
    for (const { locale, routes } of inventories) {
      for (const route of routes) {
        expect(route.title.trim(), `${locale}/${route.id}: title`).not.toBe('')
        expect(route.meta.trim(), `${locale}/${route.id}: meta`).not.toBe('')
        expect(route.note.trim(), `${locale}/${route.id}: note`).not.toBe('')
        expect(route.faq, `${locale}/${route.id}: FAQ`).toHaveLength(3)
        expect(new Set(route.faq.map(({ q }) => q)).size, `${locale}/${route.id}: FAQ-Fragen`).toBe(3)

        for (const entry of route.faq) {
          expect(entry.q.trim(), `${locale}/${route.id}: FAQ-Frage`).not.toBe('')
          expect(entry.a.trim(), `${locale}/${route.id}: FAQ-Antwort`).not.toBe('')
        }
      }
    }
  })

  it('leitet beide Routeninventare aus genau einem öffentlichen Katalog ab', () => {
    expect(toolCatalog).toHaveLength(88)
    expect(routesDe.map(({ id }) => id)).toEqual(toolCatalog.map(({ id }) => id))
    expect(routesEn.map(({ id }) => id)).toEqual(toolCatalog.map(({ id }) => id))
  })

  it('enthält eigenständige englische Landingpage-Daten für jedes ID-Paar', () => {
    for (const german of routesDe) {
      const english = routesEn.find(({ id }) => id === german.id)
      expect(english, `englischer Datensatz für ${german.id}`).toBeDefined()
      expect(english?.meta).not.toBe(german.meta)
      expect(english?.note).not.toBe(german.note)
      expect(english?.faq.map(({ q }) => q)).not.toEqual(german.faq.map(({ q }) => q))
      expect(english?.path).toMatch(/^\/en\/[a-z0-9]+(?:-[a-z0-9]+)*\/$/)
    }
  })

  it('ordnet die Werkzeuge den fünf Web-Katalogkategorien zu', () => {
    expect(new Set(routesDe.map(({ category }) => category))).toEqual(new Set([
      'Bilder',
      'PDF',
      'Video & Audio',
      'Daten & Büro',
      'Alltag & Technik',
    ]))
    expect(new Set(routesEn.map(({ category }) => category))).toEqual(new Set([
      'Images',
      'PDF',
      'Video & Audio',
      'Data & Office',
      'Everyday & Tech',
    ]))
    expect(routesDe.filter(({ category }) => category === 'Bilder').map(({ id }) => id)).toEqual(
      routesEn.filter(({ category }) => category === 'Images').map(({ id }) => id),
    )

    const expectedCategories = {
      social: ['Bilder', 'Images'],
      csv: ['Daten & Büro', 'Data & Office'],
      diff: ['Daten & Büro', 'Data & Office'],
      cv: ['Daten & Büro', 'Data & Office'],
      favicon: ['Bilder', 'Images'],
      password: ['Alltag & Technik', 'Everyday & Tech'],
      hash: ['Alltag & Technik', 'Everyday & Tech'],
    } as const

    for (const [id, [categoryDe, categoryEn]] of Object.entries(expectedCategories)) {
      expect(routesDe.find((route) => route.id === id)?.category).toBe(categoryDe)
      expect(routesEn.find((route) => route.id === id)?.category).toBe(categoryEn)
    }
  })

  it('führt nur Werkzeuge mit einem echten Release-Blocker als zurückgestellt', () => {
    const allowedStatuses = new Set(['ready', 'soon'])
    const deferred: string[] = []

    for (const { locale, routes } of inventories) {
      expect(routes.every(({ status }) => allowedStatuses.has(status)), locale).toBe(true)
      expect(routes.filter(({ status }) => status === 'soon').map(({ id }) => id), locale).toEqual(deferred)
      expect(routes.filter(({ status }) => status === 'ready'), locale).toHaveLength(88)
      for (const id of ['upscale', 'social', 'ocr', 'diff', 'csv', 'cv', 'favicon', 'password', 'hash', 'tablemerge', 'screenrecord']) {
        expect(routes.find((route) => route.id === id)?.status, `${locale}/${id}`).toBe('ready')
      }
    }
  })

  it('verwendet die kanonischen KI-Werkzeugpfade und den aktuellen Rechtsstand', () => {
    const german = routesDe.find(({ id }) => id === 'ki')
    const english = routesEn.find(({ id }) => id === 'ki')
    expect(german?.slug).toBe('ki-kennzeichnung')
    expect(english?.slug).toBe('label-ai-images')
    expect(german?.note).toContain('Verordnung (EU) 2026/1744')
    expect(english?.note).toContain('Regulation (EU) 2026/1744')
  })

  it('hat für jede Werkzeugroute ein eigenes lazy geladenes Modul', () => {
    for (const id of expectedIds) {
      expect(toolModules[`./tools/${id}.ts`], `Modul für ${id}`).toBeTypeOf('function')
    }
    expect(toolModules['./tools/background.ts']).toBeTypeOf('function')
  })

  it('bezeichnet die automatische Bildanordnung auf Deutsch verständlich als Raster', () => {
    const collage = routesDe.find(({ id }) => id === 'imagecollage')
    const visibleCopy = [
      collage?.sublabel,
      collage?.description,
      collage?.meta,
      collage?.note,
      ...(collage?.faq.flatMap(({ q, a }) => [q, a]) ?? []),
    ].join(' ')

    expect(visibleCopy).toContain('Raster')
    expect(visibleCopy).not.toContain('Kontaktbogen')
  })

  it('erklärt das Schwärzen wahrheitsgemäß pro Seite', () => {
    const german = routesDe.find(({ id }) => id === 'redact')
    const english = routesEn.find(({ id }) => id === 'redact')
    const germanCopy = [german?.description, german?.note, german?.meta].join(' ')
    const englishCopy = [english?.description, english?.note, english?.meta].join(' ')

    expect(germanCopy).toContain('schwarzen Flächen')
    expect(germanCopy).toContain('unberührte Seiten')
    expect(germanCopy).not.toContain('gesamte Textebene')
    expect(englishCopy).toContain('blackout')
    expect(englishCopy).toContain('untouched pages')
    expect(englishCopy).not.toContain('complete text layer')
  })
})
