import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { renderLlmsText, renderWebCatalog, validateCatalog, webCatalog } from './generate-catalog-assets.mjs'

const catalog = JSON.parse(await readFile(new URL('../public/tools.json', import.meta.url), 'utf8'))
const web = webCatalog(catalog)
const MEBIBYTE = 1024 ** 2

describe('agent-readable tool catalog', () => {
  it('strictly validates all 88 local tools', () => {
    expect(() => validateCatalog(catalog)).not.toThrow()
    expect(catalog).toHaveLength(88)
    expect(catalog.every((tool) => tool.local_processing === true && ['ready', 'soon'].includes(tool.status))).toBe(true)
    expect(catalog.filter((tool) => tool.status === 'ready')).toHaveLength(88)
    expect(catalog.filter((tool) => tool.status === 'soon')).toHaveLength(0)
  })

  it('publishes all 88 web tools including person background removal', () => {
    expect(web).toHaveLength(88)
    expect(catalog.filter((tool) => tool.platforms?.web === false)).toHaveLength(0)
    expect(catalog.find((tool) => tool.id === 'background')).toMatchObject({
      platforms: { web: true, ios: true },
      status: 'ready',
    })
    expect(web.some((tool) => tool.id === 'background')).toBe(true)
    for (const id of ['videocompress', 'videoconvert', 'videoaudio', 'videotrim', 'videogif', 'videomute', 'videosocial', 'audioprocess', 'voice']) {
      expect(catalog.find((tool) => tool.id === id)?.platforms).toEqual({ web: true, ios: true })
    }
  })

  it('rejects unknown fields, non-local processing and duplicate routes', () => {
    expect(() => validateCatalog([{ ...catalog[0], unexpected: true }])).toThrow(/unexpected.*not allowed/)
    expect(() => validateCatalog([{ ...catalog[0], local_processing: false }])).toThrow(/local_processing.*exactly true/)
    expect(() => validateCatalog([
      catalog[0],
      { ...catalog[1], route: { ...catalog[1].route, de: catalog[0].route.de } },
    ])).toThrow(/duplicate route/)
  })

  it('allows null byte limits only for one streamed file and keeps every other cap numeric', () => {
    const hash = catalog.find((tool) => tool.id === 'hash')
    expect(hash?.input_limits).toEqual({ max_input_bytes: null, max_files: 1, max_total_bytes: null })
    expect(catalog.filter((tool) => tool.id !== 'hash' && tool.accepts.length > 0).every((tool) => (
      Number.isSafeInteger(tool.input_limits?.max_input_bytes)
      && Number.isSafeInteger(tool.input_limits?.max_total_bytes)
    ))).toBe(true)
    expect(() => validateCatalog([{
      ...hash,
      input_limits: { max_input_bytes: null, max_files: 1, max_total_bytes: 1 },
    }])).toThrow(/null byte limits are only valid together/)
    expect(() => validateCatalog([{
      ...hash,
      input_limits: { max_input_bytes: null, max_files: 2, max_total_bytes: null },
    }])).toThrow(/null byte limits are only valid together/)
    expect(() => validateCatalog([{
      ...hash,
      input_limits: { max_input_bytes: Number.MAX_SAFE_INTEGER + 1, max_files: 1, max_total_bytes: Number.MAX_SAFE_INTEGER + 1 },
    }])).toThrow(/positive safe integer/)
  })

  it('keeps published media and hash limit copy tied to their actual envelopes', async () => {
    const findTool = (id) => catalog.find((tool) => tool.id === id)
    const localizedCopy = (tool) => [
      tool.description.de,
      tool.description.en,
      tool.ui.note.de,
      tool.ui.note.en,
      tool.seo.description.de,
      tool.seo.description.en,
      ...tool.seo.faq.de.flatMap(({ q, a }) => [q, a]),
      ...tool.seo.faq.en.flatMap(({ q, a }) => [q, a]),
    ].join('\n')

    const sign = findTool('sign')
    expect(sign?.input_limits).toEqual({
      max_input_bytes: 150 * MEBIBYTE,
      max_files: 1,
      max_total_bytes: 150 * MEBIBYTE,
    })
    const signCopy = localizedCopy(sign)
    expect(signCopy).toContain('Bild und PDF jeweils bis 150 MiB')
    expect(signCopy).toContain('prepared PNG signature up to 20 MiB')
    expect(signCopy).toContain('Only the web isolates a white background')
    expect(signCopy).toContain('iOS preserves the image background or existing transparency and shares only the finished PDF')
    expect(signCopy).not.toContain('PNG, JPG und WebP werden bis 150 MB')
    expect(sign?.seo.faq.de[2].a).toContain('unabhängig frei ziehen und skalieren')
    expect(sign?.seo.faq.en[2].a).toContain('independently drag and scale the signature')
    expect(sign?.seo.faq.en[2].a).not.toContain('At the bottom left')
    expect(signCopy).toContain('optional date and location')
    expect(signCopy).toContain('optionales Datum und optionalen Ort')
    expect(signCopy).toContain('unsupported by the embedded PDF font')
    expect(signCopy).toContain('nicht ersetzt')
    const signWorker = await readFile(new URL('../src/workers/pdf-sign.worker.ts', import.meta.url), 'utf8')
    expect(signWorker).toContain('request.signature.byteLength > 20 * 1024 * 1024')
    expect(signWorker).toContain('const MAX_PDF_BYTES = 150 * 1024 * 1024')

    for (const [id, bytes, unit] of [
      ['audioprocess', 256 * MEBIBYTE, '256 MiB'],
      ['videoconvert', 512 * MEBIBYTE, '512 MiB'],
      ['videotrim', 512 * MEBIBYTE, '512 MiB'],
      ['videogif', 512 * MEBIBYTE, '512 MiB'],
      ['videomute', 512 * MEBIBYTE, '512 MiB'],
      ['videosocial', 512 * MEBIBYTE, '512 MiB'],
    ]) {
      const tool = findTool(id)
      expect(tool?.input_limits).toEqual({ max_input_bytes: bytes, max_files: 1, max_total_bytes: bytes })
      const copy = localizedCopy(tool)
      expect(copy).toContain(unit)
      expect(copy).not.toContain(unit.replace(' MiB', ' MB'))
    }

    const audioCopy = localizedCopy(findTool('audioprocess'))
    expect(audioCopy).not.toContain('Dauer- oder Dateigrenze')
    expect(audioCopy).not.toContain('duration or file limit')

    const videoAudio = findTool('videoaudio')
    const videoAudioCopy = localizedCopy(videoAudio)
    expect(videoAudio?.input_limits).toEqual({ max_input_bytes: 512 * MEBIBYTE, max_files: 1, max_total_bytes: 512 * MEBIBYTE })
    expect(videoAudioCopy).toContain('Rohvideo bis 512 MiB und 300 s')
    expect(videoAudioCopy).toContain('Raw video up to 512 MiB and 300 s')
    expect(videoAudioCopy).toContain('128 MiB including its header')
    expect(videoAudioCopy).not.toContain('512 MiB/600 s')

    const hash = findTool('hash')
    expect(hash?.input_limits).toEqual({ max_input_bytes: null, max_files: 1, max_total_bytes: null })
    const hashCopy = localizedCopy(hash)
    expect(hashCopy).toContain('ohne Produkt-Dateigrößengrenze')
    expect(hashCopy).toContain('no product file-size cap')
  })

  it('keeps active web-media copy truthful about browser and native capabilities', () => {
    const copy = (id) => JSON.stringify(catalog.find((tool) => tool.id === id))
    for (const id of ['videocompress', 'videoconvert', 'videotrim', 'videomute', 'videosocial']) {
      const text = copy(id)
      expect(text).toContain('browser-decodable')
      expect(text).toContain('8,847,360')
      expect(text).toContain('2,073,600')
      expect(text).toContain('36,000')
    }
    expect(copy('videogif')).toContain('GIF89a')
    expect(copy('videogif')).toContain('450')
    expect(copy('videoaudio')).toContain('PCM WAV')
    expect(copy('videoaudio')).toContain('audio track must be at most 2 hours')
    expect(copy('videoaudio')).toContain('AAC M4A up to 1 GiB')
    expect(copy('audioprocess')).toContain('−1 dBFS')
    expect(copy('audioprocess')).toContain('1–8 channels at 8–192 kHz')
    expect(copy('audioprocess')).toContain('AAC M4A output may reach 512 MiB')
    expect(copy('voice')).toContain('Tiny Q5_1')
    expect(copy('voice')).toContain('exactly 19,200,000 bytes')
    expect(copy('voice')).not.toContain('19.2 MiB mono')
    expect(copy('voice')).toContain('TXT up to 1 MiB')
    expect(copy('voice')).toContain('10-minute watchdog')
  })

  it('publishes the dated German passport submission boundary on every user-facing path', async () => {
    const passport = catalog.find((tool) => tool.id === 'passport')
    const catalogCopy = JSON.stringify(passport)
    expect(catalogCopy).toContain('1. Mai 2025')
    expect(catalogCopy).toContain('kein behördlicher digitaler Übermittlungsweg')
    expect(catalogCopy).toContain('not an official digital transfer route')
    expect(catalogCopy).toContain('missions abroad may apply exceptions')
    expect(catalogCopy).toContain('prüft weder Biometrie noch Annahme')

    for (const path of [
      '../src/tools/passport.ts',
      '../ios/App/Views/CropExportToolViews.swift',
      '../ios/Sources/WithoutIntents/CropExportIntents.swift',
    ]) {
      const source = await readFile(new URL(path, import.meta.url), 'utf8')
      expect(source).toContain('1 May 2025')
      expect(source).toContain('not an official digital transfer route')
      expect(source).toContain('missions abroad may apply exceptions')
    }
  })

  it('publishes the union of browser and native output formats for restored tools', () => {
    const outputs = (id) => catalog.find((tool) => tool.id === id)?.produces
    expect(outputs('background')).toEqual(['image/png'])
    expect(outputs('voice')).toEqual(['text/plain'])
    expect(outputs('videocompress')).toEqual(['video/mp4', 'video/webm'])
    expect(outputs('videoconvert')).toEqual(['video/mp4', 'video/webm'])
    expect(outputs('videoaudio')).toEqual(['audio/mp4', 'audio/wav'])
    expect(outputs('videotrim')).toEqual(['video/mp4', 'video/webm'])
    expect(outputs('videogif')).toEqual(['image/gif'])
    expect(outputs('videomute')).toEqual(['video/mp4', 'video/webm'])
    expect(outputs('videosocial')).toEqual(['video/mp4', 'video/webm'])
    expect(outputs('audioprocess')).toEqual(['audio/wav', 'audio/mp4'])
  })

  it('publishes only controls that a platform actually consumes', () => {
    const params = (id) => catalog.find((tool) => tool.id === id)?.params.map(({ name }) => name)
    expect(params('convert')).toEqual(['to'])
    expect(params('voice')).toEqual(['language'])
    expect(params('videoaudio')).toEqual([])
    expect(params('audioprocess')).toEqual(['start', 'end', 'volume'])
  })

  it('publishes the bounded interactive CSV envelope without claiming the native streaming limit', () => {
    const csv = catalog.find((tool) => tool.id === 'csv')
    expect(csv?.input_limits).toEqual({
      max_input_bytes: 100 * MEBIBYTE,
      max_files: 1,
      max_total_bytes: 100 * MEBIBYTE,
    })
    const copy = [
      csv?.ui.note.de,
      csv?.ui.note.en,
      ...(csv?.seo.faq.de ?? []).map(({ a }) => a),
      ...(csv?.seo.faq.en ?? []).map(({ a }) => a),
    ].join('\n')
    expect(copy).toContain('100 MiB')
    expect(copy).toContain('200,000 rows')
    expect(copy).not.toContain('128 MiB')
  })

  it('contains complete, unique localized route, UI, SEO, FAQ and search data', () => {
    const ids = new Set()
    const routes = new Set()
    for (const tool of web) {
      expect(ids.has(tool.id), `${tool.id}: duplicate id`).toBe(false)
      ids.add(tool.id)
      for (const locale of ['de', 'en']) {
        expect(tool.name[locale]).toBeTruthy()
        expect(tool.description[locale]).toBeTruthy()
        expect(tool.ui.note[locale]).toBeTruthy()
        expect(tool.seo.title[locale]).toBeTruthy()
        expect(tool.seo.description[locale]).toBeTruthy()
        expect(tool.seo.faq[locale]).toHaveLength(3)
        expect(routes.has(tool.route[locale]), `${tool.id}.${locale}: duplicate route`).toBe(false)
        routes.add(tool.route[locale])
      }
    }
    expect(routes.size).toBe(176)
  })

  it('is the only route source used by build-time catalog generation', async () => {
    for (const file of ['generate-static-pages.mjs', 'audit-runtime.mjs']) {
      const source = await readFile(new URL(file, import.meta.url), 'utf8')
      expect(source).not.toMatch(/src\/routes(?:\.en)?\.json/)
      expect(source).toContain('generate-catalog-assets.mjs')
    }
    const webSource = await readFile(new URL('../src/catalog.ts', import.meta.url), 'utf8')
    expect(webSource).toContain("./generated/tools.json")
    expect(webSource).not.toContain("../public/tools.json")
  })

  it('declares the required deep-config examples without inventing automatic processing', () => {
    expect(param('shrink', 'target_kb')).toMatchObject({ type: 'number', min: 0.001, control_id: 'shrink-kb' })
    expect(param('convert', 'to')).toMatchObject({ type: 'enum', values: ['jpg', 'png', 'webp', 'avif'], control_id: 'conv-format' })
    expect(param('imageedit', 'orientation')).toMatchObject({ type: 'enum', values: ['landscape', 'portrait'], control_id: 'imageedit-orientation' })
    expect(param('social', 'preset')?.values).toContain('instagram_story')
    expect(catalog.find(({ id }) => id === 'ki')?.params.map(({ name }) => name)).toEqual(expect.arrayContaining(['real', 'edit', 'kontext']))
    expect(catalog.find(({ id }) => id === 'tablemerge')).toMatchObject({
      status: 'ready',
      input_limits: { max_input_bytes: 50 * 1024 * 1024, max_files: 20, max_total_bytes: 150 * 1024 * 1024 },
    })
    expect(catalog.find(({ id }) => id === 'img2pdf')?.input_limits).toEqual({
      max_input_bytes: 50 * 1024 * 1024,
      max_files: 20,
      max_total_bytes: 150 * 1024 * 1024,
    })
    expect(catalog.find(({ id }) => id === 'pdfcompare')?.input_limits).toEqual({
      max_input_bytes: 100 * 1024 * 1024,
      max_files: 2,
      max_total_bytes: 200 * 1024 * 1024,
    })
  })

  it('keeps every declared control ID tied to its tool module', async () => {
    for (const tool of web) {
      let source = await readFile(new URL(`../src/tools/${tool.id}.ts`, import.meta.url), 'utf8')
      const delegatedModule = source.match(/export\s+\{\s*mount\s*\}\s+from\s+['"](\.\/[^'"]+)['"]/)?.[1]
      if (delegatedModule) source += await readFile(new URL(`../src/tools/${delegatedModule.slice(2)}.ts`, import.meta.url), 'utf8')
      for (const config of tool.params) {
        if (config.control_id) expect(source, `${tool.id}.${config.name}: #${config.control_id}`).toContain(config.control_id)
      }
    }
  }, 30_000)

  it('generates the checked-in English llms.txt deterministically', async () => {
    const expected = renderLlmsText(web, 'https://without.tools')
    expect(await readFile(new URL('../public/llms.txt', import.meta.url), 'utf8')).toBe(expected)
    expect(expected.match(/^- /gm)).toHaveLength(88)
    expect(expected).toContain('/en/remove-background/')
    expect(expected).toContain('All processing happens locally in the browser; no uploads, no accounts, no cookie banners.')
    expect(expected).toContain('https://without.tools/tools.json')
  })

  it('generates the web catalog copy deterministically from public/tools.json', async () => {
    const expected = renderWebCatalog(catalog)
    expect(await readFile(new URL('../src/generated/tools.json', import.meta.url), 'utf8')).toBe(expected)
  })
})

function param(toolId, name) {
  return catalog.find(({ id }) => id === toolId)?.params.find((entry) => entry.name === name)
}
