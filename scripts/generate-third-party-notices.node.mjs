import assert from 'node:assert/strict'
import test from 'node:test'
import { collectProductionPackages, localModificationNotices } from './generate-third-party-notices.mjs'

const directDependencies = {
  'first-party': '1.0.0',
}

const validRoot = {
  name: 'fixture',
  dependencies: {
    'first-party': {
      name: 'first-party',
      version: '1.0.0',
      path: '/fixture/node_modules/first-party',
      dependencies: {
        transitive: {
          name: 'transitive',
          version: '2.0.0',
          path: '/fixture/node_modules/transitive',
        },
      },
    },
  },
}

test('accepts a complete minimal production dependency closure', () => {
  const packages = collectProductionPackages(validRoot, directDependencies)
  assert.deepEqual([...packages.values()], [
    { name: 'first-party', version: '1.0.0', path: '/fixture/node_modules/first-party' },
    { name: 'transitive', version: '2.0.0', path: '/fixture/node_modules/transitive' },
  ])
})

test('rejects an empty or missing production dependency closure', () => {
  assert.throws(
    () => collectProductionPackages({ name: 'fixture', dependencies: {} }, directDependencies),
    /Direkte Produktionsabhängigkeit first-party fehlt/,
  )
  assert.throws(
    () => collectProductionPackages({ name: 'fixture' }, directDependencies),
    /keine aufgelösten direkten Abhängigkeiten/,
  )
})

test('rejects npm-ls errors and unresolved dependency records', () => {
  assert.throws(
    () => collectProductionPackages({ ...validRoot, problems: ['missing: first-party'] }, directDependencies),
    /nicht auflösbar/,
  )
  assert.throws(
    () => collectProductionPackages({
      name: 'fixture',
      dependencies: { 'first-party': { version: '1.0.0' } },
    }, directDependencies),
    /nicht vollständig aufgelöst/,
  )
  assert.throws(
    () => collectProductionPackages({
      name: 'fixture',
      dependencies: { 'first-party': {} },
    }, directDependencies),
    /nicht vollständig aufgelöst/,
  )
})

test('ignores an unavailable platform-specific optional dependency', () => {
  const root = structuredClone(validRoot)
  root.dependencies['first-party'].dependencies['other-platform'] = {}
  root.dependencies['first-party'].optionalDependencies = {
    'other-platform': '3.0.0',
    'another-platform': '3.0.0',
  }
  assert.equal(collectProductionPackages(root, directDependencies).size, 2)
})

test('ships a prominent PDF.js local-modification notice with the licence bundle', () => {
  assert.equal(localModificationNotices.length, 1)
  assert.match(localModificationNotices[0], /pdfjs-dist@5\.4\.149/u)
  assert.match(localModificationNotices[0], /Modified by WITHOUT\./u)
  assert.match(localModificationNotices[0], /Apache-2\.0/u)
})
