import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const toolsPath = join(projectRoot, 'public', 'tools.json')
const llmsPath = join(projectRoot, 'public', 'llms.txt')
const webCatalogPath = join(projectRoot, 'src', 'generated', 'tools.json')
const siteConfigPath = join(projectRoot, 'site.config.json')
const siteConfig = JSON.parse(await readFile(siteConfigPath, 'utf8'))
const CATEGORY_IDS = new Set(['images', 'pdf', 'video_audio', 'data_office', 'everyday_tech'])
const PARAM_TYPES = new Set(['boolean', 'enum', 'integer', 'number', 'string'])
const STATUS_VALUES = new Set(['ready', 'soon'])
const TOP_LEVEL_KEYS = new Set([
  'accepts',
  'category',
  'description',
  'id',
  'input_limits',
  'local_processing',
  'name',
  'params',
  'platforms',
  'produces',
  'route',
  'seo',
  'status',
  'synonyms',
  'ui',
])
const REQUIRED_TOP_LEVEL_KEYS = new Set([...TOP_LEVEL_KEYS].filter((key) => key !== 'input_limits' && key !== 'platforms'))
const PARAM_KEYS = new Set(['control_id', 'max', 'max_length', 'min', 'name', 'pattern', 'type', 'values'])
const SITE_URL = normaliseSiteUrl(process.env.SITE_URL || 'https://without.tools')

export async function readAndValidateCatalog(path = toolsPath) {
  let parsed
  try {
    parsed = JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    throw new Error(`Tool catalog is not valid JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
  return validateCatalog(parsed)
}

export function validateCatalog(value) {
  if (!Array.isArray(value) || value.length === 0) fail('catalog', 'must be a non-empty array')

  const ids = new Set()
  const routes = new Set()
  for (const [index, entry] of value.entries()) {
    const at = `catalog[${index}]`
    assertPlainObject(entry, at)
    assertExactKeys(entry, TOP_LEVEL_KEYS, at, true)
    for (const key of REQUIRED_TOP_LEVEL_KEYS) {
      if (!(key in entry)) fail(`${at}.${key}`, 'is required')
    }
    assertString(entry.id, `${at}.id`, /^[a-z][a-z0-9_]*$/)
    if (ids.has(entry.id)) fail(`${at}.id`, `duplicate tool id: ${entry.id}`)
    ids.add(entry.id)

    if (!CATEGORY_IDS.has(entry.category)) fail(`${at}.category`, `must be one of ${[...CATEGORY_IDS].join(', ')}`)
    assertLocalizedStrings(entry.name, `${at}.name`)
    assertLocalizedStrings(entry.description, `${at}.description`)
    assertLocalizedStrings(entry.route, `${at}.route`, /^\/(?:[a-z0-9]+(?:-[a-z0-9]+)*\/)+$/)
    if (entry.route.de.startsWith('/en/')) fail(`${at}.route.de`, 'must not use the English /en/ prefix')
    if (!entry.route.en.startsWith('/en/')) fail(`${at}.route.en`, 'must use the English /en/ prefix')
    for (const locale of ['de', 'en']) {
      const route = entry.route[locale]
      if (routes.has(route)) fail(`${at}.route.${locale}`, `duplicate route: ${route}`)
      routes.add(route)
    }

    assertLocalizedStringArrays(entry.synonyms, `${at}.synonyms`)
    assertFormatList(entry.accepts, `${at}.accepts`, true)
    assertFormatList(entry.produces, `${at}.produces`, false)
    if ('platforms' in entry) {
      assertPlainObject(entry.platforms, `${at}.platforms`)
      assertExactKeys(entry.platforms, new Set(['ios', 'web']), `${at}.platforms`)
      if (typeof entry.platforms.web !== 'boolean' || typeof entry.platforms.ios !== 'boolean') {
        fail(`${at}.platforms`, 'must declare boolean web and ios availability')
      }
    }
    assertParams(entry.params, `${at}.params`)
    if (entry.accepts.length) assertInputLimits(entry.input_limits, `${at}.input_limits`)
    else if ('input_limits' in entry) fail(`${at}.input_limits`, 'is only valid for tools that accept files')
    if (entry.local_processing !== true) fail(`${at}.local_processing`, 'must be exactly true')
    if (!STATUS_VALUES.has(entry.status)) fail(`${at}.status`, 'must be ready or soon')
    assertUi(entry.ui, `${at}.ui`)
    assertSeo(entry.seo, `${at}.seo`)
  }
  return value
}

export function renderLlmsText(catalog, siteUrl = SITE_URL) {
  validateCatalog(catalog)
  const baseUrl = normaliseSiteUrl(siteUrl)
  const lines = [
    '# WITHOUT.',
    '',
    'All processing happens locally in the browser; no uploads, no accounts, no cookie banners.',
    '',
    `English: ${siteConfig.license.en} ${baseUrl}/pricing/`,
    `Deutsch: ${siteConfig.license.de} ${baseUrl}/de/preise/`,
    '',
    `Structured catalog: ${baseUrl}/tools.json. German routes are listed in each catalog entry under route.de.`,
    '',
    '## Tools',
    '',
  ]

  for (const tool of catalog) {
    const accepts = tool.accepts.length ? tool.accepts.join(', ') : 'none'
    const params = tool.params.length ? tool.params.map(formatParam).join('; ') : 'none'
    lines.push(`- ${singleLine(tool.name.en)} — ${singleLine(tool.description.en)} — ${baseUrl}${tool.route.en} — DE: ${baseUrl}${tool.route.de} — Accepts: ${accepts} — Parameters: ${params}`)
  }
  lines.push('', `Structured data: ${baseUrl}/tools.json`, `English catalog entry point: ${baseUrl}/`, `German catalog entry point: ${baseUrl}/de/`, '')
  return lines.join('\n')
}

export function renderWebCatalog(catalog) {
  validateCatalog(catalog)
  return `${JSON.stringify(webCatalog(catalog))}\n`
}

export function webCatalog(catalog) {
  return catalog.filter((tool) => tool.platforms?.web !== false)
}

export async function generateCatalogAssets() {
  const catalog = await readAndValidateCatalog()
  const web = webCatalog(catalog)
  const llms = renderLlmsText(web)
  const webCatalogText = renderWebCatalog(catalog)
  if (process.argv.includes('--check')) {
    await assertGeneratedFile(llmsPath, llms, 'public/llms.txt')
    await assertGeneratedFile(webCatalogPath, webCatalogText, 'src/generated/tools.json')
    return
  }
  await mkdir(dirname(webCatalogPath), { recursive: true })
  await writeFile(llmsPath, llms)
  await writeFile(webCatalogPath, webCatalogText)
}

async function assertGeneratedFile(path, expected, label) {
  let current = ''
  try {
    current = await readFile(path, 'utf8')
  } catch {
    throw new Error(`${label} is missing; run node scripts/generate-catalog-assets.mjs`)
  }
  if (current !== expected) throw new Error(`${label} is stale; run node scripts/generate-catalog-assets.mjs`)
}

function assertParams(value, at) {
  if (!Array.isArray(value)) fail(at, 'must be an array')
  const names = new Set()
  const controlIds = new Set()
  for (const [index, param] of value.entries()) {
    const paramAt = `${at}[${index}]`
    assertPlainObject(param, paramAt)
    assertExactKeys(param, PARAM_KEYS, paramAt, true)
    assertString(param.name, `${paramAt}.name`, /^[a-z][a-z0-9_]*$/)
    if (names.has(param.name)) fail(`${paramAt}.name`, `duplicate parameter: ${param.name}`)
    names.add(param.name)
    if (!PARAM_TYPES.has(param.type)) fail(`${paramAt}.type`, `must be one of ${[...PARAM_TYPES].join(', ')}`)

    if ('control_id' in param) {
      assertString(param.control_id, `${paramAt}.control_id`, /^[a-z][a-z0-9_-]*$/)
      if (controlIds.has(param.control_id)) fail(`${paramAt}.control_id`, `duplicate control id: ${param.control_id}`)
      controlIds.add(param.control_id)
    }
    if ('min' in param) assertFiniteNumber(param.min, `${paramAt}.min`)
    if ('max' in param) assertFiniteNumber(param.max, `${paramAt}.max`)
    if ('max_length' in param) {
      assertFiniteNumber(param.max_length, `${paramAt}.max_length`)
      if (!Number.isInteger(param.max_length) || param.max_length < 1 || param.max_length > 2048) fail(`${paramAt}.max_length`, 'must be an integer from 1 to 2048')
    }
    if ('pattern' in param) {
      assertString(param.pattern, `${paramAt}.pattern`)
      try { new RegExp(param.pattern) } catch { fail(`${paramAt}.pattern`, 'must be a valid regular expression') }
    }
    if ('min' in param && 'max' in param && param.min > param.max) fail(paramAt, 'min must not exceed max')

    if (param.type === 'enum') {
      if (!Array.isArray(param.values) || param.values.length === 0) fail(`${paramAt}.values`, 'must be a non-empty array for enum parameters')
      const values = new Set()
      for (const [valueIndex, enumValue] of param.values.entries()) {
        assertString(enumValue, `${paramAt}.values[${valueIndex}]`)
        if (values.has(enumValue)) fail(`${paramAt}.values[${valueIndex}]`, `duplicate enum value: ${enumValue}`)
        values.add(enumValue)
      }
    } else if ('values' in param) {
      fail(`${paramAt}.values`, 'is only valid for enum parameters')
    }
    if (!['integer', 'number'].includes(param.type) && ('min' in param || 'max' in param)) {
      fail(paramAt, 'min and max are only valid for integer or number parameters')
    }
    if (param.type !== 'string' && ('max_length' in param || 'pattern' in param)) {
      fail(paramAt, 'max_length and pattern are only valid for string parameters')
    }
    if (param.type === 'string' && !('max_length' in param)) fail(`${paramAt}.max_length`, 'is required for string parameters')
    if (param.type === 'integer') {
      if ('min' in param && !Number.isInteger(param.min)) fail(`${paramAt}.min`, 'must be an integer')
      if ('max' in param && !Number.isInteger(param.max)) fail(`${paramAt}.max`, 'must be an integer')
    }
  }
}

function assertInputLimits(value, at) {
  assertPlainObject(value, at)
  assertExactKeys(value, new Set(['max_files', 'max_input_bytes', 'max_total_bytes']), at)
  assertFiniteNumber(value.max_files, `${at}.max_files`)
  if (!Number.isSafeInteger(value.max_files) || value.max_files < 1) {
    fail(`${at}.max_files`, 'must be a positive safe integer')
  }
  const streamedInput = value.max_input_bytes === null
  const streamedTotal = value.max_total_bytes === null
  if (streamedInput || streamedTotal) {
    if (!streamedInput || !streamedTotal || value.max_files !== 1) {
      fail(at, 'null byte limits are only valid together for exactly one streamed file')
    }
    return
  }
  for (const key of ['max_input_bytes', 'max_total_bytes']) {
    assertFiniteNumber(value[key], `${at}.${key}`)
    if (!Number.isSafeInteger(value[key]) || value[key] < 1) fail(`${at}.${key}`, 'must be a positive safe integer')
  }
  if (value.max_total_bytes < value.max_input_bytes) fail(`${at}.max_total_bytes`, 'must be at least max_input_bytes')
}

function assertUi(value, at) {
  assertPlainObject(value, at)
  const allowed = new Set(['note', 'sublabel'])
  assertExactKeys(value, allowed, at, true)
  if (!('note' in value)) fail(`${at}.note`, 'is required')
  assertLocalizedStrings(value.note, `${at}.note`)
  if ('sublabel' in value) assertLocalizedStrings(value.sublabel, `${at}.sublabel`)
}

function assertSeo(value, at) {
  assertPlainObject(value, at)
  assertExactKeys(value, new Set(['description', 'faq', 'title']), at)
  assertLocalizedStrings(value.title, `${at}.title`)
  assertLocalizedStrings(value.description, `${at}.description`)
  assertPlainObject(value.faq, `${at}.faq`)
  assertExactKeys(value.faq, new Set(['de', 'en']), `${at}.faq`)
  for (const locale of ['de', 'en']) {
    const items = value.faq[locale]
    if (!Array.isArray(items) || items.length !== 3) fail(`${at}.faq.${locale}`, 'must contain exactly three FAQ entries')
    const questions = new Set()
    for (const [index, item] of items.entries()) {
      const itemAt = `${at}.faq.${locale}[${index}]`
      assertPlainObject(item, itemAt)
      assertExactKeys(item, new Set(['a', 'q']), itemAt)
      assertString(item.q, `${itemAt}.q`)
      assertString(item.a, `${itemAt}.a`)
      if (questions.has(item.q)) fail(`${itemAt}.q`, 'duplicate FAQ question')
      questions.add(item.q)
    }
  }
}

function assertLocalizedStrings(value, at, pattern) {
  assertPlainObject(value, at)
  assertExactKeys(value, new Set(['de', 'en']), at)
  assertString(value.de, `${at}.de`, pattern)
  assertString(value.en, `${at}.en`, pattern)
}

function assertLocalizedStringArrays(value, at) {
  assertPlainObject(value, at)
  assertExactKeys(value, new Set(['de', 'en']), at)
  for (const locale of ['de', 'en']) {
    if (!Array.isArray(value[locale])) fail(`${at}.${locale}`, 'must be an array')
    const seen = new Set()
    for (const [index, item] of value[locale].entries()) {
      assertString(item, `${at}.${locale}[${index}]`)
      const normalised = item.toLocaleLowerCase(locale)
      if (seen.has(normalised)) fail(`${at}.${locale}[${index}]`, `duplicate synonym: ${item}`)
      seen.add(normalised)
    }
  }
}

function assertFormatList(value, at, allowExtensions) {
  if (!Array.isArray(value)) fail(at, 'must be an array')
  const seen = new Set()
  for (const [index, format] of value.entries()) {
    assertString(format, `${at}[${index}]`)
    const mime = /^(?:\*|[a-z0-9!#$&^_.+-]+)\/(?:\*|[a-z0-9!#$&^_.+-]+)$/i.test(format)
    const extension = /^\.[a-z0-9][a-z0-9.+_-]*$/i.test(format)
    if (!mime && !(allowExtensions && extension)) fail(`${at}[${index}]`, 'must be a MIME type or accepted file extension')
    const normalised = format.toLowerCase()
    if (seen.has(normalised)) fail(`${at}[${index}]`, `duplicate format: ${format}`)
    seen.add(normalised)
  }
}

function assertExactKeys(value, allowed, at, allowMissing = false) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail(`${at}.${key}`, 'is not allowed')
  }
  if (allowMissing) return
  for (const key of allowed) {
    if (!(key in value)) fail(`${at}.${key}`, 'is required')
  }
}

function assertPlainObject(value, at) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    fail(at, 'must be an object')
  }
}

function assertString(value, at, pattern) {
  if (typeof value !== 'string' || !value.trim()) fail(at, 'must be a non-empty string')
  if (/[\r\n]/.test(value)) fail(at, 'must be a single line')
  if (pattern && !pattern.test(value)) fail(at, `has an invalid value: ${value}`)
}

function assertFiniteNumber(value, at) {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(at, 'must be a finite number')
}

function formatParam(param) {
  const details = [param.type]
  if (param.type === 'enum') details.push(`values: ${param.values.join('|')}`)
  if ('min' in param) details.push(`min: ${param.min}`)
  if ('max' in param) details.push(`max: ${param.max}`)
  return `${param.name} (${details.join(', ')})`
}

function singleLine(value) {
  return value.replace(/\s+/g, ' ').trim()
}

function normaliseSiteUrl(value) {
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('SITE_URL must use http or https.')
  if (url.pathname !== '/' || url.search || url.hash) throw new Error('SITE_URL must be an origin without a path, query or fragment.')
  return url.origin
}

function fail(at, message) {
  throw new Error(`${at}: ${message}`)
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : ''
if (import.meta.url === invokedPath) {
  await generateCatalogAssets()
}
