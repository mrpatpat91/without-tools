import type { DecodedImage } from '../utils/image'
import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { download, renderFileList } from '../utils/files'
import { decodeImage, MAX_CANVAS_EDGE, MAX_CANVAS_PIXELS, releaseCanvas } from '../utils/image'
import {
  COLOR_SCHEME_IDS,
  createColorScheme,
  formatHexColor,
  formatRgbColor,
  paletteToCssVariables,
  paletteToJson,
  quantizeImageColors,
  rgbToHsl,
  visibleRgbColor,
  type ColorSchemeId,
  type RgbColor,
} from '../utils/image-colors'

const PALETTE_EDGE = 160

export function mount({ root, locale, params }: ToolContext): () => void {
  const english = locale === 'en'
  const configuredSchemeIndex = typeof params.scheme === 'string'
    ? Math.max(0, COLOR_SCHEME_IDS.indexOf(params.scheme as ColorSchemeId))
    : 0
  const copy = english ? {
    choose: 'Choose one image',
    formats: 'JPG · PNG · HEIC · WebP',
    preview: 'Image preview for selecting a colour',
    instruction: 'Tap or click the image to read a colour. With a keyboard, press Enter to read the centre.',
    selected: 'Selected colour',
    copyHex: 'Copy HEX',
    copied: 'HEX colour copied.',
    schemeCopied: 'Scheme colour copied.',
    copyError: 'The colour could not be copied.',
    palette: 'Palette',
    paletteNote: 'Up to five frequent, clearly distinguishable colours from a small local copy of the image.',
    choosePalette: 'Select colour',
    wheelTitle: 'Goethe’s colour wheel (1809)',
    wheelNote: 'Six historical colour stages · simplified digital interpretation.',
    wheelDescription: 'Six-part colour wheel with purple-red, orange-red, yellow, green, blue and violet.',
    schemesTitle: 'Colour schemes · digital (HSL)',
    schemesNote: 'Calculated mathematically from the selected colour. These schemes are modern and do not originate with Goethe.',
    schemeLabel: 'Colour scheme',
    copyScheme: 'Copy scheme colour',
    base: 'Base',
    achromatic: 'This colour has no distinct hue. Angular schemes therefore produce identical colours; Monochromatic still varies the lightness.',
    loading: 'Loading image …',
    analysing: 'Calculating palette locally …',
    ready: 'Palette created. Tap the image to inspect a precise pixel.',
    loadError: 'The image could not be loaded.',
    paletteError: 'The palette could not be calculated. You can still pick a color from the image.',
    noColors: 'No visible colours were found.',
    cssCopy: 'Copy CSS variables',
    cssDownload: 'Download CSS',
    jsonCopy: 'Copy JSON',
    jsonDownload: 'Download JSON',
    exported: 'Palette copied.',
    downloaded: 'Palette download started.',
    downscaled: 'Very large image: reduced to a safe size when loading.',
  } : {
    choose: 'Ein Bild auswählen',
    formats: 'JPG · PNG · HEIC · WebP',
    preview: 'Bildvorschau zur Farbauswahl',
    instruction: 'Auf das Bild tippen oder klicken, um eine Farbe auszulesen. Mit Tastatur wählt Enter die Mitte.',
    selected: 'Gewählte Farbe',
    copyHex: 'HEX kopieren',
    copied: 'HEX-Farbe kopiert.',
    schemeCopied: 'Schemafarbe kopiert.',
    copyError: 'Die Farbe konnte nicht kopiert werden.',
    palette: 'Palette',
    paletteNote: 'Bis zu fünf häufige, deutlich unterscheidbare Farben aus einer kleinen lokalen Bildkopie.',
    choosePalette: 'Farbe auswählen',
    wheelTitle: 'Goethes Farbkreis (1809)',
    wheelNote: 'Sechs historische Farbstufen · vereinfachte digitale Annäherung.',
    wheelDescription: 'Sechsteiliger Farbkreis mit Purpurrot, Gelbrot, Gelb, Grün, Blau und Violett.',
    schemesTitle: 'Farbschemata · digital (HSL)',
    schemesNote: 'Mathematisch aus der gewählten Farbe berechnet. Diese modernen Schemata stammen nicht von Goethe.',
    schemeLabel: 'Farbschema',
    copyScheme: 'Schemafarbe kopieren',
    base: 'Basis',
    achromatic: 'Diese Farbe hat keinen eindeutigen Farbton. Winkelschemata ergeben deshalb gleiche Farben; Monochrom variiert weiterhin die Helligkeit.',
    loading: 'Lade Bild …',
    analysing: 'Berechne Palette lokal …',
    ready: 'Palette erstellt. Für einen genauen Bildpunkt auf die Vorschau tippen.',
    loadError: 'Das Bild konnte nicht geladen werden.',
    paletteError: 'Die Palette konnte nicht berechnet werden. Farben lassen sich weiterhin aus dem Bild wählen.',
    noColors: 'Keine sichtbaren Farben gefunden.',
    cssCopy: 'CSS-Variablen kopieren',
    cssDownload: 'CSS herunterladen',
    jsonCopy: 'JSON kopieren',
    jsonDownload: 'JSON herunterladen',
    exported: 'Palette kopiert.',
    downloaded: 'Download der Palette gestartet.',
    downscaled: 'Sehr großes Bild: beim Laden auf eine sichere Größe verkleinert.',
  }
  const schemeNames: Readonly<Record<ColorSchemeId, string>> = english ? {
    complementary: 'Complementary',
    analogous: 'Analogous',
    triad: 'Triadic',
    'split-complementary': 'Split complementary',
    tetradic: 'Tetradic',
    square: 'Square',
    monochromatic: 'Monochromatic',
  } : {
    complementary: 'Komplementär',
    analogous: 'Analog',
    triad: 'Triade',
    'split-complementary': 'Geteilt komplementär',
    tetradic: 'Tetrade',
    square: 'Quadrat',
    monochromatic: 'Monochrom',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="imagecolors-file"><b>${copy.choose}</b>${copy.formats}</label>
    <input class="visually-hidden" id="imagecolors-file" type="file" accept="image/*,.heic,.heif">
    <div class="filelist" id="imagecolors-list"></div>
    <div class="imagecolors-controls" id="imagecolors-controls" hidden>
      <p class="imagecolors-instruction" id="imagecolors-instruction">${copy.instruction}</p>
      <div class="imagecolors-preview-frame" id="imagecolors-preview-frame">
        <canvas class="imagecolors-preview" id="imagecolors-preview" tabindex="0" role="img" aria-label="${copy.preview}" aria-describedby="imagecolors-instruction"></canvas>
      </div>
      <div class="result imagecolors-selected" id="imagecolors-selected" aria-live="polite">
        <div class="imagecolors-selected-head">
          <span class="imagecolors-selected-swatch" id="imagecolors-selected-swatch" aria-hidden="true"></span>
          <div class="imagecolors-values">
            <b>${copy.selected}</b>
            <div class="imagecolors-value" id="imagecolors-hex"></div>
            <div class="imagecolors-value" id="imagecolors-rgb"></div>
            <div class="imagecolors-value" id="imagecolors-hsl"></div>
          </div>
        </div>
        <div class="btn-row">
          <button class="btn" id="imagecolors-copy" type="button">${copy.copyHex}</button>
          <button class="btn ghost" id="imagecolors-copy-rgb" type="button">${english ? 'Copy RGB' : 'RGB kopieren'}</button>
          <button class="btn ghost" id="imagecolors-copy-hsl" type="button">${english ? 'Copy HSL' : 'HSL kopieren'}</button>
        </div>
        <div class="imagecolors-contrast" id="imagecolors-contrast">
          <div class="frow">
            <label class="fl" for="imagecolors-compare">${english ? 'WCAG 2.1 contrast against' : 'WCAG-2.1-Kontrast gegen'}</label>
            <input id="imagecolors-compare" type="color" value="#ffffff">
          </div>
          <div class="kv"><b>${english ? 'On white (#FFFFFF)' : 'Auf Weiß (#FFFFFF)'}</b><span id="imagecolors-wcag-white"></span></div>
          <div class="kv"><b>${english ? 'On black (#000000)' : 'Auf Schwarz (#000000)'}</b><span id="imagecolors-wcag-black"></span></div>
          <div class="kv"><b id="imagecolors-wcag-custom-label">${english ? 'Against custom' : 'Gegen Auswahl'}</b><span id="imagecolors-wcag-custom"></span></div>
        </div>
      </div>
      <section class="imagecolors-palette-section" id="imagecolors-palette-section" aria-labelledby="imagecolors-palette-title" hidden>
        <h3 id="imagecolors-palette-title">${copy.palette}</h3>
        <p class="license-note">${copy.paletteNote}</p>
        <div class="imagecolors-palette" id="imagecolors-palette"></div>
        <div class="btn-row">
          <button class="btn ghost" id="imagecolors-css-copy" type="button">${copy.cssCopy}</button>
          <button class="btn ghost" id="imagecolors-css-dl" type="button">${copy.cssDownload}</button>
          <button class="btn ghost" id="imagecolors-json-copy" type="button">${copy.jsonCopy}</button>
          <button class="btn ghost" id="imagecolors-json-dl" type="button">${copy.jsonDownload}</button>
        </div>
      </section>
      <section class="imagecolors-harmony" id="imagecolors-harmony" aria-labelledby="imagecolors-wheel-title imagecolors-schemes-title" hidden>
        <div>
          <h3 id="imagecolors-wheel-title">${copy.wheelTitle}</h3>
          <p class="license-note">${copy.wheelNote}</p>
          <svg class="imagecolors-goethe-wheel" viewBox="0 0 200 200" role="img" aria-labelledby="imagecolors-wheel-svg-title imagecolors-wheel-svg-description">
            <title id="imagecolors-wheel-svg-title">${copy.wheelTitle}</title>
            <desc id="imagecolors-wheel-svg-description">${copy.wheelDescription}</desc>
            <path d="M100 100 L59 28.99 A82 82 0 0 1 141 28.99 Z" fill="#C2365A" stroke="#000" stroke-width="1.5"/>
            <path d="M100 100 L141 28.99 A82 82 0 0 1 182 100 Z" fill="#D96A2B" stroke="#000" stroke-width="1.5"/>
            <path d="M100 100 L182 100 A82 82 0 0 1 141 171.01 Z" fill="#E7C32F" stroke="#000" stroke-width="1.5"/>
            <path d="M100 100 L141 171.01 A82 82 0 0 1 59 171.01 Z" fill="#4D8848" stroke="#000" stroke-width="1.5"/>
            <path d="M100 100 L59 171.01 A82 82 0 0 1 18 100 Z" fill="#35609E" stroke="#000" stroke-width="1.5"/>
            <path d="M100 100 L18 100 A82 82 0 0 1 59 28.99 Z" fill="#72488E" stroke="#000" stroke-width="1.5"/>
            <circle cx="100" cy="100" r="29" fill="#fff" stroke="#000" stroke-width="1.5"/>
            <text x="100" y="45" fill="#fff" text-anchor="middle">${english ? 'PURPLE-RED' : 'PURPURROT'}</text>
            <text x="147" y="73" fill="#000" text-anchor="middle">${english ? 'ORANGE-RED' : 'GELBROT'}</text>
            <text x="147" y="132" fill="#000" text-anchor="middle">${english ? 'YELLOW' : 'GELB'}</text>
            <text x="100" y="160" fill="#fff" text-anchor="middle">${english ? 'GREEN' : 'GRÜN'}</text>
            <text x="53" y="132" fill="#fff" text-anchor="middle">${english ? 'BLUE' : 'BLAU'}</text>
            <text x="53" y="73" fill="#fff" text-anchor="middle">${english ? 'VIOLET' : 'VIOLETT'}</text>
          </svg>
        </div>
        <div>
          <h3 id="imagecolors-schemes-title">${copy.schemesTitle}</h3>
          <p class="license-note" id="imagecolors-schemes-note">${copy.schemesNote}</p>
          <div class="frow">
            <label class="fl" for="imagecolors-scheme">${copy.schemeLabel}</label>
            <div class="imagecolors-scheme-control">
              <input id="imagecolors-scheme" type="range" min="0" max="${COLOR_SCHEME_IDS.length - 1}" step="1" value="${configuredSchemeIndex}" data-query-values="${COLOR_SCHEME_IDS.join(',')}" aria-describedby="imagecolors-schemes-note">
              <output id="imagecolors-scheme-name" for="imagecolors-scheme" aria-live="polite"></output>
            </div>
          </div>
          <div class="imagecolors-scheme-swatches" id="imagecolors-scheme-swatches"></div>
          <p class="license-note" id="imagecolors-achromatic" hidden>${copy.achromatic}</p>
        </div>
      </section>
    </div>
    <div class="status" id="imagecolors-status" role="status"></div>
  `)

  const input = required<HTMLInputElement>(root, '#imagecolors-file')
  const list = required<HTMLElement>(root, '#imagecolors-list')
  const controls = required<HTMLElement>(root, '#imagecolors-controls')
  const previewFrame = required<HTMLElement>(root, '#imagecolors-preview-frame')
  const preview = required<HTMLCanvasElement>(root, '#imagecolors-preview')
  const selectedCard = required<HTMLElement>(root, '#imagecolors-selected')
  const selectedSwatch = required<HTMLElement>(root, '#imagecolors-selected-swatch')
  const hexOutput = required<HTMLElement>(root, '#imagecolors-hex')
  const rgbOutput = required<HTMLElement>(root, '#imagecolors-rgb')
  const hslOutput = required<HTMLElement>(root, '#imagecolors-hsl')
  const copyButton = required<HTMLButtonElement>(root, '#imagecolors-copy')
  const copyRgbButton = required<HTMLButtonElement>(root, '#imagecolors-copy-rgb')
  const copyHslButton = required<HTMLButtonElement>(root, '#imagecolors-copy-hsl')
  const compareColorInput = required<HTMLInputElement>(root, '#imagecolors-compare')
  const wcagWhite = required<HTMLElement>(root, '#imagecolors-wcag-white')
  const wcagBlack = required<HTMLElement>(root, '#imagecolors-wcag-black')
  const wcagCustomLabel = required<HTMLElement>(root, '#imagecolors-wcag-custom-label')
  const wcagCustom = required<HTMLElement>(root, '#imagecolors-wcag-custom')
  const paletteSection = required<HTMLElement>(root, '#imagecolors-palette-section')
  const palette = required<HTMLElement>(root, '#imagecolors-palette')
  const harmony = required<HTMLElement>(root, '#imagecolors-harmony')
  const schemeSlider = required<HTMLInputElement>(root, '#imagecolors-scheme')
  const schemeName = required<HTMLOutputElement>(root, '#imagecolors-scheme-name')
  const schemeSwatches = required<HTMLElement>(root, '#imagecolors-scheme-swatches')
  const achromaticNote = required<HTMLElement>(root, '#imagecolors-achromatic')
  const status = required<HTMLElement>(root, '#imagecolors-status')
  const sampleCanvas = document.createElement('canvas')
  sampleCanvas.width = 1
  sampleCanvas.height = 1

  let file: File | null = null
  let source: DecodedImage | null = null
  let selectedColor: RgbColor | null = null
  let paletteColors: RgbColor[] = []
  let loadOperation = 0
  let previewRequest = 0
  let destroyed = false

  const resizeObserver = 'ResizeObserver' in window ? new ResizeObserver(schedulePreview) : null
  resizeObserver?.observe(previewFrame)
  window.addEventListener('resize', schedulePreview)

  input.addEventListener('change', async () => {
    const operation = ++loadOperation
    const chosen = input.files?.[0] ?? null
    file = chosen
    renderFileList(list, chosen ? [chosen] : [])
    resetOutput()
    controls.hidden = true
    source?.dispose()
    source = null
    releaseCanvas(preview)
    root.setAttribute('aria-busy', 'false')
    setStatus(status, '')
    if (!chosen) return

    root.setAttribute('aria-busy', 'true')
    setStatus(status, copy.loading)
    try {
      const decoded = await decodeImage(chosen)
      if (destroyed || operation !== loadOperation || file !== chosen) {
        decoded.dispose()
        return
      }
      source = decoded
      controls.hidden = false
      schedulePreview()
      setStatus(status, copy.analysing)
      try {
        const colors = createPalette(decoded)
        if (destroyed || operation !== loadOperation) return
        renderPalette(colors)
        setStatus(status, colors.length ? (decoded.wasDownscaled ? `${copy.ready} ${copy.downscaled}` : copy.ready) : copy.noColors)
      } catch {
        if (!destroyed && operation === loadOperation) setStatus(status, copy.paletteError, true)
      }
    } catch (error) {
      if (destroyed || operation !== loadOperation) return
      const detail = !english && error instanceof Error ? ` ${error.message}` : ''
      setStatus(status, `${copy.loadError}${detail}`, true)
    } finally {
      if (!destroyed && operation === loadOperation) root.setAttribute('aria-busy', 'false')
    }
  })

  preview.addEventListener('click', (event) => {
    const rect = preview.getBoundingClientRect()
    if (preview.clientWidth <= 0 || preview.clientHeight <= 0) return
    selectAt(
      (event.clientX - rect.left - preview.clientLeft) / preview.clientWidth,
      (event.clientY - rect.top - preview.clientTop) / preview.clientHeight,
    )
  })

  preview.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    selectAt(.5, .5)
  })

  copyButton.addEventListener('click', async () => {
    if (!selectedColor) return
    try {
      await copyText(formatHexColor(selectedColor))
      setStatus(status, copy.copied)
    } catch {
      setStatus(status, copy.copyError, true)
    }
  })

  copyRgbButton.addEventListener('click', async () => {
    if (!selectedColor) return
    try {
      await copyText(formatRgbColor(selectedColor))
      setStatus(status, copy.copied)
    } catch {
      setStatus(status, copy.copyError, true)
    }
  })

  copyHslButton.addEventListener('click', async () => {
    if (!selectedColor) return
    const hsl = rgbToHsl(selectedColor)
    const value = `hsl(${Math.round(hsl.h)}, ${Math.round(hsl.s * 100)}%, ${Math.round(hsl.l * 100)}%)`
    try {
      await copyText(value)
      setStatus(status, copy.copied)
    } catch {
      setStatus(status, copy.copyError, true)
    }
  })

  compareColorInput.addEventListener('input', () => {
    if (selectedColor) updateWcagContrast(selectedColor)
  })

  schemeSlider.addEventListener('input', renderScheme)

  const exportCopy = async (value: string): Promise<void> => {
    try {
      await copyText(value)
      setStatus(status, copy.exported)
    } catch {
      setStatus(status, copy.copyError, true)
    }
  }
  const exportDownload = (value: string, name: string, type: string): void => {
    download(new Blob([value], { type }), name)
    setStatus(status, copy.downloaded)
  }
  required<HTMLButtonElement>(root, '#imagecolors-css-copy').addEventListener('click', () => {
    if (paletteColors.length) void exportCopy(paletteToCssVariables(paletteColors))
  })
  required<HTMLButtonElement>(root, '#imagecolors-css-dl').addEventListener('click', () => {
    if (paletteColors.length) exportDownload(paletteToCssVariables(paletteColors), 'palette.css', 'text/css')
  })
  required<HTMLButtonElement>(root, '#imagecolors-json-copy').addEventListener('click', () => {
    if (paletteColors.length) void exportCopy(paletteToJson(paletteColors))
  })
  required<HTMLButtonElement>(root, '#imagecolors-json-dl').addEventListener('click', () => {
    if (paletteColors.length) exportDownload(paletteToJson(paletteColors), 'palette.json', 'application/json')
  })

  function createPalette(image: DecodedImage): RgbColor[] {
    const scale = Math.min(1, PALETTE_EDGE / Math.max(image.width, image.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    try {
      const drawing = canvas.getContext('2d', { willReadFrequently: true })
      if (!drawing) throw new Error(copy.paletteError)
      drawing.imageSmoothingEnabled = true
      drawing.imageSmoothingQuality = 'high'
      drawing.drawImage(image.source, 0, 0, image.width, image.height, 0, 0, canvas.width, canvas.height)
      return quantizeImageColors(drawing.getImageData(0, 0, canvas.width, canvas.height).data, 5, 60)
    } finally {
      releaseCanvas(canvas)
    }
  }

  function renderPalette(colors: RgbColor[]): void {
    palette.replaceChildren()
    paletteColors = colors.slice()
    paletteSection.hidden = colors.length === 0
    for (const color of colors) {
      const hex = formatHexColor(color)
      const button = document.createElement('button')
      button.className = 'imagecolors-palette-button'
      button.type = 'button'
      button.setAttribute('aria-label', `${copy.choosePalette}: ${hex}`)
      const swatch = document.createElement('span')
      swatch.className = 'imagecolors-palette-swatch'
      swatch.style.setProperty('--imagecolors-swatch', hex)
      swatch.setAttribute('aria-hidden', 'true')
      const label = document.createElement('span')
      label.className = 'imagecolors-palette-hex'
      label.textContent = hex
      button.append(swatch, label)
      button.addEventListener('click', () => showColor(color))
      palette.appendChild(button)
    }
  }

  function selectAt(relativeX: number, relativeY: number): void {
    if (!source) return
    const x = Math.min(source.width - 1, Math.max(0, Math.floor(clampUnit(relativeX) * source.width)))
    const y = Math.min(source.height - 1, Math.max(0, Math.floor(clampUnit(relativeY) * source.height)))
    const drawing = sampleCanvas.getContext('2d', { willReadFrequently: true })
    if (!drawing) {
      setStatus(status, copy.loadError, true)
      return
    }
    drawing.setTransform(1, 0, 0, 1, 0, 0)
    drawing.clearRect(0, 0, 1, 1)
    drawing.imageSmoothingEnabled = false
    drawing.drawImage(source.source, x, y, 1, 1, 0, 0, 1, 1)
    const pixel = drawing.getImageData(0, 0, 1, 1).data
    showColor(visibleRgbColor(pixel[0], pixel[1], pixel[2], pixel[3]))
  }

  function showColor(color: RgbColor): void {
    selectedColor = color
    const hex = formatHexColor(color)
    const hsl = rgbToHsl(color)
    selectedSwatch.style.setProperty('--imagecolors-swatch', hex)
    hexOutput.textContent = `HEX ${hex}`
    rgbOutput.textContent = formatRgbColor(color)
    hslOutput.textContent = `HSL ${Math.round(hsl.h)}°, ${Math.round(hsl.s * 100)}%, ${Math.round(hsl.l * 100)}%`
    selectedCard.classList.add('show')
    harmony.hidden = false
    updateWcagContrast(color)
    renderScheme()
  }

  function updateWcagContrast(color: RgbColor): void {
    const customHex = compareColorInput.value.toUpperCase()
    const customRgb = parseHexRgb(customHex)
    wcagWhite.textContent = formatWcagSummary(wcagContrastRatio(color, { r: 255, g: 255, b: 255 }), english)
    wcagBlack.textContent = formatWcagSummary(wcagContrastRatio(color, { r: 0, g: 0, b: 0 }), english)
    wcagCustomLabel.textContent = `${english ? 'Against' : 'Gegen'} ${customHex}`
    wcagCustom.textContent = formatWcagSummary(wcagContrastRatio(color, customRgb), english)
  }

  function renderScheme(): void {
    if (!selectedColor) return
    const sliderIndex = Math.max(0, Math.min(COLOR_SCHEME_IDS.length - 1, Number.parseInt(schemeSlider.value, 10) || 0))
    const scheme = COLOR_SCHEME_IDS[sliderIndex]
    const colors = createColorScheme(selectedColor, scheme)
    schemeName.value = schemeNames[scheme]
    schemeName.textContent = schemeNames[scheme]
    schemeSwatches.replaceChildren()
    achromaticNote.hidden = rgbToHsl(selectedColor).s >= .01 || scheme === 'monochromatic'

    colors.forEach((color, index) => {
      const hex = formatHexColor(color)
      const button = document.createElement('button')
      button.className = 'imagecolors-scheme-button'
      button.type = 'button'
      button.setAttribute('aria-label', `${copy.copyScheme}: ${hex}${index === 0 ? `, ${copy.base}` : ''}`)
      const swatch = document.createElement('span')
      swatch.className = 'imagecolors-scheme-swatch'
      swatch.style.setProperty('--imagecolors-swatch', hex)
      swatch.setAttribute('aria-hidden', 'true')
      const label = document.createElement('span')
      label.className = 'imagecolors-scheme-hex'
      label.textContent = hex
      const kind = document.createElement('span')
      kind.className = 'imagecolors-scheme-kind'
      kind.textContent = index === 0 ? copy.base : '\u00a0'
      button.append(swatch, label, kind)
      button.addEventListener('click', async () => {
        try {
          await copyText(hex)
          setStatus(status, copy.schemeCopied)
        } catch {
          setStatus(status, copy.copyError, true)
        }
      })
      schemeSwatches.appendChild(button)
    })
  }

  function resetOutput(): void {
    selectedColor = null
    selectedCard.classList.remove('show')
    selectedSwatch.style.removeProperty('--imagecolors-swatch')
    hexOutput.textContent = ''
    rgbOutput.textContent = ''
    hslOutput.textContent = ''
    palette.replaceChildren()
    paletteColors = []
    paletteSection.hidden = true
    harmony.hidden = true
    schemeSwatches.replaceChildren()
    achromaticNote.hidden = true
  }

  function schedulePreview(): void {
    window.cancelAnimationFrame(previewRequest)
    previewRequest = window.requestAnimationFrame(drawPreview)
  }

  function drawPreview(): void {
    if (!source || controls.hidden || destroyed) return
    const availableWidth = previewFrame.clientWidth
    if (availableWidth <= 0) return
    const aspect = source.width / source.height
    const maximumHeight = Math.max(180, Math.min(560, window.innerHeight * .58))
    let cssWidth = availableWidth
    let cssHeight = cssWidth / aspect
    if (cssHeight > maximumHeight) {
      cssHeight = maximumHeight
      cssWidth = cssHeight * aspect
    }
    cssWidth = Math.max(1, Math.round(cssWidth))
    cssHeight = Math.max(1, Math.round(cssHeight))
    const ratio = safePixelRatio(cssWidth, cssHeight)
    preview.style.setProperty('--imagecolors-preview-width', `${cssWidth}px`)
    preview.style.setProperty('--imagecolors-preview-height', `${cssHeight}px`)
    preview.width = Math.max(1, Math.round(cssWidth * ratio))
    preview.height = Math.max(1, Math.round(cssHeight * ratio))
    const drawing = preview.getContext('2d')
    if (!drawing) return
    drawing.fillStyle = '#fff'
    drawing.fillRect(0, 0, preview.width, preview.height)
    drawing.imageSmoothingEnabled = true
    drawing.imageSmoothingQuality = 'high'
    drawing.drawImage(source.source, 0, 0, source.width, source.height, 0, 0, preview.width, preview.height)
  }

  return () => {
    destroyed = true
    loadOperation += 1
    window.cancelAnimationFrame(previewRequest)
    window.removeEventListener('resize', schedulePreview)
    resizeObserver?.disconnect()
    source?.dispose()
    source = null
    releaseCanvas(preview)
    releaseCanvas(sampleCanvas)
  }
}

function safePixelRatio(width: number, height: number): number {
  const deviceRatio = Math.max(1, window.devicePixelRatio || 1)
  const edgeRatio = Math.min(MAX_CANVAS_EDGE / width, MAX_CANVAS_EDGE / height)
  const areaRatio = Math.sqrt(MAX_CANVAS_PIXELS / (width * height))
  return Math.max(1, Math.min(deviceRatio, edgeRatio, areaRatio))
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(1 - Number.EPSILON, value))
}

async function copyText(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value)
      return
    } catch {}
  }
  const field = document.createElement('textarea')
  field.className = 'clipboard-proxy'
  field.value = value
  field.setAttribute('readonly', '')
  document.body.appendChild(field)
  let copied = false
  try {
    field.focus()
    field.select()
    copied = document.execCommand('copy')
  } finally {
    field.remove()
  }
  if (!copied) throw new Error('Copy failed.')
}

function relativeLuminance(color: RgbColor): number {
  const channel = (value: number): number => {
    const s = Math.max(0, Math.min(255, value)) / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b)
}

export function wcagContrastRatio(a: RgbColor, b: RgbColor): number {
  const l1 = relativeLuminance(a)
  const l2 = relativeLuminance(b)
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}

function formatWcagSummary(ratio: number, english: boolean): string {
  const rounded = ratio.toFixed(2)
  const aaNormal = ratio >= 4.5 ? 'AA ✓' : 'AA ✗'
  const aaLarge = ratio >= 3 ? (english ? 'AA Large ✓' : 'AA Groß ✓') : (english ? 'AA Large ✗' : 'AA Groß ✗')
  const aaa = ratio >= 7 ? 'AAA ✓' : 'AAA ✗'
  return `${rounded}:1 · ${aaNormal} · ${aaLarge} · ${aaa}`
}

function parseHexRgb(hex: string): RgbColor {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!match) return { r: 255, g: 255, b: 255 }
  const int = Number.parseInt(match[1], 16)
  return { r: (int >> 16) & 255, g: (int >> 8) & 255, b: int & 255 }
}
