import { readFileSync } from 'node:fs'
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const distRoot = join(projectRoot, 'dist')
const summarySource = join(projectRoot, 'THIRD_PARTY_LICENSES.md')
const summaryTarget = join(distRoot, 'THIRD_PARTY_LICENSES.md')
const noticesTarget = join(distRoot, 'THIRD_PARTY_NOTICES.txt')
const vendoredNotices = [
  join(projectRoot, 'src/vendor/pdf-sign/PROVENANCE.txt'),
  join(projectRoot, 'src/vendor/pdf-sign/LICENSE-Roboto-Apache-2.0.txt'),
]
export const localModificationNotices = Object.freeze([
  'pdfjs-dist@5.4.149 — Modified by WITHOUT. on 2026-08-17: dynamic code generation is disabled; the main entry fixes fail-closed getOperatorList error settlement; the worker entry adds bounded, shared image-decode safety guards. The upstream copyright and Apache-2.0 license remain in the modified files and in this notice bundle.',
])

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await generateThirdPartyNotices()
}

async function generateThirdPartyNotices() {
await mkdir(distRoot, { recursive: true })

let source = ''
for await (const chunk of process.stdin) source += chunk

let roots
try {
  roots = JSON.parse(source)
} catch {
  throw new Error('Die Produktions-Paketliste konnte nicht gelesen werden. Zuerst "npm ci" ausführen.')
}

const packageManifest = JSON.parse(await readFile(join(projectRoot, 'package.json'), 'utf8'))
const packages = collectProductionPackages(roots, packageManifest.dependencies)

const entries = []
for (const dependency of packages.values()) {
  let manifest
  try {
    manifest = JSON.parse(await readFile(join(dependency.path, 'package.json'), 'utf8'))
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new Error(`Produktionspaket ${dependency.name}@${dependency.version} konnte unter ${dependency.path} nicht aufgelöst werden.`)
    }
    throw error
  }
  const filenames = await readdir(dependency.path)
  const legalFiles = filenames
    .filter((name) => /^(?:licen[cs]e|notice|copying)(?:$|[._-])/i.test(name))
    .sort((left, right) => left.localeCompare(right))
  const documents = []
  for (const filename of legalFiles) {
    const contents = await readFile(join(dependency.path, filename), 'utf8').catch(() => '')
    if (contents && !contents.includes('\0')) documents.push({ filename, contents: contents.trim() })
  }
  entries.push({
    name: dependency.name,
    version: dependency.version,
    license: normaliseLicense(manifest.license ?? manifest.licenses),
    source: normaliseRepository(manifest.repository) || manifest.homepage || '',
    documents,
  })
}

entries.sort((left, right) => left.name.localeCompare(right.name) || left.version.localeCompare(right.version))

const output = [
  'WITHOUT. — Third-Party Notices',
  '',
  'Generated from the installed production dependency tree. Package authors retain all rights stated below.',
  'Where a package contains no separate license file, its package metadata identifier is recorded.',
]

for (const entry of entries) {
  output.push('', '='.repeat(78), `${entry.name}@${entry.version}`, `Declared license: ${entry.license}`)
  if (entry.source) output.push(`Source: ${entry.source}`)
  if (!entry.documents.length) {
    output.push('', '[No package-local LICENSE, LICENCE, NOTICE or COPYING file found.]')
    continue
  }
  for (const document of entry.documents) {
    output.push('', `--- ${document.filename} ---`, '', document.contents)
  }
}

for (const path of vendoredNotices) {
  const contents = (await readFile(path, 'utf8')).trim()
  output.push('', '='.repeat(78), contents)
}

for (const notice of localModificationNotices) {
  output.push('', '='.repeat(78), 'LOCAL MODIFICATION NOTICE', '', notice)
}

await writeFile(noticesTarget, `${output.join('\n')}\n`, 'utf8')
await copyFile(summarySource, summaryTarget)

console.log(`Lizenzartefakte erzeugt: ${entries.length} Produktionspakete.`)
}

export function collectProductionPackages(root, directDependencies) {
  if (!root || Array.isArray(root) || typeof root !== 'object') {
    throw new Error('Die Produktions-Paketliste hat kein gültiges npm-ls-Stammobjekt.')
  }
  if (Array.isArray(root.problems) && root.problems.length) {
    const summary = root.problems.slice(0, 3).join('; ')
    throw new Error(`Die Produktions-Paketliste ist nicht auflösbar (${root.problems.length} Fehler): ${summary}`)
  }

  const requiredDirectDependencies = Object.keys(directDependencies ?? {})
  if (!requiredDirectDependencies.length) {
    throw new Error('package.json enthält keine direkten Produktionsabhängigkeiten; Lizenzartefakte werden nicht erzeugt.')
  }

  const rootDependencies = root.dependencies
  if (!rootDependencies || typeof rootDependencies !== 'object') {
    throw new Error('Die Produktions-Paketliste enthält keine aufgelösten direkten Abhängigkeiten.')
  }

  const packages = new Map()
  const seenNodes = new Set()
  const collect = (dependencies, location, inheritedOptionalNames = new Set(), allowOptionalSpecifier = false) => {
    for (const [name, dependency] of Object.entries(dependencies ?? {})) {
      if (!dependency || typeof dependency !== 'object') {
        // npm ls preserves the version specifier (rather than a node) for an
        // uninstalled, platform-specific optional dependency.
        if (allowOptionalSpecifier && typeof dependency === 'string') continue
        throw new Error(`Produktionspaket ${name} ist in ${location} nicht auflösbar.`)
      }
      // npm ls represents omitted platform-only optional packages as empty objects,
      // sometimes under `dependencies` rather than `optionalDependencies`.
      if (!Object.keys(dependency).length && (inheritedOptionalNames.has(name) || allowOptionalSpecifier)) continue
      if (dependency.missing || dependency.invalid || dependency.extraneous || (Array.isArray(dependency.problems) && dependency.problems.length)) {
        throw new Error(`Produktionspaket ${name} ist in ${location} nicht gültig.`)
      }
      if (typeof dependency.path !== 'string' || !dependency.path || typeof dependency.version !== 'string' || !dependency.version) {
        throw new Error(`Produktionspaket ${name} ist in ${location} nicht vollständig aufgelöst.`)
      }

      const nodeKey = `${name}@${dependency.version}:${dependency.path}`
      if (seenNodes.has(nodeKey)) continue
      seenNodes.add(nodeKey)

      const key = `${name}@${dependency.version}`
      if (!packages.has(key)) packages.set(key, { name, version: dependency.version, path: dependency.path })
      const optionalNames = new Set(Object.keys(dependency.optionalDependencies ?? {}))
      const emptyDependencyNames = emptyDependencyNamesIn(dependency.dependencies)
      if (emptyDependencyNames.some((emptyName) => !optionalNames.has(emptyName))) {
        for (const optionalName of optionalPackageNames(dependency.path)) optionalNames.add(optionalName)
      }
      collect(dependency.dependencies, `${name}@${dependency.version}`, optionalNames)
      collect(dependency.optionalDependencies, `${name}@${dependency.version}`, new Set(), true)
    }
  }

  for (const name of requiredDirectDependencies) {
    if (!rootDependencies[name]) {
      throw new Error(`Direkte Produktionsabhängigkeit ${name} fehlt in der aufgelösten Paketliste.`)
    }
  }
  collect(rootDependencies, 'npm-ls-Stammobjekt')

  if (!packages.size) {
    throw new Error('Die aufgelöste Produktionsabhängigkeitsliste ist leer; Lizenzartefakte werden nicht erzeugt.')
  }
  return packages
}

function emptyDependencyNamesIn(dependencies) {
  return Object.entries(dependencies ?? {})
    .filter(([, dependency]) => dependency && typeof dependency === 'object' && !Object.keys(dependency).length)
    .map(([name]) => name)
}

function optionalPackageNames(packagePath) {
  let manifest
  try {
    manifest = JSON.parse(readFileSync(join(packagePath, 'package.json'), 'utf8'))
  } catch (error) {
    throw new Error(`Produktionspaket unter ${packagePath} kann nicht auf optionale Plattformabhängigkeiten geprüft werden: ${error.message}`)
  }
  const names = new Set(Object.keys(manifest.optionalDependencies ?? {}))
  for (const [name, metadata] of Object.entries(manifest.peerDependenciesMeta ?? {})) {
    if (metadata?.optional === true) names.add(name)
  }
  return names
}

function normaliseLicense(value) {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (Array.isArray(value)) {
    const licenses = value.map((item) => typeof item === 'string' ? item : item?.type).filter(Boolean)
    if (licenses.length) return [...new Set(licenses)].join(' OR ')
  }
  if (value && typeof value.type === 'string') return value.type
  return 'NOT SPECIFIED'
}

function normaliseRepository(repository) {
  const value = typeof repository === 'string' ? repository : repository?.url
  if (!value) return ''
  return value.replace(/^git\+/, '').replace(/\.git$/, '')
}
