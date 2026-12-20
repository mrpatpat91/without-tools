import { readFile, readdir, stat } from 'node:fs/promises'
import { dirname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const coreRoot = resolve(projectRoot, 'packages/core')
const failures = []

const forbiddenIdentifiers = new Set([
  'window',
  'document',
  'navigator',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'caches',
  'File',
  'FileList',
  'FileReader',
  'Blob',
  'HTMLElement',
  'HTMLCanvasElement',
  'CanvasRenderingContext2D',
  'OffscreenCanvas',
  'ImageBitmap',
  'ImageData',
  'createImageBitmap',
  'Worker',
  'SharedWorker',
  'ServiceWorker',
  'MediaRecorder',
  'MediaStream',
  'AudioContext',
  'DOMException',
  'crypto',
  'performance',
  'process',
  'Deno',
  'Bun',
])

const forbiddenGlobalThisProperties = new Set([
  'window',
  'document',
  'navigator',
  'location',
  'fetch',
  'crypto',
  'performance',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'caches',
])

function displayPath(path) {
  return relative(projectRoot, path).split(sep).join('/')
}

async function collectSourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const path = resolve(directory, entry.name)
    if (entry.isDirectory()) files.push(...await collectSourceFiles(path))
    else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) files.push(path)
  }
  return files
}

function importFailure(specifier, sourcePath) {
  if (specifier.includes('?')) return 'Vite query imports are not allowed'
  if (specifier === 'vite' || specifier.startsWith('vite/')) return 'Vite imports are not allowed'
  if (specifier.startsWith('node:')) return 'Node platform imports are not allowed'
  if (specifier.startsWith('/')) return 'absolute imports are not allowed'
  if (!specifier.startsWith('.')) return null
  const target = resolve(dirname(sourcePath), specifier)
  const outsideCore = relative(coreRoot, target).startsWith(`..${sep}`) || relative(coreRoot, target) === '..'
  return outsideCore ? 'imports outside packages/core are not allowed' : null
}

function inspectImport(specifier, sourcePath, node) {
  const problem = importFailure(specifier, sourcePath)
  if (!problem) return
  const position = node.getSourceFile().getLineAndCharacterOfPosition(node.getStart())
  failures.push(`${displayPath(sourcePath)}:${position.line + 1}:${position.character + 1}: ${problem}: ${specifier}`)
}

function inspectSource(sourcePath, source) {
  const parsed = ts.createSourceFile(sourcePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const parseDiagnostics = parsed.parseDiagnostics ?? []
  for (const diagnostic of parseDiagnostics) {
    const position = parsed.getLineAndCharacterOfPosition(diagnostic.start ?? 0)
    failures.push(`${displayPath(sourcePath)}:${position.line + 1}:${position.character + 1}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`)
  }

  function visit(node) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      inspectImport(node.moduleSpecifier.text, sourcePath, node.moduleSpecifier)
    }
    if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      inspectImport(node.moduleSpecifier.text, sourcePath, node.moduleSpecifier)
    }
    if (
      ts.isCallExpression(node)
      && node.expression.kind === ts.SyntaxKind.ImportKeyword
      && node.arguments.length === 1
      && ts.isStringLiteral(node.arguments[0])
    ) {
      inspectImport(node.arguments[0].text, sourcePath, node.arguments[0])
    }
    if (ts.isIdentifier(node) && forbiddenIdentifiers.has(node.text)) {
      const position = parsed.getLineAndCharacterOfPosition(node.getStart(parsed))
      failures.push(`${displayPath(sourcePath)}:${position.line + 1}:${position.character + 1}: forbidden browser or ambient runtime identifier: ${node.text}`)
    }
    if (
      ts.isPropertyAccessExpression(node)
      && ((node.expression.getText(parsed) === 'Math' && node.name.text === 'random')
        || (node.expression.getText(parsed) === 'Date' && node.name.text === 'now'))
    ) {
      const position = parsed.getLineAndCharacterOfPosition(node.getStart(parsed))
      failures.push(`${displayPath(sourcePath)}:${position.line + 1}:${position.character + 1}: time and entropy must be injected: ${node.getText(parsed)}`)
    }
    if (
      ts.isPropertyAccessExpression(node)
      && node.expression.getText(parsed) === 'globalThis'
      && forbiddenGlobalThisProperties.has(node.name.text)
    ) {
      const position = parsed.getLineAndCharacterOfPosition(node.getStart(parsed))
      failures.push(`${displayPath(sourcePath)}:${position.line + 1}:${position.character + 1}: forbidden ambient runtime access: ${node.getText(parsed)}`)
    }
    if (ts.isNewExpression(node) && node.expression.getText(parsed) === 'Date' && (node.arguments?.length ?? 0) === 0) {
      const position = parsed.getLineAndCharacterOfPosition(node.getStart(parsed))
      failures.push(`${displayPath(sourcePath)}:${position.line + 1}:${position.character + 1}: current time must be injected instead of using new Date()`)
    }
    ts.forEachChild(node, visit)
  }
  visit(parsed)
}

async function validateMigrationMatrix() {
  const catalog = JSON.parse(await readFile(resolve(projectRoot, 'public/tools.json'), 'utf8'))
  const matrix = JSON.parse(await readFile(resolve(coreRoot, 'migration.json'), 'utf8'))
  const packageDefinition = JSON.parse(await readFile(resolve(coreRoot, 'package.json'), 'utf8'))
  const packageExports = packageDefinition.exports ?? {}
  if (!Array.isArray(catalog)) {
    failures.push('public/tools.json: catalog must be an array')
    return
  }
  if (matrix.tool_catalog !== '/tools.json') {
    failures.push('packages/core/migration.json: tool_catalog must point to /tools.json')
  }
  const catalogIds = catalog.map(({ id }) => id)
  const entries = Array.isArray(matrix.tools) ? matrix.tools : []
  const seen = new Set()

  for (const entry of entries) {
    if (!entry || typeof entry.id !== 'string') {
      failures.push('packages/core/migration.json: every tool entry needs a string id')
      continue
    }
    if (seen.has(entry.id)) failures.push(`packages/core/migration.json: duplicate tool id: ${entry.id}`)
    seen.add(entry.id)
    if (entry.status !== 'migrated' && entry.status !== 'pending') {
      failures.push(`packages/core/migration.json: invalid status for ${entry.id}`)
      continue
    }

    const indexPath = resolve(coreRoot, entry.id, 'index.ts')
    const hasIndex = await stat(indexPath).then((value) => value.isFile()).catch(() => false)
    if (entry.status === 'migrated') {
      if (!hasIndex) failures.push(`packages/core/migration.json: migrated tool ${entry.id} has no core index`)
      if (entry.core !== `./${entry.id}/index.ts`) {
        failures.push(`packages/core/migration.json: migrated tool ${entry.id} has an invalid core path`)
      }
      if (packageExports[`./${entry.id}`] !== entry.core) {
        failures.push(`packages/core/package.json: migrated tool ${entry.id} is not exported at ./${entry.id}`)
      }
    } else if (hasIndex) {
      failures.push(`packages/core/migration.json: ${entry.id} has a core index but is still pending`)
    } else if (`./${entry.id}` in packageExports) {
      failures.push(`packages/core/package.json: pending tool ${entry.id} must not have a package export`)
    }
  }

  const catalogSet = new Set(catalogIds)
  for (const id of catalogIds) if (!seen.has(id)) failures.push(`packages/core/migration.json: catalog tool id is missing: ${id}`)
  for (const id of seen) if (!catalogSet.has(id)) failures.push(`packages/core/migration.json: unknown catalog tool id: ${id}`)
  if (entries.length !== catalogIds.length) {
    failures.push(`packages/core/migration.json: expected ${catalogIds.length} tool entries, found ${entries.length}`)
  }
}

const sourceFiles = await collectSourceFiles(coreRoot)
for (const sourcePath of sourceFiles) inspectSource(sourcePath, await readFile(sourcePath, 'utf8'))
await validateMigrationMatrix()

if (failures.length) {
  console.error(`Core audit failed with ${failures.length} issue(s):`)
  failures.forEach((failure) => console.error(`- ${failure}`))
  process.exitCode = 1
} else {
  console.log(`Core audit passed: ${sourceFiles.length} production modules, migration matrix matches public/tools.json.`)
}
