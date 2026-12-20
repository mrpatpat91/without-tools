export const PERSON_BACKGROUND_FORBIDDEN = /@mediapipe|\.wasm|\beval\s*\(|\bFunction\s*\(|\bEigen\b|MPL-2\.0|Mozilla Public License|https?:\/\//gu
// The app shell may retain ordinary existing product links, but it must never
// turn a literal HTTP(S) value into a network/runtime sink for this route.
export const PERSON_BACKGROUND_RUNTIME_FORBIDDEN = /@mediapipe|\beval\s*\(|\bFunction\s*\(|\bEigen\b|MPL-2\.0|Mozilla Public License|(?:fetch|XMLHttpRequest|WebSocket|EventSource|Worker|importScripts)\s*\(\s*['"`]https?:\/\//gu

export function collectLockedPersonRuntimeClosure(packages) {
  const pending = [
    'node_modules/@tensorflow/tfjs-core',
    'node_modules/@tensorflow/tfjs-converter',
    'node_modules/@tensorflow/tfjs-backend-webgl',
  ]
  const closure = new Set()
  while (pending.length) {
    const path = pending.pop()
    if (!path || closure.has(path)) continue
    const entry = packages[path]
    if (!entry) throw new Error(`Missing locked person-runtime dependency: ${path}`)
    closure.add(path)
    const name = path.replace(/^node_modules\/(?:.*\/node_modules\/)?/u, '')
    if (!['Apache-2.0', 'MIT', 'BSD-2-Clause', 'BSD-3-Clause'].includes(entry.license)) {
      throw new Error(`Person-runtime dependency is not permissively licensed: ${name} (${String(entry.license)})`)
    }
    PERSON_BACKGROUND_FORBIDDEN.lastIndex = 0
    if (name.includes('@mediapipe') || PERSON_BACKGROUND_FORBIDDEN.test(name)) {
      throw new Error(`Forbidden person-runtime dependency closure entry: ${name}`)
    }
    for (const dependency of Object.keys(entry.dependencies ?? {})) {
      const nested = `${path}/node_modules/${dependency}`
      const hoisted = `node_modules/${dependency}`
      if (packages[nested]) pending.push(nested)
      else if (packages[hoisted]) pending.push(hoisted)
      else throw new Error(`Missing nested locked person-runtime dependency: ${name} -> ${dependency}`)
    }
  }
  return closure
}

export function findPersonBackgroundEntry(manifest) {
  const matches = Object.entries(manifest)
    .filter(([, entry]) => entry?.src === 'src/tools/background.ts')
    .map(([key]) => key)
  if (matches.length !== 1) throw new Error(`Expected exactly one person-background manifest entry, found ${matches.length}.`)
  return matches[0]
}

export function collectManifestClosure(manifest, entryKey) {
  const pending = [entryKey]
  const closure = new Set()
  while (pending.length) {
    const key = pending.pop()
    if (!key || closure.has(key)) continue
    const entry = manifest[key]
    if (!entry) throw new Error(`Person-background manifest dependency is missing: ${key}`)
    closure.add(key)
    // `index.html` is a common static shell. Its dynamic imports are the
    // router's sibling-tool choices, not dependencies selected by this route.
    // Every static edge remains relevant, and every dynamic edge reached from
    // the selected route (or one of its descendants) remains mandatory.
    const dynamic = entry?.src === 'index.html' ? [] : (entry.dynamicImports ?? [])
    for (const dependency of [...(entry.imports ?? []), ...dynamic]) pending.push(dependency)
  }
  return closure
}

/**
 * Separate the existing application shell from the selected route. The shell
 * is the one manifest `index.html` entry plus static imports only; its router
 * dynamicImports are sibling route choices. A background-only chunk can never
 * acquire shell status merely because it imports the shell back.
 */
export function classifyPersonBackgroundClosure(manifest, entryKey) {
  const shellKeys = Object.entries(manifest).filter(([, entry]) => entry?.src === 'index.html').map(([key]) => key)
  if (shellKeys.length !== 1) throw new Error(`Expected exactly one manifest shell entry, found ${shellKeys.length}.`)
  const shell = new Set()
  const pendingShell = [shellKeys[0]]
  while (pendingShell.length) {
    const key = pendingShell.pop()
    if (!key || shell.has(key) || key === entryKey) continue
    const entry = manifest[key]
    if (!entry) throw new Error(`Person-background shell dependency is missing: ${key}`)
    shell.add(key)
    for (const dependency of entry.imports ?? []) pendingShell.push(dependency)
  }
  const closure = collectManifestClosure(manifest, entryKey)
  shell.delete(entryKey)
  const background = new Set([...closure].filter((key) => !shell.has(key)))
  if (!background.has(entryKey)) throw new Error('Person-background entry was incorrectly classified as shell.')
  return { closure, shell, background }
}

export async function assertSafePersonBackgroundClosure(manifest, entryKey, readAsset) {
  const { closure, shell, background } = classifyPersonBackgroundClosure(manifest, entryKey)
  for (const key of closure) {
    const entry = manifest[key]
    const file = entry.file
    if (!file) throw new Error(`Person-background manifest entry has no emitted file: ${key}`)
    for (const emitted of [file, ...(entry.css ?? []), ...(entry.assets ?? [])]) {
      if (/\.(?:map|wasm|bin)(?:$|\?)/iu.test(emitted)) throw new Error(`Person-background emitted dependency has a forbidden binary or source map: ${emitted}`)
      const contents = await readAsset(emitted)
      const forbidden = shell.has(key) ? PERSON_BACKGROUND_RUNTIME_FORBIDDEN : PERSON_BACKGROUND_FORBIDDEN
      forbidden.lastIndex = 0
      if (forbidden.test(contents)) throw new Error(`Person-background emitted dependency contains a forbidden marker: ${emitted}`)
    }
  }
  return { closure, shell, background }
}
