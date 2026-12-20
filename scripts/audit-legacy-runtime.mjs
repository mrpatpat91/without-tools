import { readFile, readdir, stat } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { LEGACY_IMPLEMENTATION_PATHS, RESTORED_WEB_TOOL_IDS, legacyOutputError } from './legacy-runtime-policy.mjs'

const root = new URL('../', import.meta.url).pathname
const dist = join(root, 'dist')
const canonical = JSON.parse(await readFile(join(root, 'public', 'tools.json'), 'utf8'))
const web = JSON.parse(await readFile(join(root, 'src', 'generated', 'tools.json'), 'utf8'))
const restored = canonical.filter((tool) => RESTORED_WEB_TOOL_IDS.includes(tool.id))
if (restored.length !== RESTORED_WEB_TOOL_IDS.length || restored.some((tool) => tool.platforms?.web !== true || tool.platforms?.ios !== true || tool.status !== 'ready')) {
  throw new Error('The canonical catalog must enable exactly the nine reviewed local replacements on web and iOS.')
}
if (RESTORED_WEB_TOOL_IDS.some((id) => !web.some((tool) => tool.id === id))) {
  throw new Error('A restored local replacement is missing from the generated web catalog.')
}
const background = canonical.find((tool) => tool.id === 'background')
if (background?.platforms?.web !== true || background?.platforms?.ios !== true || background.status !== 'ready') {
  throw new Error('Background removal must be enabled on web and iOS.')
}
const lock = await readFile(join(root, 'package-lock.json'), 'utf8')
if (/@imgly\/background-removal|"@ffmpeg\//u.test(lock)) throw new Error('A retired IMG.LY or FFmpeg package remains in package-lock.json.')
for (const path of LEGACY_IMPLEMENTATION_PATHS) {
  if (await stat(join(root, path)).then(() => true, () => false)) throw new Error(`Retired implementation remains: ${path}`)
}
for (const id of RESTORED_WEB_TOOL_IDS) {
  if (!await stat(join(root, 'src', 'tools', `${id}.ts`)).then(() => true, () => false)) throw new Error(`Restored tool entry is missing: ${id}`)
}
const files = await collect(dist)
const relativeFiles = new Set(files.map((file) => relative(dist, file).replaceAll('\\', '/')))
const manifest = JSON.parse(await readFile(join(dist, 'asset-manifest.json'), 'utf8'))
for (const id of RESTORED_WEB_TOOL_IDS) {
  const source = `src/tools/${id}.ts`
  const entry = manifest[source]
  if (entry?.src !== source || typeof entry.file !== 'string' || !relativeFiles.has(entry.file)) {
    throw new Error(`Restored production manifest entry is missing or not emitted: ${id}`)
  }
}
for (const file of files) {
  const name = relative(dist, file).replaceAll('\\', '/')
  const error = legacyOutputError(
    name,
    /\.(?:css|html|js|json|md|mjs|svg|txt|webmanifest|xml)$/u.test(name) ? await readFile(file, 'utf8') : undefined,
    { allowServiceWorkerEviction: true },
  )
  if (error) throw new Error(error)
}
console.log(`Legacy-runtime audit passed: ${RESTORED_WEB_TOOL_IDS.length} local replacements active; old runtimes, source offers and maps absent.`)

async function collect(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  return (await Promise.all(entries.map(async (entry) => {
    const path = join(directory, entry.name)
    return entry.isDirectory() ? collect(path) : entry.isFile() ? [path] : []
  }))).flat()
}
