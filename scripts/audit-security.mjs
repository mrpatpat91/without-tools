import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { dirname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const distRoot = resolve(projectRoot, 'dist')
const failures = []
const codeGlobs = [
  '*.{css,html,js,json,mjs,py,svg,ts,tsx,webmanifest}',
  '!scripts/audit-security.mjs',
  '!**/source-offer/**',
]
const sourceTargets = ['index.html', 'vite.config.ts', 'src', 'packages', 'scripts', 'public']
const allTargets = [...sourceTargets, 'dist']
const requiredBuildArtifacts = [
  ['Produktions-Einstieg', resolve(distRoot, 'index.html')],
  ['Vite Asset-Manifest', resolve(distRoot, 'asset-manifest.json')],
]

// The checker assembles its signatures from fragments and excludes itself.
// This keeps a plain repository search useful instead of reporting the audit.
const forbidden = [
  [joinToken('inner', 'HTML'), `\\b${joinToken('inner', 'HTML')}\\b`],
  [joinToken('e', 'val'), `\\b${joinToken('e', 'val')}\\s*\\(`],
  [joinToken('new ', 'Function'), `\\bnew\\s+${joinToken('Func', 'tion')}\\s*\\(`],
  [joinToken('document.', 'write'), `\\bdocument\\s*\\.\\s*${joinToken('wr', 'ite')}\\s*\\(`],
  [joinToken('onclick', '="'), `\\b${joinToken('on', 'click')}\\s*=\\s*["\\x27]`],
  [joinToken('javascript', ':'), `${joinToken('java', 'script')}\\s*:`],
]

if (!await exists(distRoot)) failures.push('dist fehlt; zuerst den Produktionsbuild erzeugen.')
for (const [label, path] of requiredBuildArtifacts) {
  if (!await exists(path)) failures.push(`${label} fehlt (${path.slice(projectRoot.length + 1)}).`)
}

for (const [label, pattern] of forbidden) scan(label, pattern, allTargets, codeGlobs)

const tesseractRuntimeTargets = ['public', 'dist']
const tesseractRuntimeGlobs = ['**/vendor/tesseract/**/*.js']
scan(
  'dynamischer Function-Konstruktor in der Tesseract-Runtime',
  `(?:\\bnew\\s+)?\\b(?-i:${joinToken('Func', 'tion')})\\s*\\(`,
  tesseractRuntimeTargets,
  tesseractRuntimeGlobs,
  { caseSensitive: true },
)
scan('SharedArrayBuffer in der Tesseract-Runtime', joinToken('Shared', 'ArrayBuffer'), tesseractRuntimeTargets, tesseractRuntimeGlobs)
scan('Atomics in der Tesseract-Runtime', '\\bAtomics\\b', tesseractRuntimeTargets, tesseractRuntimeGlobs)
scan('pthread in der Tesseract-Runtime', '\\bpthread', tesseractRuntimeTargets, tesseractRuntimeGlobs)

scan('style-Attribut in First-Party-Code', '\\bstyle\\s*=\\s*["\\x27]', sourceTargets, codeGlobs)
scan('style-Attribut im ausgelieferten Markup', '\\bstyle\\s*=\\s*["\\x27]', ['dist'], ['*.{html,svg}'])
scan('Inline-Styleblock in First-Party-Code', '<style(?:\\s|>)', sourceTargets, codeGlobs)
scan('Inline-Styleblock im ausgelieferten Markup', '<style(?:\\s|>)', ['dist'], ['*.{html,svg}'])
scan('Inline-Event-Handler', '\\bon[a-z]+\\s*=\\s*["\\x27]', allTargets, codeGlobs)
scan(
  'ausführbares Inline-JavaScript',
  '<script\\b(?![^>]*\\bsrc\\s*=)(?![^>]*\\btype\\s*=\\s*(["\\x27])application/ld\\+json\\1)[^>]*>',
  ['index.html', 'scripts/generate-static-pages.mjs', 'dist'],
  ['*.{html,mjs}', '!scripts/audit-security.mjs', '!**/source-offer/**/*.mjs'],
)

if (failures.length) {
  console.error(`Security-Audit fehlgeschlagen (${failures.length}):`)
  for (const failure of failures) console.error(`- ${failure}`)
  process.exitCode = 1
} else {
  console.log('Security-Audit bestanden: keine verbotenen DOM-/Code-Sinks oder Inline-Kernstyles gefunden.')
}

function scan(label, pattern, targets, globs, options = {}) {
  const argumentsList = ['--line-number', '--no-heading', '--pcre2', '--ignore-case']
  for (const glob of globs) argumentsList.push('--glob', glob)
  argumentsList.push('--', pattern, ...targets)
  const result = spawnSync('rg', argumentsList, {
    cwd: projectRoot,
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
  })
  if (result.error?.code === 'ENOENT') {
    scanWithNode(label, pattern, targets, globs, options)
    return
  }
  if (result.error) {
    failures.push(`${label}: ripgrep konnte nicht gestartet werden (${result.error.message}).`)
    return
  }
  if (result.status === 1) return
  if (result.status !== 0) {
    failures.push(`${label}: ripgrep ist mit Status ${result.status} fehlgeschlagen: ${(result.stderr || '').trim()}`)
    return
  }
  const matches = (result.stdout || '').trim().split('\n').filter(Boolean).map((line) => (
    line.length > 360 ? `${line.slice(0, 360)}…` : line
  ))
  failures.push(`${label}: ${matches.slice(0, 8).join(' | ')}${matches.length > 8 ? ` | … ${matches.length - 8} weitere` : ''}`)
}

function scanWithNode(label, pattern, targets, globs, options) {
  const jsPattern = pattern.replace(/\(\?-i:([^)]+)\)/g, '$1')
  const regex = new RegExp(jsPattern, options.caseSensitive ? '' : 'i')
  const includeMatchers = globs.filter((g) => !g.startsWith('!')).map(globToRegExp)
  const excludeMatchers = globs.filter((g) => g.startsWith('!')).map((g) => globToRegExp(g.slice(1)))
  const matches = []

  for (const target of targets) {
    const absTarget = resolve(projectRoot, target)
    let info
    try {
      info = statSync(absTarget)
    } catch {
      continue
    }
    const files = info.isDirectory() ? collectFilesSync(absTarget) : [absTarget]
    for (const file of files) {
      const rel = relative(projectRoot, file).split(sep).join('/')
      if (includeMatchers.length && !includeMatchers.some((re) => re.test(rel))) continue
      if (excludeMatchers.some((re) => re.test(rel))) continue
      const content = readFileSync(file, 'utf8')
      const lines = content.split(/\r?\n/)
      for (let i = 0; i < lines.length; i += 1) {
        if (regex.test(lines[i])) {
          const entry = `${rel}:${i + 1}:${lines[i]}`
          matches.push(entry.length > 360 ? `${entry.slice(0, 360)}…` : entry)
          if (matches.length >= 9) break
        }
      }
      if (matches.length >= 9) break
    }
    if (matches.length >= 9) break
  }

  if (matches.length > 0) {
    failures.push(`${label}: ${matches.slice(0, 8).join(' | ')}${matches.length > 8 ? ` | … weitere` : ''}`)
  }
}

function collectFilesSync(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue
    const full = resolve(dir, entry.name)
    if (entry.isDirectory()) out.push(...collectFilesSync(full))
    else if (entry.isFile()) out.push(full)
  }
  return out
}

function globToRegExp(glob) {
  const hasSlash = glob.includes('/')
  let pattern = glob
    .replace(/[.+^$|()[\]\\]/g, '\\$&')
    .replace(/\{([^}]+)\}/g, (_, group) => `(?:${group.split(',').join('|')})`)
    .replace(/\*\*\//g, '(?:.*/)?')
    .replace(/\*\*/g, '.*')
    .replace(/\*/g, '[^/]*')
  if (!hasSlash) pattern = `(?:^|/)${pattern}$`
  else pattern = `^${pattern}$`
  return new RegExp(pattern)
}

function joinToken(...parts) {
  return parts.join('')
}

async function exists(path) {
  try {
    await stat(path)
    return true
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}
