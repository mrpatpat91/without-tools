import { readFile } from 'node:fs/promises'

let source = ''
for await (const chunk of process.stdin) source += chunk

let roots
try {
  roots = JSON.parse(source)
} catch {
  throw new Error('Die Paketliste konnte nicht gelesen werden. Zuerst "npm ci" ausführen.')
}

const packages = new Map()
for (const root of Array.isArray(roots) ? roots : [roots]) collect(root.dependencies)

for (const [key, entry] of packages) {
  try {
    const manifest = JSON.parse(await readFile(`${entry.path}/package.json`, 'utf8'))
    entry.license = normaliseLicense(manifest.license ?? manifest.licenses)
  } catch (error) {
    if (error?.code === 'ENOENT') packages.delete(key)
    else throw error
  }
}

const entries = [...packages.values()].sort((left, right) => (
  left.name.localeCompare(right.name) || left.version.localeCompare(right.version)
))

console.log('| Paket | Version | Lizenz |')
console.log('| --- | --- | --- |')
for (const entry of entries) {
  console.log(`| \`${escapeCell(entry.name)}\` | ${escapeCell(entry.version)} | ${escapeCell(entry.license)} |`)
}

if (entries.some(({ license }) => license === 'NICHT ANGEGEBEN')) process.exitCode = 1

function collect(dependencies) {
  for (const [name, dependency] of Object.entries(dependencies ?? {})) {
    if (!dependency?.path || !dependency.version) continue
    const key = `${name}@${dependency.version}`
    if (!packages.has(key)) packages.set(key, { name, version: dependency.version, path: dependency.path, license: '' })
    collect(dependency.dependencies)
    collect(dependency.optionalDependencies)
  }
}

function normaliseLicense(value) {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (Array.isArray(value)) {
    const licenses = value.map((item) => typeof item === 'string' ? item : item?.type).filter(Boolean)
    if (licenses.length) return [...new Set(licenses)].join(' OR ')
  }
  if (value && typeof value.type === 'string') return value.type
  return 'NICHT ANGEGEBEN'
}

function escapeCell(value) {
  return String(value).replaceAll('|', '\\|').replaceAll('\n', ' ')
}
