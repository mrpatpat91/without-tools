export const legalFields = ['name', 'street', 'zip_city', 'email', 'phone']
export const requiredLegalFields = ['name', 'street', 'zip_city', 'email']

function hasPlaceholder(value) {
  return typeof value === 'string' && /^\[\[[^\]]+\]\]$/.test(value.trim())
}

export function legalComplete(legal) {
  const requiredOk = requiredLegalFields.every((field) => {
    const value = legal?.[field]
    if (typeof value !== 'string') return false
    const trimmed = value.trim()
    return trimmed !== '' && !hasPlaceholder(trimmed)
  })
  if (!requiredOk) return false
  return !hasPlaceholder(legal?.phone)
}

export function renderLegalContact(legal, locale, escapeHtml, heading) {
  const english = locale === 'en'
  const emailVal = typeof legal?.email === 'string' ? legal.email.trim() : ''
  const emailMarkup = emailVal && !hasPlaceholder(emailVal) && emailVal.includes('@')
    ? `<a href="mailto:${escapeHtml(emailVal)}">${escapeHtml(emailVal)}</a>`
    : escapeHtml(legal.email)
  const phoneVal = typeof legal?.phone === 'string' ? legal.phone.trim() : ''
  const phoneLine = phoneVal ? `<br>${english ? 'Phone' : 'Telefon'}: ${escapeHtml(phoneVal)}` : ''
  return `<section><h2>${heading}</h2><address><strong>${escapeHtml(legal.name)}</strong><br>${escapeHtml(legal.street)}<br>${escapeHtml(legal.zip_city)}</address><p>${english ? 'Email' : 'E-Mail'}: ${emailMarkup}${phoneLine}</p></section>`
}

export function renderFooterProvider(legal, escapeHtml) {
  if (!legalComplete(legal)) return ''
  const parts = legalFields
    .map((field) => (typeof legal?.[field] === 'string' ? legal[field].trim() : ''))
    .filter(Boolean)
    .map((value) => escapeHtml(value))
  return `<div class="footer-provider">${parts.join(' · ')}</div>`
}
