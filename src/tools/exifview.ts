import type { Locale, ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { type ExifSummary, readExifSummary } from '../utils/exif-metadata'
import {
  assessExifPrivacyRisk,
  buildExifRiskSummary,
  type ExifPrivacyAssessment,
  formatExifJson,
} from '../utils/exif-shock'
import { savePendingDrop } from '../utils/pending-drop'

interface SummaryRow {
  label: string
  value: string | undefined
}

export function mount({ root, route, locale }: ToolContext): () => void {
  const english = locale === 'en'
  setTrustedMarkup(root, `
    <label class="drop" for="exifview-file"><b>${english ? 'Select photo' : 'Foto auswählen'}</b>${english ? 'JPG · HEIC · PNG · AVIF · TIFF' : 'JPG · HEIC · PNG · AVIF · TIFF'}</label>
    <input class="visually-hidden" id="exifview-file" type="file" accept="${route.accepts.join(',')}">
    <div class="result" id="exifview-output" aria-live="polite"></div>
    <div class="status" id="exifview-status" role="status"></div>
  `)
  const input = required<HTMLInputElement>(root, '#exifview-file')
  const output = required<HTMLElement>(root, '#exifview-output')
  const status = required<HTMLElement>(root, '#exifview-status')
  let requestGeneration = 0
  let activeController: AbortController | null = null

  setStatus(status, english ? 'Ready.' : 'Bereit.')

  input.addEventListener('change', async () => {
    const file = input.files?.[0]
    if (!file) return
    activeController?.abort()
    const controller = new AbortController()
    activeController = controller
    const generation = ++requestGeneration
    clearOutput(output)
    root.setAttribute('aria-busy', 'true')
    setStatus(status, english ? 'Reading metadata …' : 'Lese Metadaten …')
    try {
      const summary = await readExifSummary(file, { signal: controller.signal })
      if (generation !== requestGeneration) return
      const rows = summaryRows(summary, english).filter((entry): entry is { label: string; value: string } => Boolean(entry.value))
      renderOutput(output, file, summary, rows, locale, status)
      output.classList.add('show')
      output.dataset.resultReady = 'true'
      if (rows.length) {
        setStatus(status, english
          ? `Done: ${metadataCount(rows.length, true)} found.`
          : `Fertig: ${metadataCount(rows.length, false)} gefunden.`)
      } else if (summary.hasMetadata) {
        setStatus(status, english
          ? 'Done: Metadata exists, but no common fields were found.'
          : 'Fertig: Metadaten vorhanden, aber keine der üblichen Angaben gefunden.')
      } else {
        setStatus(status, english
          ? 'Done: No readable EXIF metadata found.'
          : 'Fertig: Keine lesbaren EXIF-Daten gefunden.')
      }
    } catch (error) {
      if (generation !== requestGeneration || isAbortError(error)) return
      clearOutput(output)
      console.error('[exifview] Metadata reading failed.', error)
      setStatus(status, english
        ? 'Error: Metadata could not be read. The file may be damaged or unsupported.'
        : 'Fehler: Metadaten konnten nicht gelesen werden. Die Datei ist möglicherweise beschädigt oder wird nicht unterstützt.', true)
    } finally {
      if (generation === requestGeneration) {
        activeController = null
        root.setAttribute('aria-busy', 'false')
      }
    }
  })

  return () => {
    requestGeneration += 1
    activeController?.abort()
    activeController = null
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

function clearOutput(output: HTMLElement): void {
  output.replaceChildren()
  output.classList.remove('show')
  delete output.dataset.resultReady
}

function renderOutput(
  output: HTMLElement,
  file: File,
  summary: ExifSummary,
  rows: Array<{ label: string; value: string }>,
  locale: Locale,
  status: HTMLElement,
): void {
  const english = locale === 'en'
  const assessment = assessExifPrivacyRisk(summary)

  const title = document.createElement('p')
  title.className = 'rt'
  title.textContent = file.name
  const description = document.createElement('p')
  description.className = 'rd'
  description.textContent = rows.length
    ? metadataCount(rows.length, english)
    : summary.hasMetadata
      ? (english ? 'No common fields found' : 'Keine üblichen Angaben gefunden')
      : (english ? 'No readable EXIF metadata' : 'Keine lesbaren EXIF-Daten')

  const shockCard = renderPrivacyShockCard(file, summary, assessment, locale, status)
  output.append(title, description, shockCard)
  rows.forEach(({ label, value }) => output.appendChild(row(label, value)))

  if (!rows.length) {
    const note = document.createElement('p')
    note.className = 'note'
    note.textContent = english
      ? 'Messengers, social networks and editors often remove metadata before saving a photo.'
      : 'Messenger, soziale Netzwerke und Bildbearbeitungen entfernen Metadaten oft schon beim Speichern.'
    output.appendChild(note)
  }
}

function renderPrivacyShockCard(
  file: File,
  summary: ExifSummary,
  assessment: ExifPrivacyAssessment,
  locale: Locale,
  status: HTMLElement,
): HTMLElement {
  const english = locale === 'en'
  const copy = buildExifRiskSummary(assessment, locale)

  const card = document.createElement('section')
  card.className = `exif-shock-card exif-shock--${assessment.level}`
  card.setAttribute('aria-label', copy.badge)

  const header = document.createElement('div')
  header.className = 'exif-shock-header'

  const badge = document.createElement('span')
  badge.className = 'exif-shock-badge'
  badge.textContent = copy.badge

  const headline = document.createElement('h3')
  headline.className = 'exif-shock-headline'
  headline.textContent = copy.headline

  header.append(badge, headline)
  card.appendChild(header)

  const explanation = document.createElement('p')
  explanation.className = 'exif-shock-explanation'
  explanation.textContent = copy.explanation
  card.appendChild(explanation)

  if (copy.leakedLabels.length > 0) {
    const list = document.createElement('ul')
    list.className = 'exif-shock-list'
    for (const item of copy.leakedLabels) {
      const li = document.createElement('li')
      const key = document.createElement('b')
      key.textContent = `${item.label}: `
      const val = document.createElement('span')
      val.textContent = item.value
      li.append(key, val)
      list.appendChild(li)
    }
    card.appendChild(list)
  }

  if (assessment.gps && assessment.openStreetMapUrl && copy.mapLinkLabel) {
    const mapRow = document.createElement('p')
    mapRow.className = 'exif-shock-map'

    const coords = document.createElement('code')
    coords.className = 'exif-shock-coords'
    coords.textContent = assessment.gps.formatted

    const link = document.createElement('a')
    link.className = 'exif-shock-map-link'
    link.href = assessment.openStreetMapUrl
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    link.textContent = copy.mapLinkLabel

    mapRow.append(coords, document.createTextNode(' '), link)
    card.appendChild(mapRow)
  }

  const actions = document.createElement('div')
  actions.className = 'exif-shock-actions'

  if (assessment.level !== 'clean' || summary.hasMetadata) {
    const stripBtn = document.createElement('button')
    stripBtn.type = 'button'
    stripBtn.className = 'btn exif-shock-cta'
    stripBtn.textContent = copy.stripCtaLabel
    stripBtn.addEventListener('click', () => {
      stripBtn.disabled = true
      void (async () => {
        await savePendingDrop({ toolId: 'exif', files: [file] })
        const target = english ? '/en/remove-exif/' : '/exif-entfernen/'
        window.location.assign(target)
      })()
    })
    actions.appendChild(stripBtn)
  }

  const copyBtn = document.createElement('button')
  copyBtn.type = 'button'
  copyBtn.className = 'btn ghost exif-shock-copy'
  copyBtn.textContent = copy.copyJsonLabel
  copyBtn.addEventListener('click', () => {
    const json = formatExifJson(file.name, summary, assessment)
    void (async () => {
      try {
        await navigator.clipboard.writeText(json)
        setStatus(status, english ? 'EXIF JSON copied to clipboard.' : 'EXIF-JSON in die Zwischenablage kopiert.')
      } catch {
        setStatus(
          status,
          english ? 'Clipboard access denied.' : 'Zugriff auf die Zwischenablage verweigert.',
          true,
        )
      }
    })()
  })
  actions.appendChild(copyBtn)

  card.appendChild(actions)
  return card
}

function metadataCount(count: number, english: boolean): string {
  if (english) return `${count} ${count === 1 ? 'metadata field' : 'metadata fields'}`
  return `${count} ${count === 1 ? 'Angabe' : 'Angaben'}`
}

function summaryRows(summary: ExifSummary, english: boolean): SummaryRow[] {
  return [
    { label: english ? 'Captured' : 'Aufnahme', value: summary.captured },
    { label: english ? 'Modified' : 'Geändert', value: summary.modified },
    { label: english ? 'Camera' : 'Kamera', value: summary.camera },
    { label: english ? 'Lens' : 'Objektiv', value: summary.lens },
    { label: english ? 'Aperture' : 'Blende', value: summary.aperture },
    { label: english ? 'Exposure' : 'Belichtung', value: summary.exposure },
    { label: 'ISO', value: summary.iso },
    { label: english ? 'Focal length' : 'Brennweite', value: summary.focalLength },
    { label: english ? 'Dimensions' : 'Maße', value: summary.dimensions },
    { label: 'Software', value: summary.software },
    { label: english ? 'Author' : 'Urheber', value: summary.author },
    { label: 'Copyright', value: summary.copyright },
    { label: english ? 'Location' : 'Ort', value: summary.location },
  ]
}

function row(key: string, value: string): HTMLDivElement {
  const container = document.createElement('div')
  container.className = 'kv'
  const label = document.createElement('b')
  label.textContent = key
  const content = document.createElement('span')
  content.textContent = value
  container.append(label, content)
  return container
}
