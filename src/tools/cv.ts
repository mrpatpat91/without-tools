import fontkit from '@pdf-lib/fontkit'
import { PDFDocument, rgb } from 'pdf-lib'
import type { PDFFont, PDFImage, PDFPage } from 'pdf-lib'
import type { ToolContext } from '../types'
import { required, setBusy, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResults, createResultDownload, download, fmtKB } from '../utils/files'
import { releaseCanvas } from '../utils/image'
import { parseCvDraft, readDraftFileText, serializeCvDraft } from '../utils/office2-draft'
import {
  computeContainSize,
  prepareCvPhotoAsset,
  type CvPhotoAspect,
  type EmbeddedImageAsset,
} from '../utils/office2-image'
import { A4, pdfBlob } from '../utils/pdf'
import notoSansBoldUrl from '../vendor/cv/fonts/NotoSans-Bold.ttf?url'
import notoSansRegularUrl from '../vendor/cv/fonts/NotoSans-Regular.ttf?url'

const FIXED_PDF_DATE = new Date('2000-01-01T00:00:00.000Z')
const INK = rgb(0, 0, 0)
const PAPER = rgb(1, 1, 1)
const DIM = rgb(0.45, 0.45, 0.45)

export type TemplateId = 'clear' | 'line' | 'compact'
type EntryKind = 'work' | 'education'
type SectionMode = 'rule' | 'band' | 'bar'

export interface Copy {
  template: string
  clear: string
  line: string
  compact: string
  personal: string
  fullName: string
  professionalTitle: string
  email: string
  phone: string
  location: string
  website: string
  profile: string
  work: string
  education: string
  skills: string
  languages: string
  addWork: string
  addEducation: string
  removeWork: string
  removeEducation: string
  position: string
  company: string
  qualification: string
  institution: string
  from: string
  to: string
  description: string
  details: string
  entry: string
  privacy: string
  create: string
  creating: string
  created: string
  changed: string
  failed: string
  download: string
  preview: string
  previewHelp: string
  previewPage: string
  pdfDescription: string
  current: string
  contact: string
  page: string
  continuation: string
  filename: string
  requiredName: string
  photo: string
  choosePhoto: string
  removePhoto: string
  photoCrop: string
  photoPortrait: string
  photoSquare: string
  photoLoaded: string
  photoRemoved: string
  exportDraft: string
  importDraft: string
  draftFilename: string
  draftExported: string
  draftImported: string
}

export interface TimelineEntry {
  title: string
  place: string
  from: string
  to: string
  description: string
}

export interface CvData {
  name: string
  professionalTitle: string
  email: string
  phone: string
  location: string
  website: string
  profile: string
  work: TimelineEntry[]
  education: TimelineEntry[]
  skills: string[]
  languages: string[]
  photo?: EmbeddedImageAsset
}

export interface CvFontAssets {
  regular: Uint8Array
  bold: Uint8Array
}

interface TemplateStyle {
  margin: number
  bodySize: number
  leading: number
  nameSize: number
  sectionMode: SectionMode
  centeredHeader: boolean
  itemGap: number
}

export const COPY_DE: Copy = {
  template: 'Vorlage',
  clear: 'Klar — offen und ruhig',
  line: 'Linie — präzise gegliedert',
  compact: 'Kompakt — platzsparend',
  personal: 'Persönliche Angaben',
  fullName: 'Vor- und Nachname',
  professionalTitle: 'Berufsbezeichnung',
  email: 'E-Mail',
  phone: 'Telefon',
  location: 'Ort',
  website: 'Website oder Profil',
  profile: 'Kurzprofil',
  work: 'Berufserfahrung',
  education: 'Ausbildung',
  skills: 'Kenntnisse',
  languages: 'Sprachen',
  addWork: 'Station hinzufügen',
  addEducation: 'Ausbildung hinzufügen',
  removeWork: 'Berufsstation entfernen',
  removeEducation: 'Ausbildungsstation entfernen',
  position: 'Position',
  company: 'Unternehmen oder Organisation',
  qualification: 'Abschluss oder Qualifikation',
  institution: 'Schule, Hochschule oder Einrichtung',
  from: 'Von',
  to: 'Bis',
  description: 'Aufgaben und Ergebnisse',
  details: 'Schwerpunkte oder Details',
  entry: 'Station',
  privacy: 'Beliebig viele Stationen und vollständige Texte; die Eingaben bleiben in diesem Browser und werden nicht gespeichert oder übertragen.',
  create: 'Vorschau erstellen',
  creating: 'Vorschau wird erstellt …',
  created: 'Vorschau ist bereit. Prüfe sie und speichere dann das PDF.',
  changed: 'Eingaben geändert. Bitte die Vorschau neu erstellen.',
  failed: 'Vorschau konnte nicht erstellt werden.',
  download: 'PDF speichern',
  preview: 'Vorschau',
  previewHelp: 'Die erste Seite zeigt den gewählten Stil. Das gespeicherte PDF enthält alle Seiten.',
  previewPage: 'Vorschau Seite',
  pdfDescription: 'A4-PDF',
  current: 'heute',
  contact: 'Kontakt',
  page: 'Seite',
  continuation: 'Fortsetzung',
  filename: 'lebenslauf',
  requiredName: 'Bitte Namen eintragen.',
  photo: 'Bewerbungsfoto (optional, JPG/PNG)',
  choosePhoto: 'Foto wählen',
  removePhoto: 'Foto entfernen',
  photoCrop: 'Zuschnitt',
  photoPortrait: 'Hochformat (3:4)',
  photoSquare: 'Quadrat (1:1)',
  photoLoaded: 'Foto zugeschnitten und für die PDF-Kopfzeile bereit.',
  photoRemoved: 'Foto entfernt.',
  exportDraft: 'Entwurf exportieren (.json)',
  importDraft: 'Entwurf importieren (.json)',
  draftFilename: 'lebenslauf-entwurf.json',
  draftExported: 'Entwurf lokal als JSON heruntergeladen.',
  draftImported: 'Entwurf aus lokaler JSON-Datei geladen.',
}

const COPY_EN: Copy = {
  template: 'Template',
  clear: 'Clear — open and calm',
  line: 'Line — precisely structured',
  compact: 'Compact — space-saving',
  personal: 'Personal details',
  fullName: 'Full name',
  professionalTitle: 'Professional title',
  email: 'Email',
  phone: 'Phone',
  location: 'Location',
  website: 'Website or profile',
  profile: 'Profile',
  work: 'Experience',
  education: 'Education',
  skills: 'Skills',
  languages: 'Languages',
  addWork: 'Add position',
  addEducation: 'Add education',
  removeWork: 'Remove work entry',
  removeEducation: 'Remove education entry',
  position: 'Position',
  company: 'Company or organisation',
  qualification: 'Degree or qualification',
  institution: 'School, university or institution',
  from: 'From',
  to: 'To',
  description: 'Responsibilities and results',
  details: 'Focus or details',
  entry: 'Entry',
  privacy: 'Free. Any number of entries and complete text; your details stay in this browser and are neither stored nor transferred.',
  create: 'Create preview',
  creating: 'Creating preview …',
  created: 'Preview ready. Check it, then save the PDF.',
  changed: 'Details changed. Please create the preview again.',
  failed: 'The preview could not be created.',
  download: 'Save PDF',
  preview: 'Preview',
  previewHelp: 'The first page shows the selected style. The saved PDF contains every page.',
  previewPage: 'Preview page',
  pdfDescription: 'A4 PDF',
  current: 'present',
  contact: 'Contact',
  page: 'Page',
  continuation: 'continued',
  filename: 'resume',
  requiredName: 'Please enter your name.',
  photo: 'Photo (optional, JPG/PNG)',
  choosePhoto: 'Choose photo',
  removePhoto: 'Remove photo',
  photoCrop: 'Crop',
  photoPortrait: 'Portrait (3:4)',
  photoSquare: 'Square (1:1)',
  photoLoaded: 'Photo cropped and ready for the PDF header.',
  photoRemoved: 'Photo removed.',
  exportDraft: 'Export draft (.json)',
  importDraft: 'Import draft (.json)',
  draftFilename: 'resume-draft.json',
  draftExported: 'Draft downloaded locally as JSON.',
  draftImported: 'Draft loaded from local JSON file.',
}

const TEMPLATE_STYLES: Record<TemplateId, TemplateStyle> = {
  clear: {
    margin: 48,
    bodySize: 9.6,
    leading: 14,
    nameSize: 27,
    sectionMode: 'rule',
    centeredHeader: false,
    itemGap: 12,
  },
  line: {
    margin: 50,
    bodySize: 9.4,
    leading: 13.6,
    nameSize: 25,
    sectionMode: 'band',
    centeredHeader: true,
    itemGap: 11,
  },
  compact: {
    margin: 40,
    bodySize: 9,
    leading: 12.4,
    nameSize: 23,
    sectionMode: 'bar',
    centeredHeader: false,
    itemGap: 8,
  },
}

let cvFontAssetsPromise: Promise<CvFontAssets> | undefined

async function loadCvFontAssets(): Promise<CvFontAssets> {
  cvFontAssetsPromise ??= Promise.all([
    fetchCvFont(notoSansRegularUrl),
    fetchCvFont(notoSansBoldUrl),
  ]).then(([regular, bold]) => ({ regular, bold }))
  try {
    return await cvFontAssetsPromise
  } catch (error) {
    cvFontAssetsPromise = undefined
    throw error
  }
}

async function fetchCvFont(url: string): Promise<Uint8Array> {
  const response = await fetch(url, { credentials: 'same-origin' })
  if (!response.ok) throw new Error(`Lokale Lebenslauf-Schrift fehlt (${response.status}).`)
  return new Uint8Array(await response.arrayBuffer())
}

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? COPY_EN : COPY_DE

  setTrustedMarkup(root, `
    <form id="cv-form">
      <div class="frow">
        <label class="fl" for="cv-template">${copy.template}</label>
        <select id="cv-template" name="template">
          <option value="clear">${copy.clear}</option>
          <option value="line">${copy.line}</option>
          <option value="compact">${copy.compact}</option>
        </select>
      </div>
      <div class="btn-row">
        <button class="btn ghost small" id="cv-draft-export" type="button">${copy.exportDraft}</button>
        <label class="btn ghost small" for="cv-draft-import">${copy.importDraft}</label>
        <input class="visually-hidden" id="cv-draft-import" type="file" accept=".json,application/json">
      </div>

      <h2 class="cat">${copy.personal}</h2>
      ${textField('cv-name', copy.fullName, 'name', 'name', true)}
      ${textField('cv-title', copy.professionalTitle, 'professionalTitle', 'organization-title')}
      ${textField('cv-email', copy.email, 'email', 'email', false, 'email')}
      ${textField('cv-phone', copy.phone, 'phone', 'tel', false, 'tel')}
      ${textField('cv-location', copy.location, 'location', 'address-level2')}
      ${textField('cv-website', copy.website, 'website', 'url', false, 'url')}
      <div class="frow">
        <span class="fl">${copy.photo}</span>
        <div class="btn-row">
          <label class="btn ghost small" for="cv-photo-input">${copy.choosePhoto}</label>
          <button class="btn ghost small" id="cv-photo-remove" type="button" hidden>${copy.removePhoto}</button>
        </div>
        <input class="visually-hidden" id="cv-photo-input" type="file" accept="image/jpeg,image/png,.jpg,.jpeg,.png">
      </div>
      <div class="frow" id="cv-photo-crop-row" hidden>
        <label class="fl" for="cv-photo-crop">${copy.photoCrop}</label>
        <select id="cv-photo-crop">
          <option value="portrait" selected>${copy.photoPortrait}</option>
          <option value="square">${copy.photoSquare}</option>
        </select>
      </div>
      <div class="filelist" id="cv-photo-preview" hidden></div>
      <div class="frow">
        <label class="fl" for="cv-profile">${copy.profile}</label>
        <textarea id="cv-profile" name="profile" rows="5"></textarea>
      </div>

      <h2 class="cat">${copy.work}</h2>
      <div id="cv-work" aria-live="polite"></div>
      <div class="btn-row"><button class="btn ghost small" id="cv-add-work" type="button">${copy.addWork}</button></div>

      <h2 class="cat">${copy.education}</h2>
      <div id="cv-education" aria-live="polite"></div>
      <div class="btn-row"><button class="btn ghost small" id="cv-add-education" type="button">${copy.addEducation}</button></div>

      <h2 class="cat">${copy.skills}</h2>
      <div class="frow">
        <label class="fl" for="cv-skills">${copy.skills}</label>
        <textarea id="cv-skills" name="skills" rows="4" placeholder="${english ? 'Research, Excel, project management' : 'Recherche, Excel, Projektmanagement'}"></textarea>
      </div>
      <div class="frow">
        <label class="fl" for="cv-languages">${copy.languages}</label>
        <textarea id="cv-languages" name="languages" rows="3" placeholder="${english ? 'English — native, German — B2' : 'Deutsch — Muttersprache, Englisch — B2'}"></textarea>
      </div>

      <p class="license-note">${copy.privacy}</p>
      <div class="btn-row"><button class="btn" id="cv-create" type="submit">${copy.create}</button></div>
    </form>
    <div class="status" id="cv-status" role="status"></div>
    <div class="result" id="cv-result"></div>
  `)

  const form = required<HTMLFormElement>(root, '#cv-form')
  const templateSelect = required<HTMLSelectElement>(form, '#cv-template')
  const draftExportButton = required<HTMLButtonElement>(form, '#cv-draft-export')
  const draftImportInput = required<HTMLInputElement>(form, '#cv-draft-import')
  const photoInput = required<HTMLInputElement>(form, '#cv-photo-input')
  const photoRemoveButton = required<HTMLButtonElement>(form, '#cv-photo-remove')
  const photoCropRow = required<HTMLElement>(form, '#cv-photo-crop-row')
  const photoCropSelect = required<HTMLSelectElement>(form, '#cv-photo-crop')
  const photoPreview = required<HTMLElement>(form, '#cv-photo-preview')
  const workContainer = required<HTMLElement>(root, '#cv-work')
  const educationContainer = required<HTMLElement>(root, '#cv-education')
  const addWork = required<HTMLButtonElement>(root, '#cv-add-work')
  const addEducation = required<HTMLButtonElement>(root, '#cv-add-education')
  const createButton = required<HTMLButtonElement>(root, '#cv-create')
  const status = required<HTMLElement>(root, '#cv-status')
  const result = required<HTMLElement>(root, '#cv-result')
  let nextEntryId = 0
  let generatedPreview = false
  let generationOperation = 0
  let photoFile: File | null = null
  let photoAsset: EmbeddedImageAsset | null = null
  let photoPreviewUrl: string | null = null
  let photoAbort: AbortController | null = null
  let disposed = false

  addEntry('work')
  addEntry('education')

  addWork.addEventListener('click', () => {
    addEntry('work')
    invalidateGeneratedPreview()
  })
  addEducation.addEventListener('click', () => {
    addEntry('education')
    invalidateGeneratedPreview()
  })
  form.addEventListener('input', (event) => {
    if (event.target === draftImportInput || event.target === photoInput || event.target === photoCropSelect) return
    invalidateGeneratedPreview()
  })
  form.addEventListener('change', (event) => {
    if (event.target === draftImportInput || event.target === photoInput || event.target === photoCropSelect) return
    invalidateGeneratedPreview()
  })

  async function processPhotoFile(file: File): Promise<void> {
    photoAbort?.abort()
    const controller = new AbortController()
    photoAbort = controller
    const aspect: CvPhotoAspect = photoCropSelect.value === 'square' ? 'square' : 'portrait'
    try {
      const prepared = await prepareCvPhotoAsset(file, aspect, locale, controller.signal)
      if (disposed || photoAbort !== controller) return
      photoAbort = null
      photoFile = file
      photoAsset = prepared
      renderPhotoPreview(file.name, prepared)
      invalidateGeneratedPreview()
      setStatus(status, copy.photoLoaded)
    } catch (error) {
      if (disposed || photoAbort !== controller) return
      photoAbort = null
      const message = error instanceof Error ? error.message : copy.failed
      setStatus(status, message, true)
    }
  }

  function renderPhotoPreview(filename: string, asset: EmbeddedImageAsset): void {
    revokePhotoPreviewUrl()
    const blob = new Blob([asset.bytes.slice()], { type: asset.format === 'png' ? 'image/png' : 'image/jpeg' })
    photoPreviewUrl = URL.createObjectURL(blob)
    photoPreview.replaceChildren()
    const item = document.createElement('div')
    item.className = 'fitem'
    const image = document.createElement('img')
    image.src = photoPreviewUrl
    image.alt = filename
    const nameEl = document.createElement('div')
    nameEl.className = 'fn'
    nameEl.textContent = filename
    const sizeEl = document.createElement('div')
    sizeEl.className = 'fs'
    sizeEl.textContent = `${asset.width}×${asset.height} · ${fmtKB(asset.bytes.byteLength)}`
    item.append(image, nameEl, sizeEl)
    photoPreview.appendChild(item)
    photoPreview.hidden = false
    photoCropRow.hidden = false
    photoRemoveButton.hidden = false
  }

  function clearPhoto(announce: boolean): void {
    photoAbort?.abort()
    photoAbort = null
    photoFile = null
    photoAsset = null
    photoInput.value = ''
    revokePhotoPreviewUrl()
    photoPreview.replaceChildren()
    photoPreview.hidden = true
    photoCropRow.hidden = true
    photoRemoveButton.hidden = true
    if (announce) {
      invalidateGeneratedPreview()
      setStatus(status, copy.photoRemoved)
    }
  }

  function revokePhotoPreviewUrl(): void {
    if (photoPreviewUrl) {
      URL.revokeObjectURL(photoPreviewUrl)
      photoPreviewUrl = null
    }
  }

  photoInput.addEventListener('change', () => {
    const file = photoInput.files?.[0]
    photoInput.value = ''
    if (!file) return
    void processPhotoFile(file)
  })
  photoCropSelect.addEventListener('change', () => {
    if (!photoFile) return
    void processPhotoFile(photoFile)
  })
  photoRemoveButton.addEventListener('click', () => clearPhoto(true))

  draftExportButton.addEventListener('click', () => {
    const data = collectData(form, workContainer, educationContainer)
    const selectedTemplate = templateSelect.value as TemplateId
    const template = selectedTemplate in TEMPLATE_STYLES ? selectedTemplate : 'clear'
    const json = serializeCvDraft(data, template)
    download(new Blob([json], { type: 'application/json' }), copy.draftFilename)
    setStatus(status, copy.draftExported)
  })

  draftImportInput.addEventListener('change', async () => {
    const file = draftImportInput.files?.[0]
    draftImportInput.value = ''
    if (!file) return
    try {
      const text = await readDraftFileText(file, locale)
      const draft = parseCvDraft(text, locale)
      if (disposed) return
      applyDraft(draft.template, draft.data)
      invalidateGeneratedPreview()
      setStatus(status, copy.draftImported)
    } catch (error) {
      if (disposed) return
      const message = error instanceof Error ? error.message : copy.failed
      setStatus(status, message, true)
    }
  })

  function applyDraft(template: TemplateId, data: CvData): void {
    templateSelect.value = template in TEMPLATE_STYLES ? template : 'clear'
    required<HTMLInputElement>(form, '#cv-name').value = data.name
    required<HTMLInputElement>(form, '#cv-title').value = data.professionalTitle
    required<HTMLInputElement>(form, '#cv-email').value = data.email
    required<HTMLInputElement>(form, '#cv-phone').value = data.phone
    required<HTMLInputElement>(form, '#cv-location').value = data.location
    required<HTMLInputElement>(form, '#cv-website').value = data.website
    required<HTMLTextAreaElement>(form, '#cv-profile').value = data.profile
    required<HTMLTextAreaElement>(form, '#cv-skills').value = data.skills.join(', ')
    required<HTMLTextAreaElement>(form, '#cv-languages').value = data.languages.join(', ')
    workContainer.replaceChildren()
    educationContainer.replaceChildren()
    if (data.work.length) data.work.forEach((entry) => addEntry('work', entry))
    else addEntry('work')
    if (data.education.length) data.education.forEach((entry) => addEntry('education', entry))
    else addEntry('education')
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (!form.reportValidity()) return
    const data = collectData(form, workContainer, educationContainer, photoAsset ?? undefined)
    if (!data.name) {
      setStatus(status, copy.requiredName, true)
      required<HTMLInputElement>(form, '#cv-name').focus()
      return
    }

    const operation = ++generationOperation
    clearGeneratedPreview()
    setStatus(status, copy.creating)
    setBusy(root, createButton, true)
    try {
      const selectedTemplate = templateSelect.value as TemplateId
      const template = selectedTemplate in TEMPLATE_STYLES ? selectedTemplate : 'clear'
      const output = await createCvPdf(data, template, copy, english)
      const blob = pdfBlob(output)
      const filename = `${copy.filename}-${filenamePart(data.name)}.pdf`
      if (disposed || operation !== generationOperation) return
      const preview = await createCvStylePreview(output)
      if (disposed || operation !== generationOperation) {
        releaseCanvas(preview.canvas)
        return
      }
      renderCvPreview(
        result,
        preview.canvas,
        preview.pageCount,
        blob,
        filename,
        templateSelect.selectedOptions[0]?.textContent?.trim() || copy.template,
        copy,
      )
      generatedPreview = true
      setStatus(status, copy.created)
    } catch (error) {
      if (disposed || operation !== generationOperation) return
      const message = error instanceof Error ? error.message : copy.failed
      setStatus(status, english ? `Error: ${message}` : `Fehler: ${message}`, true)
    } finally {
      if (!disposed && operation === generationOperation) setBusy(root, createButton, false)
    }
  })

  function invalidateGeneratedPreview(): void {
    if (!generatedPreview && root.getAttribute('aria-busy') !== 'true') return
    generationOperation += 1
    clearGeneratedPreview()
    setBusy(root, createButton, false)
    setStatus(status, copy.changed)
  }

  function clearGeneratedPreview(): void {
    result.querySelectorAll<HTMLCanvasElement>('canvas').forEach(releaseCanvas)
    clearResults(result)
    result.removeAttribute('role')
    result.removeAttribute('aria-labelledby')
    result.removeAttribute('tabindex')
    generatedPreview = false
  }

  function addEntry(kind: EntryKind, initial?: TimelineEntry): void {
    const container = kind === 'work' ? workContainer : educationContainer
    nextEntryId += 1
    const index = container.childElementCount + 1
    const id = `cv-${kind}-${nextEntryId}`
    const group = document.createElement('div')
    group.className = 'frow'
    group.dataset.entry = kind
    setTrustedMarkup(group, `
      <div class="legal-placeholder" role="group" aria-labelledby="${id}-heading">
        <p class="lbl" id="${id}-heading">${kind === 'work' ? copy.work : copy.education} · ${copy.entry} ${index}</p>
        ${entryField(`${id}-title`, kind === 'work' ? copy.position : copy.qualification, 'title')}
        ${entryField(`${id}-place`, kind === 'work' ? copy.company : copy.institution, 'place')}
        ${entryField(`${id}-from`, copy.from, 'from')}
        ${entryField(`${id}-to`, copy.to, 'to', copy.current)}
        <div class="frow">
          <label class="fl" for="${id}-description">${kind === 'work' ? copy.description : copy.details}</label>
          <textarea id="${id}-description" data-field="description" rows="4"></textarea>
        </div>
        <div class="btn-row"><button class="btn ghost small" type="button" data-remove>${kind === 'work' ? copy.removeWork : copy.removeEducation}</button></div>
      </div>
    `)
    if (initial) {
      required<HTMLInputElement>(group, '[data-field="title"]').value = initial.title
      required<HTMLInputElement>(group, '[data-field="place"]').value = initial.place
      required<HTMLInputElement>(group, '[data-field="from"]').value = initial.from
      required<HTMLInputElement>(group, '[data-field="to"]').value = initial.to
      required<HTMLTextAreaElement>(group, '[data-field="description"]').value = initial.description
    }
    required<HTMLButtonElement>(group, '[data-remove]').addEventListener('click', () => {
      group.remove()
      renumberEntries(container, kind)
      invalidateGeneratedPreview()
    })
    container.appendChild(group)
  }

  function renumberEntries(container: HTMLElement, kind: EntryKind): void {
    container.querySelectorAll<HTMLElement>('[data-entry]').forEach((entry, index) => {
      const heading = entry.querySelector<HTMLElement>('[id$="-heading"]')
      if (heading) heading.textContent = `${kind === 'work' ? copy.work : copy.education} · ${copy.entry} ${index + 1}`
    })
  }

  return () => {
    disposed = true
    generationOperation += 1
    clearPhoto(false)
    clearGeneratedPreview()
  }
}

async function createCvStylePreview(bytes: Uint8Array): Promise<{ canvas: HTMLCanvasElement; pageCount: number }> {
  const { loadPdf, renderPdfPage } = await import('../utils/pdfjs')
  const document = await loadPdf(bytes)
  try {
    const page = await document.getPage(1)
    try {
      return { canvas: await renderPdfPage(page, 720), pageCount: document.numPages }
    } finally {
      page.cleanup()
    }
  } finally {
    await document.destroy()
  }
}

function renderCvPreview(
  container: HTMLElement,
  canvas: HTMLCanvasElement,
  pageCount: number,
  blob: Blob,
  filename: string,
  templateLabel: string,
  copy: Copy,
): void {
  clearResults(container)

  const title = document.createElement('h2')
  title.className = 'cv-preview-title'
  title.id = 'cv-preview-title'
  title.textContent = `${copy.preview} · ${templateLabel}`
  const help = document.createElement('p')
  help.className = 'cv-preview-help'
  help.textContent = copy.previewHelp
  const pages = document.createElement('div')
  pages.className = 'cv-preview-pages'

  const figure = document.createElement('figure')
  figure.className = 'cv-preview-page'
  const pageLabel = `${copy.previewPage} 1 / ${pageCount}`
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', pageLabel)
  const caption = document.createElement('figcaption')
  caption.textContent = pageLabel
  figure.append(canvas, caption)
  pages.appendChild(figure)

  const file = document.createElement('div')
  file.className = 'cv-preview-file'
  const filenameElement = document.createElement('div')
  filenameElement.className = 'rt'
  filenameElement.textContent = filename
  const description = document.createElement('div')
  description.className = 'rd'
  description.textContent = `${copy.pdfDescription} · ${fmtKB(blob.size)}`
  const downloadLink = createResultDownload(container, blob, filename, { label: copy.download })
  file.append(filenameElement, description, downloadLink)

  container.append(title, help, pages, file)
  container.classList.add('show')
  container.setAttribute('role', 'region')
  container.setAttribute('aria-labelledby', title.id)
  container.tabIndex = -1
  container.focus({ preventScroll: true })
  container.scrollIntoView({
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    block: 'nearest',
  })
}

function textField(
  id: string,
  label: string,
  name: string,
  autocomplete: string,
  isRequired = false,
  inputmode?: 'email' | 'tel' | 'url',
): string {
  return `
    <div class="frow">
      <label class="fl" for="${id}">${label}</label>
      <input id="${id}" name="${name}" type="text" autocomplete="${autocomplete}"${isRequired ? ' required' : ''}${inputmode ? ` inputmode="${inputmode}"` : ''}>
    </div>
  `
}

function entryField(id: string, label: string, field: keyof TimelineEntry, placeholder = ''): string {
  return `
    <div class="frow">
      <label class="fl" for="${id}">${label}</label>
      <input id="${id}" type="text" data-field="${field}"${placeholder ? ` placeholder="${placeholder}"` : ''}>
    </div>
  `
}

function collectData(
  form: HTMLFormElement,
  work: HTMLElement,
  education: HTMLElement,
  photo?: EmbeddedImageAsset,
): CvData {
  const formData = new FormData(form)
  return {
    name: value(formData, 'name'),
    professionalTitle: value(formData, 'professionalTitle'),
    email: value(formData, 'email'),
    phone: value(formData, 'phone'),
    location: value(formData, 'location'),
    website: value(formData, 'website'),
    profile: value(formData, 'profile'),
    work: collectTimeline(work),
    education: collectTimeline(education),
    skills: splitList(value(formData, 'skills')),
    languages: splitList(value(formData, 'languages')),
    ...(photo ? { photo } : {}),
  }
}

function collectTimeline(container: HTMLElement): TimelineEntry[] {
  return Array.from(container.querySelectorAll<HTMLElement>('[data-entry]')).map((entry) => {
    const get = (field: keyof TimelineEntry): string => entry.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-field="${field}"]`)?.value.trim() ?? ''
    return {
      title: get('title'),
      place: get('place'),
      from: get('from'),
      to: get('to'),
      description: get('description'),
    }
  }).filter((entry) => Object.values(entry).some(Boolean))
}

function value(formData: FormData, name: string): string {
  const entry = formData.get(name)
  return typeof entry === 'string' ? entry.trim() : ''
}

function splitList(input: string): string[] {
  return input.split(/[\n,;]+/).map((item) => item.trim()).filter(Boolean)
}

function filenamePart(name: string): string {
  const cleaned = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return cleaned.slice(0, 60) || 'pdf'
}

export async function createCvPdf(
  data: CvData,
  template: TemplateId,
  copy: Copy,
  english: boolean,
  providedFonts?: CvFontAssets,
): Promise<Uint8Array> {
  assertCvBounds(data, english)
  const fonts = providedFonts ?? await loadCvFontAssets()
  const document = await PDFDocument.create()
  document.registerFontkit(fontkit)
  const regular = await document.embedFont(fonts.regular, { subset: true })
  const bold = await document.embedFont(fonts.bold, { subset: true })
  assertCvTextSupported([regular, bold], data, copy, english)
  const embeddedPhoto = data.photo
    ? (data.photo.format === 'png'
      ? await document.embedPng(data.photo.bytes)
      : await document.embedJpg(data.photo.bytes))
    : undefined
  const renderer = new CvRenderer(document, regular, bold, TEMPLATE_STYLES[template], copy)

  document.setTitle(`${english ? 'Résumé' : 'Lebenslauf'} — ${data.name}`)
  document.setAuthor(data.name)
  document.setSubject(english ? 'Résumé created locally' : 'Lokal erstellter Lebenslauf')
  document.setCreator('WITHOUT.')
  document.setProducer('WITHOUT.')
  document.setLanguage(english ? 'en' : 'de')
  document.setCreationDate(FIXED_PDF_DATE)
  document.setModificationDate(FIXED_PDF_DATE)

  renderer.drawHeader(data, embeddedPhoto)
  if (data.profile) {
    renderer.drawSection(copy.profile)
    renderer.drawParagraph(data.profile)
  }
  if (data.work.length) {
    renderer.drawSection(copy.work)
    data.work.forEach((entry) => renderer.drawTimelineEntry(entry))
  }
  if (data.education.length) {
    renderer.drawSection(copy.education)
    data.education.forEach((entry) => renderer.drawTimelineEntry(entry))
  }
  if (data.skills.length) {
    renderer.drawSection(copy.skills)
    renderer.drawList(data.skills)
  }
  if (data.languages.length) {
    renderer.drawSection(copy.languages)
    renderer.drawList(data.languages)
  }
  renderer.drawFooters()

  return document.save({ addDefaultPage: false, useObjectStreams: false })
}

class CvRenderer {
  private document: PDFDocument
  private regular: PDFFont
  private bold: PDFFont
  private style: TemplateStyle
  private copy: Copy
  private page: PDFPage
  private y = 0

  constructor(document: PDFDocument, regular: PDFFont, bold: PDFFont, style: TemplateStyle, copy: Copy) {
    this.document = document
    this.regular = regular
    this.bold = bold
    this.style = style
    this.copy = copy
    this.page = document.addPage(A4)
    this.y = style.margin
  }

  drawHeader(data: CvData, photo?: PDFImage): void {
    const x = this.style.margin
    const width = this.contentWidth()
    const startY = this.y
    const safeName = pdfText(data.name)
    const headerOffset = this.style.sectionMode === 'bar' ? 13 : 0
    const photoBox = photo ? computeContainSize(photo.width, photo.height, 74, 92) : null
    const photoGap = photoBox ? 16 : 0
    const headerWidth = width - headerOffset - (photoBox ? photoBox.width + photoGap : 0)
    const centered = this.style.centeredHeader && !photoBox
    const nameSize = fitFontSize(this.bold, safeName, this.style.nameSize, headerWidth, 16)
    const nameLines = wrapText(this.bold, safeName, nameSize, headerWidth)

    if (photo && photoBox) {
      const photoX = x + width - photoBox.width
      const photoY = A4[1] - startY - photoBox.height
      this.page.drawImage(photo, { x: photoX, y: photoY, width: photoBox.width, height: photoBox.height })
      this.page.drawRectangle({
        x: photoX,
        y: photoY,
        width: photoBox.width,
        height: photoBox.height,
        borderColor: DIM,
        borderWidth: 0.4,
      })
    }

    if (this.style.sectionMode === 'bar') {
      const barHeight = Math.max(nameSize + 24, photoBox ? photoBox.height : 0)
      this.page.drawRectangle({ x, y: A4[1] - startY - barHeight, width: 4, height: barHeight, color: INK })
    }
    for (const line of nameLines) {
      const nameX = centered ? x + headerOffset + (headerWidth - this.bold.widthOfTextAtSize(line, nameSize)) / 2 : x + headerOffset
      this.drawText(line, nameX, this.y, nameSize, this.bold, INK)
      this.y += nameSize + 3
    }
    this.y += 2

    if (data.professionalTitle) {
      const titleLines = wrapText(this.regular, data.professionalTitle, 11, headerWidth)
      for (const line of titleLines) {
        const titleX = centered ? x + headerOffset + (headerWidth - this.regular.widthOfTextAtSize(line, 11)) / 2 : x + headerOffset
        this.drawText(line, titleX, this.y, 11, this.regular, DIM)
        this.y += 15
      }
      this.y += 2
    }

    const contacts = [data.location, data.phone, data.email, data.website].filter(Boolean).join('  |  ')
    if (contacts) {
      const contactLines = wrapText(this.regular, contacts, 8.8, headerWidth)
      for (const line of contactLines) {
        const safeLine = pdfText(line)
        const contactX = centered ? x + headerOffset + (headerWidth - this.regular.widthOfTextAtSize(safeLine, 8.8)) / 2 : x + headerOffset
        this.drawText(safeLine, contactX, this.y, 8.8, this.regular, DIM)
        this.y += 12
      }
    }
    if (photoBox) this.y = Math.max(this.y, startY + photoBox.height + 4)
    this.y += this.style.sectionMode === 'bar' ? 5 : 10
    this.drawRule(this.y, 1)
    this.y += 17
  }

  drawSection(title: string): void {
    this.ensureSpace(58)
    const x = this.style.margin
    const width = this.contentWidth()
    const fontSize = this.style.sectionMode === 'band' ? 8.7 : 9.2
    const safeTitle = pdfText(title.toUpperCase())

    if (this.style.sectionMode === 'band') {
      this.page.drawRectangle({ x, y: A4[1] - this.y - 18, width, height: 18, color: INK })
      this.drawText(safeTitle, x + 8, this.y + 4, fontSize, this.bold, PAPER)
      this.y += 27
      return
    }
    if (this.style.sectionMode === 'bar') {
      this.page.drawRectangle({ x, y: A4[1] - this.y - 13, width: 3, height: 14, color: INK })
      this.drawText(safeTitle, x + 10, this.y, fontSize, this.bold, INK)
      this.y += 21
      return
    }

    this.drawText(safeTitle, x, this.y, fontSize, this.bold, INK)
    const titleWidth = this.bold.widthOfTextAtSize(safeTitle, fontSize)
    this.page.drawLine({ start: { x: x + titleWidth + 10, y: A4[1] - this.y - 5 }, end: { x: x + width, y: A4[1] - this.y - 5 }, thickness: 0.6, color: INK })
    this.y += 22
  }

  drawParagraph(text: string): void {
    const lines = wrapText(this.regular, text, this.style.bodySize, this.contentWidth())
    for (const line of lines) {
      this.ensureSpace(this.style.leading)
      this.drawText(line, this.style.margin, this.y, this.style.bodySize, this.regular, INK)
      this.y += this.style.leading
    }
    this.y += this.style.itemGap
  }

  drawTimelineEntry(entry: TimelineEntry): void {
    this.ensureSpace(52)
    const x = this.style.margin
    const width = this.contentWidth()
    const period = [entry.from, entry.to].filter(Boolean).join(' – ')
    const periodColumnWidth = period ? width * 0.34 : 0
    const periodSize = fitFontSize(this.regular, period, 8.4, periodColumnWidth || width, 6.8)
    const periodLines = period ? wrapText(this.regular, period, periodSize, periodColumnWidth) : []
    const titleWidth = width - (periodLines.length ? periodColumnWidth + 14 : 0)
    const titleLines = wrapText(this.bold, entry.title || entry.place, this.style.bodySize + 0.4, titleWidth)
    const rowCount = Math.max(titleLines.length, periodLines.length)

    for (let index = 0; index < rowCount; index += 1) {
      this.ensureSpace(this.style.leading)
      const titleLine = titleLines[index]
      if (titleLine) this.drawText(titleLine, x, this.y, this.style.bodySize + 0.4, this.bold, INK)
      const periodLine = periodLines[index]
      if (periodLine) {
        const periodLineWidth = this.regular.widthOfTextAtSize(periodLine, periodSize)
        this.drawText(periodLine, x + width - periodLineWidth, this.y + 0.5, periodSize, this.regular, DIM)
      }
      this.y += this.style.leading
    }

    if (entry.title && entry.place && entry.place !== entry.title) {
      const placeLines = wrapText(this.regular, entry.place, this.style.bodySize, width)
      for (const line of placeLines) {
        this.ensureSpace(this.style.leading)
        this.drawText(line, x, this.y, this.style.bodySize, this.regular, DIM)
        this.y += this.style.leading
      }
    }

    if (entry.description) {
      const descriptionLines = wrapText(this.regular, entry.description, this.style.bodySize, width)
      this.y += 2
      for (const line of descriptionLines) {
        this.ensureSpace(this.style.leading)
        this.drawText(line, x, this.y, this.style.bodySize, this.regular, INK)
        this.y += this.style.leading
      }
    }
    this.y += this.style.itemGap
  }

  drawList(items: string[]): void {
    const text = items.join('  ·  ')
    this.drawParagraph(text)
  }

  drawFooters(): void {
    const pages = this.document.getPages()
    pages.forEach((page, index) => {
      const label = pdfText(`${this.copy.page} ${index + 1} / ${pages.length}`)
      const width = this.regular.widthOfTextAtSize(label, 7.5)
      page.drawLine({
        start: { x: this.style.margin, y: 25 },
        end: { x: A4[0] - this.style.margin, y: 25 },
        thickness: 0.4,
        color: DIM,
      })
      page.drawText(label, { x: A4[0] - this.style.margin - width, y: 12, size: 7.5, font: this.regular, color: DIM })
    })
  }

  private ensureSpace(requiredHeight: number): void {
    const limit = A4[1] - this.style.margin - 34
    if (this.y + requiredHeight <= limit) return
    if (this.document.getPageCount() >= 50) {
      throw new RangeError('The résumé exceeds the 50-page browser memory limit.')
    }
    this.page = this.document.addPage(A4)
    this.y = this.style.margin
    const continuation = pdfText(this.copy.continuation)
    this.drawText(continuation, this.style.margin, this.y, 8.5, this.regular, DIM)
    this.y += 16
    this.drawRule(this.y, 0.6)
    this.y += 20
  }

  private drawText(text: string, x: number, top: number, size: number, font: PDFFont, color: ReturnType<typeof rgb>): void {
    const safe = pdfText(text)
    if (!safe) return
    this.page.drawText(safe, { x, y: A4[1] - top - size, size, font, color })
  }

  private drawRule(top: number, thickness: number): void {
    this.page.drawLine({
      start: { x: this.style.margin, y: A4[1] - top },
      end: { x: A4[0] - this.style.margin, y: A4[1] - top },
      thickness,
      color: INK,
    })
  }

  private contentWidth(): number {
    return A4[0] - this.style.margin * 2
  }
}

function wrapText(font: PDFFont, input: string, size: number, maxWidth: number): string[] {
  const safeInput = pdfText(input)
  const output: string[] = []
  for (const paragraph of safeInput.split('\n')) {
    const words = paragraph.trim().split(/\s+/).filter(Boolean)
    if (!words.length) {
      if (output.length) output.push('')
      continue
    }
    let line = ''
    for (const word of words.flatMap((item) => splitWideWord(font, item, size, maxWidth))) {
      const candidate = line ? `${line} ${word}` : word
      if (!line || font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        line = candidate
      } else {
        output.push(line)
        line = word
      }
    }
    if (line) output.push(line)
  }
  return output
}

function splitWideWord(font: PDFFont, word: string, size: number, maxWidth: number): string[] {
  if (font.widthOfTextAtSize(word, size) <= maxWidth) return [word]
  const pieces: string[] = []
  let piece = ''
  for (const character of word) {
    const candidate = piece + character
    if (piece && font.widthOfTextAtSize(candidate, size) > maxWidth) {
      pieces.push(piece)
      piece = character
    } else {
      piece = candidate
    }
  }
  if (piece) pieces.push(piece)
  return pieces
}

function fitFontSize(font: PDFFont, input: string, preferred: number, maxWidth: number, minimum: number): number {
  const safe = pdfText(input)
  if (!safe) return preferred
  return Math.max(minimum, Math.min(preferred, preferred * maxWidth / font.widthOfTextAtSize(safe, preferred)))
}

function assertCvTextSupported(fonts: readonly PDFFont[], data: CvData, copy: Copy, english: boolean): void {
  const supported = fonts.map((font) => new Set(font.getCharacterSet()))
  const entries = [...data.work, ...data.education].flatMap((entry) => Object.values(entry))
  const values = [
    ...Object.values(copy),
    data.name,
    data.professionalTitle,
    data.email,
    data.phone,
    data.location,
    data.website,
    data.profile,
    ...entries,
    ...data.skills,
    ...data.languages,
  ]

  for (const character of pdfText(values.join('\n'))) {
    if (/\s/u.test(character)) continue
    const codePoint = character.codePointAt(0)
    if (codePoint !== undefined && supported.every((set) => set.has(codePoint))) continue
    const label = `U+${(codePoint ?? 0).toString(16).toUpperCase().padStart(4, '0')}`
    throw new Error(english
      ? `The local CV font does not support ${JSON.stringify(character)} (${label}). Remove or replace this character.`
      : `Die lokale Lebenslauf-Schrift unterstützt ${JSON.stringify(character)} (${label}) nicht. Bitte dieses Zeichen entfernen oder ersetzen.`)
  }
}

function assertCvBounds(data: CvData, english: boolean): void {
  if (data.work.length > 200 || data.education.length > 200) {
    throw new RangeError(english
      ? 'At most 200 timeline entries per section are supported.'
      : 'Höchstens 200 Einträge pro Abschnitt werden unterstützt.')
  }
  const totalCharacters = [
    data.name,
    data.professionalTitle,
    data.email,
    data.phone,
    data.location,
    data.website,
    data.profile,
    ...data.work.flatMap((entry) => Object.values(entry)),
    ...data.education.flatMap((entry) => Object.values(entry)),
    ...data.skills,
    ...data.languages,
  ].reduce((sum, text) => sum + text.length, 0)
  if (totalCharacters > 500_000) {
    throw new RangeError(english
      ? 'The résumé text exceeds the safe browser memory limit.'
      : 'Der Lebenslauftext überschreitet das sichere Speicherlimit im Browser.')
  }
}

function pdfText(input: string): string {
  return input
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
}
