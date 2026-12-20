import assert from 'node:assert/strict'
import test from 'node:test'
import { legalComplete, legalFields, renderFooterProvider, renderLegalContact, requiredLegalFields } from './legal-config.mjs'

const escapeHtml = (value) => String(value)
const fields = legalFields

test('legal completeness rejects placeholders, and empty values for required fields', () => {
  const complete = Object.fromEntries(fields.map((field) => [field, `${field}-value`]))
  assert.equal(legalComplete(complete), true)
  for (const field of fields) {
    assert.equal(legalComplete({ ...complete, [field]: `[[${field.toUpperCase()}]]` }), false)
  }
  for (const field of requiredLegalFields) {
    assert.equal(legalComplete({ ...complete, [field]: '' }), false)
    assert.equal(legalComplete({ ...complete, [field]: '   ' }), false)
    const incomplete = { ...complete }
    delete incomplete[field]
    assert.equal(legalComplete(incomplete), false)
    assert.equal(legalComplete({ ...complete, [field]: null }), false)
    assert.equal(legalComplete({ ...complete, [field]: 42 }), false)
  }
  assert.equal(legalComplete({ ...complete, phone: '' }), true)
  assert.equal(legalComplete({ ...complete, phone: '   ' }), true)
})

test('every legal config field is rendered when present, and blank phone is omitted cleanly', () => {
  const legal = Object.fromEntries(fields.map((field) => [field, `changed-${field}`]))
  const imprint = renderLegalContact(legal, 'de', escapeHtml, 'Angaben gemäß § 5 DDG')
  const controller = renderLegalContact(legal, 'en', escapeHtml, 'Controller')
  const footer = renderFooterProvider(legal, escapeHtml)
  for (const field of fields) {
    const marker = `changed-${field}`
    assert.match(imprint, new RegExp(marker))
    assert.match(controller, new RegExp(marker))
    assert.match(footer, new RegExp(marker))
  }
  const withoutPhone = { ...legal, phone: '' }
  assert.doesNotMatch(renderLegalContact(withoutPhone, 'de', escapeHtml, 'Angaben gemäß § 5 DDG'), /Telefon:/)
  assert.doesNotMatch(renderLegalContact(withoutPhone, 'en', escapeHtml, 'Controller'), /Phone:/)
  assert.doesNotMatch(renderFooterProvider(withoutPhone, escapeHtml), /·\s*<\/div>/)
})
