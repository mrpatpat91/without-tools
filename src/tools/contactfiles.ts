import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, renderResults } from '../utils/files'
import { safeContactFileName, serializeCalendarEvent, serializeVCard, uuidFromRandomBytes } from '../utils/contact-files'

type ContactFileMode = 'event' | 'contact'

export function mount({ root, locale, params }: ToolContext): void {
  const english = locale === 'en'
  const copy = english ? {
    mode: 'File type',
    event: 'Event (.ics)',
    contact: 'Contact (.vcf)',
    title: 'Title (required)',
    start: 'Start (local time)',
    end: 'End (local time)',
    location: 'Location',
    note: 'Note',
    name: 'Name (required)',
    phone: 'Phone',
    email: 'Email',
    organization: 'Organization',
    create: 'Create file',
    local: 'The file is created only in this browser.',
    eventReady: 'Event file ready.',
    contactReady: 'Contact file ready.',
    eventDescription: 'ICS calendar file · 1 event',
    contactDescription: 'vCard 4.0 · 1 contact',
    endAfter: 'The end must be after the start.',
    error: 'The file could not be created. Check the entries.',
    eventFallback: 'event',
    contactFallback: 'contact',
  } : {
    mode: 'Dateityp',
    event: 'Termin (.ics)',
    contact: 'Kontakt (.vcf)',
    title: 'Titel (Pflichtfeld)',
    start: 'Beginn (Ortszeit)',
    end: 'Ende (Ortszeit)',
    location: 'Ort',
    note: 'Notiz',
    name: 'Name (Pflichtfeld)',
    phone: 'Telefon',
    email: 'E-Mail',
    organization: 'Organisation',
    create: 'Datei erzeugen',
    local: 'Die Datei entsteht nur in diesem Browser.',
    eventReady: 'Termin-Datei ist bereit.',
    contactReady: 'Kontakt-Datei ist bereit.',
    eventDescription: 'ICS-Kalenderdatei · 1 Termin',
    contactDescription: 'vCard 4.0 · 1 Kontakt',
    endAfter: 'Das Ende muss nach dem Beginn liegen.',
    error: 'Die Datei konnte nicht erzeugt werden. Bitte Eingaben prüfen.',
    eventFallback: 'termin',
    contactFallback: 'kontakt',
  }

  const startDefault = nextFullHour(new Date())
  const endDefault = new Date(startDefault.getTime() + 60 * 60 * 1000)

  setTrustedMarkup(root, `
    <form id="contactfiles-form">
      <div class="frow">
        <label class="fl" for="contactfiles-mode">${copy.mode}</label>
        <select id="contactfiles-mode">
          <option value="event"${params.mode === 'contact' ? '' : ' selected'}>${copy.event}</option>
          <option value="contact"${params.mode === 'contact' ? ' selected' : ''}>${copy.contact}</option>
        </select>
      </div>
      <section id="contactfiles-event">
        <div class="frow"><label class="fl" for="contactfiles-title">${copy.title}</label><input id="contactfiles-title" type="text" required autocomplete="off"></div>
        <div class="contactfiles-times">
          <div class="frow"><label class="fl" for="contactfiles-start">${copy.start}</label><input id="contactfiles-start" type="datetime-local" required value="${localDateTimeValue(startDefault)}"></div>
          <div class="frow"><label class="fl" for="contactfiles-end">${copy.end}</label><input id="contactfiles-end" type="datetime-local" required value="${localDateTimeValue(endDefault)}"></div>
        </div>
        <div class="frow"><label class="fl" for="contactfiles-location">${copy.location}</label><input id="contactfiles-location" type="text" autocomplete="off"></div>
        <div class="frow"><label class="fl" for="contactfiles-note">${copy.note}</label><textarea id="contactfiles-note"></textarea></div>
      </section>
      <section id="contactfiles-contact" hidden>
        <div class="frow"><label class="fl" for="contactfiles-name">${copy.name}</label><input id="contactfiles-name" type="text" required autocomplete="name" disabled></div>
        <div class="frow"><label class="fl" for="contactfiles-phone">${copy.phone}</label><input id="contactfiles-phone" type="tel" autocomplete="tel" disabled></div>
        <div class="frow"><label class="fl" for="contactfiles-email">${copy.email}</label><input id="contactfiles-email" type="email" autocomplete="email" disabled></div>
        <div class="frow"><label class="fl" for="contactfiles-organization">${copy.organization}</label><input id="contactfiles-organization" type="text" autocomplete="organization" disabled></div>
      </section>
      <p class="license-note">${copy.local}</p>
      <div class="btn-row"><button class="btn" id="contactfiles-go" type="submit">${copy.create}</button></div>
    </form>
    <div class="status" id="contactfiles-status" role="status"></div>
    <div class="result" id="contactfiles-result" aria-live="polite"></div>
  `)

  const form = required<HTMLFormElement>(root, '#contactfiles-form')
  const mode = required<HTMLSelectElement>(root, '#contactfiles-mode')
  const eventSection = required<HTMLElement>(root, '#contactfiles-event')
  const contactSection = required<HTMLElement>(root, '#contactfiles-contact')
  const title = required<HTMLInputElement>(root, '#contactfiles-title')
  const start = required<HTMLInputElement>(root, '#contactfiles-start')
  const end = required<HTMLInputElement>(root, '#contactfiles-end')
  const location = required<HTMLInputElement>(root, '#contactfiles-location')
  const note = required<HTMLTextAreaElement>(root, '#contactfiles-note')
  const name = required<HTMLInputElement>(root, '#contactfiles-name')
  const phone = required<HTMLInputElement>(root, '#contactfiles-phone')
  const email = required<HTMLInputElement>(root, '#contactfiles-email')
  const organization = required<HTMLInputElement>(root, '#contactfiles-organization')
  const button = required<HTMLButtonElement>(root, '#contactfiles-go')
  const status = required<HTMLElement>(root, '#contactfiles-status')
  const result = required<HTMLElement>(root, '#contactfiles-result')
  const eventControls = [...eventSection.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')]
  const contactControls = [...contactSection.querySelectorAll<HTMLInputElement>('input')]
  let eventUid: string | null = null

  function selectedMode(): ContactFileMode {
    return mode.value === 'contact' ? 'contact' : 'event'
  }

  function updateMode(): void {
    const eventMode = selectedMode() === 'event'
    eventSection.hidden = !eventMode
    contactSection.hidden = eventMode
    for (const control of eventControls) control.disabled = !eventMode
    for (const control of contactControls) control.disabled = eventMode
  }

  function invalidateResult(): void {
    end.setCustomValidity('')
    clearResults(result)
    setStatus(status, '')
  }

  mode.addEventListener('change', () => {
    updateMode()
    invalidateResult()
  })
  form.addEventListener('input', invalidateResult)

  form.addEventListener('submit', (event) => {
    event.preventDefault()
    invalidateResult()
    if (!form.reportValidity()) return

    const fileMode = selectedMode()
    if (fileMode === 'event' && end.value <= start.value) {
      end.setCustomValidity(copy.endAfter)
      end.reportValidity()
      return
    }

    setBusy(root, button, true)
    try {
      if (fileMode === 'event') {
        eventUid ??= createLocalUid()
        const content = serializeCalendarEvent({
          title: title.value,
          start: start.value,
          end: end.value,
          location: location.value,
          note: note.value,
          uid: eventUid,
          stamp: new Date(),
        })
        const filename = `${safeContactFileName(title.value, copy.eventFallback)}.ics`
        renderResults(result, [{
          blob: new Blob([content], { type: 'text/calendar;charset=utf-8' }),
          name: filename,
          description: copy.eventDescription,
        }])
        setStatus(status, copy.eventReady)
      } else {
        const content = serializeVCard({
          name: name.value,
          phone: phone.value,
          email: email.value,
          organization: organization.value,
        })
        const filename = `${safeContactFileName(name.value, copy.contactFallback)}.vcf`
        renderResults(result, [{
          blob: new Blob([content], { type: 'text/vcard;charset=utf-8' }),
          name: filename,
          description: copy.contactDescription,
        }])
        setStatus(status, copy.contactReady)
      }
    } catch {
      clearResults(result)
      setStatus(status, copy.error, true)
    } finally {
      setBusy(root, button, false)
    }
  })

  updateMode()
}

function nextFullHour(now: Date): Date {
  const result = new Date(now)
  result.setMinutes(0, 0, 0)
  result.setHours(result.getHours() + 1)
  return result
}

function localDateTimeValue(value: Date): string {
  const parts = [
    value.getFullYear(),
    value.getMonth() + 1,
    value.getDate(),
    value.getHours(),
    value.getMinutes(),
  ].map((part) => String(part).padStart(2, '0'))
  return `${parts[0]}-${parts[1]}-${parts[2]}T${parts[3]}:${parts[4]}`
}

function createLocalUid(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
  const bytes = new Uint8Array(16)
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes)
  else for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256)
  return uuidFromRandomBytes(bytes)
}
