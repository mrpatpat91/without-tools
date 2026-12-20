import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import {
  checkWcagContrast,
  formatColor,
  generateTailwindScale,
  parseColor,
  scaleToCssVars,
  scaleToTailwindJson,
  type ShadeStep,
} from '../utils/color-convert'

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    colorInput: 'Color (HEX, RGB, HSL, or OKLCH)',
    picker: 'Color picker',
    conversions: 'Color conversions',
    copy: 'Copy',
    copied: (label: string) => `${label} copied.`,
    copyError: 'Could not copy to clipboard.',
    invalidColor: 'Could not parse color. Try #3b82f6, rgb(59, 130, 246), hsl(217, 91%, 60%), or oklch(62.3% 0.214 259.8).',
    paletteHeading: '11-step Tailwind OKLCH palette (50–950)',
    copyCss: 'Copy CSS variables',
    copyTw: 'Copy Tailwind JSON',
    wcagHeading: 'WCAG 2.1 Contrast Checker',
    fgLabel: 'Foreground',
    bgLabel: 'Background',
    swap: 'Swap colors',
    ratio: 'Contrast ratio',
    normalText: 'Normal text (AA 4.5 / AAA 7.0)',
    largeText: 'Large text (AA 3.0 / AAA 4.5)',
    uiComp: 'UI components (AA 3.0)',
    pass: 'PASS',
    fail: 'FAIL',
    sample: 'The quick brown fox jumps over the lazy dog.',
    note: '100% local in this browser. OKLCH perceptual scale & WCAG 2.1 contrast math.',
  } : {
    colorInput: 'Farbe (HEX, RGB, HSL oder OKLCH)',
    picker: 'Farbwähler',
    conversions: 'Farbkonvertierungen',
    copy: 'Kopieren',
    copied: (label: string) => `${label} kopiert.`,
    copyError: 'Kopieren in die Zwischenablage fehlgeschlagen.',
    invalidColor: 'Farbe nicht erkannt. Beispiel: #3b82f6, rgb(59, 130, 246), hsl(217, 91%, 60%) oder oklch(62.3% 0.214 259.8).',
    paletteHeading: '11-stufige Tailwind-OKLCH-Palette (50–950)',
    copyCss: 'CSS-Variablen kopieren',
    copyTw: 'Tailwind-JSON kopieren',
    wcagHeading: 'WCAG 2.1 Kontrastprüfer',
    fgLabel: 'Vordergrund',
    bgLabel: 'Hintergrund',
    swap: 'Farben tauschen',
    ratio: 'Kontrastverhältnis',
    normalText: 'Normaler Text (AA 4,5 / AAA 7,0)',
    largeText: 'Großer Text (AA 3,0 / AAA 4,5)',
    uiComp: 'UI-Elemente (AA 3,0)',
    pass: 'BESTANDEN',
    fail: 'NICHT BESTANDEN',
    sample: 'Zwölf Boxkämpfer jagen Viktor quer über den großen Sylter Deich.',
    note: '100 % lokal in diesem Browser. OKLCH-Farbskala & WCAG-2.1-Kontrastberechnung.',
  }

  setTrustedMarkup(root, `
    <div class="row">
      <label class="lbl" for="cc-input">${copy.colorInput}</label>
      <input id="cc-input" type="text" value="#3b82f6" spellcheck="false" autocomplete="off">
      <label class="lbl" for="cc-picker">${copy.picker}</label>
      <input id="cc-picker" type="color" value="#3b82f6">
    </div>
    <p class="license-note">${copy.note}</p>
    <div class="status" id="cc-status" role="status"></div>
    <div class="result" id="cc-result" aria-live="polite">
      <p class="fl">${copy.conversions}</p>
      <div id="cc-formats">
        <div class="kv"><b>HEX</b><span id="cc-hex">#3b82f6</span><button class="btn ghost small" type="button" data-copy="hex">${copy.copy}</button></div>
        <div class="kv"><b>RGB</b><span id="cc-rgb"></span><button class="btn ghost small" type="button" data-copy="rgb">${copy.copy}</button></div>
        <div class="kv"><b>HSL</b><span id="cc-hsl"></span><button class="btn ghost small" type="button" data-copy="hsl">${copy.copy}</button></div>
        <div class="kv"><b>OKLCH</b><span id="cc-oklch"></span><button class="btn ghost small" type="button" data-copy="oklch">${copy.copy}</button></div>
      </div>

      <p class="fl">${copy.paletteHeading}</p>
      <div id="cc-palette"></div>
      <div class="btn-row">
        <button class="btn ghost" id="cc-copy-css" type="button">${copy.copyCss}</button>
        <button class="btn ghost" id="cc-copy-tw" type="button">${copy.copyTw}</button>
      </div>

      <p class="fl">${copy.wcagHeading}</p>
      <div class="row">
        <label class="lbl" for="cc-fg">${copy.fgLabel}</label>
        <input id="cc-fg" type="color" value="#111827">
        <input id="cc-fg-text" type="text" value="#111827" spellcheck="false">
        <label class="lbl" for="cc-bg">${copy.bgLabel}</label>
        <input id="cc-bg" type="color" value="#ffffff">
        <input id="cc-bg-text" type="text" value="#ffffff" spellcheck="false">
        <button class="btn ghost small" id="cc-swap" type="button">${copy.swap}</button>
      </div>
      <div id="cc-wcag-preview">${copy.sample}</div>
      <div id="cc-wcag-badges">
        <div class="kv"><b>${copy.ratio}</b><span id="cc-wcag-ratio">—</span></div>
        <div class="kv"><b>${copy.normalText}</b><span id="cc-wcag-normal">—</span></div>
        <div class="kv"><b>${copy.largeText}</b><span id="cc-wcag-large">—</span></div>
        <div class="kv"><b>${copy.uiComp}</b><span id="cc-wcag-ui">—</span></div>
      </div>
    </div>
  `)

  const input = required<HTMLInputElement>(root, '#cc-input')
  const picker = required<HTMLInputElement>(root, '#cc-picker')
  const status = required<HTMLElement>(root, '#cc-status')
  const result = required<HTMLElement>(root, '#cc-result')
  const hexEl = required<HTMLElement>(root, '#cc-hex')
  const rgbEl = required<HTMLElement>(root, '#cc-rgb')
  const hslEl = required<HTMLElement>(root, '#cc-hsl')
  const oklchEl = required<HTMLElement>(root, '#cc-oklch')
  const paletteEl = required<HTMLElement>(root, '#cc-palette')
  const copyCssBtn = required<HTMLButtonElement>(root, '#cc-copy-css')
  const copyTwBtn = required<HTMLButtonElement>(root, '#cc-copy-tw')
  const fgPicker = required<HTMLInputElement>(root, '#cc-fg')
  const fgText = required<HTMLInputElement>(root, '#cc-fg-text')
  const bgPicker = required<HTMLInputElement>(root, '#cc-bg')
  const bgText = required<HTMLInputElement>(root, '#cc-bg-text')
  const swapBtn = required<HTMLButtonElement>(root, '#cc-swap')
  const wcagPreview = required<HTMLElement>(root, '#cc-wcag-preview')
  const wcagRatio = required<HTMLElement>(root, '#cc-wcag-ratio')
  const wcagNormal = required<HTMLElement>(root, '#cc-wcag-normal')
  const wcagLarge = required<HTMLElement>(root, '#cc-wcag-large')
  const wcagUi = required<HTMLElement>(root, '#cc-wcag-ui')

  let currentScale: ShadeStep[] = []
  let currentValues: Record<string, string> = {}

  async function copyText(text: string, label: string): Promise<void> {
    try {
      if (window.isSecureContext && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
        setStatus(status, copy.copied(label))
      } else {
        throw new Error('Clipboard unavailable')
      }
    } catch {
      setStatus(status, copy.copyError, true)
    }
  }

  function renderColor(): void {
    const rgb = parseColor(input.value)
    if (!rgb) {
      setStatus(status, copy.invalidColor, true)
      result.classList.remove('show')
      delete result.dataset.resultReady
      return
    }

    setStatus(status, '')
    const fmt = formatColor(rgb)
    picker.value = fmt.hex
    hexEl.textContent = fmt.hex
    rgbEl.textContent = fmt.rgbString
    hslEl.textContent = fmt.hslString
    oklchEl.textContent = fmt.oklchString
    currentValues = {
      hex: fmt.hex,
      rgb: fmt.rgbString,
      hsl: fmt.hslString,
      oklch: fmt.oklchString,
    }

    currentScale = generateTailwindScale(rgb)
    const frag = document.createDocumentFragment()
    for (const shade of currentScale) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'btn ghost small'
      btn.textContent = `${shade.step} · ${shade.hex}`
      btn.style.backgroundColor = shade.hex
      const darkText = { r: 17, g: 24, b: 39 }
      const lightText = { r: 255, g: 255, b: 255 }
      const shadeRgb = parseColor(shade.hex)
      if (shadeRgb) {
        const onDark = checkWcagContrast(darkText, shadeRgb).ratio
        const onLight = checkWcagContrast(lightText, shadeRgb).ratio
        btn.style.color = onLight >= onDark ? '#ffffff' : '#111827'
      } else {
        btn.style.color = shade.step >= 500 ? '#ffffff' : '#111827'
      }
      btn.addEventListener('click', () => {
        void copyText(shade.hex, `${shade.step} (${shade.hex})`)
      })
      frag.appendChild(btn)
    }
    paletteEl.replaceChildren(frag)

    result.classList.add('show')
    result.dataset.resultReady = 'true'
  }

  function renderWcag(): void {
    const fg = parseColor(fgText.value)
    const bg = parseColor(bgText.value)
    if (!fg || !bg) {
      wcagRatio.textContent = '—'
      wcagNormal.textContent = '—'
      wcagLarge.textContent = '—'
      wcagUi.textContent = '—'
      setStatus(status, copy.invalidColor, true)
      return
    }
    setStatus(status, '')
    const fgHex = formatColor(fg).hex
    const bgHex = formatColor(bg).hex
    fgPicker.value = fgHex
    bgPicker.value = bgHex

    wcagPreview.style.color = fgHex
    wcagPreview.style.backgroundColor = bgHex
    wcagPreview.style.padding = '12px'
    wcagPreview.style.borderRadius = '8px'

    const res = checkWcagContrast(fg, bg)
    wcagRatio.textContent = `${res.ratio}:1`
    wcagNormal.textContent = `AA ${res.aaNormal ? copy.pass : copy.fail} · AAA ${res.aaaNormal ? copy.pass : copy.fail}`
    wcagLarge.textContent = `AA ${res.aaLarge ? copy.pass : copy.fail} · AAA ${res.aaaLarge ? copy.pass : copy.fail}`
    wcagUi.textContent = `AA ${res.aaUi ? copy.pass : copy.fail}`
  }

  input.addEventListener('input', renderColor)
  picker.addEventListener('input', () => {
    input.value = picker.value
    renderColor()
  })

  root.querySelectorAll<HTMLButtonElement>('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.copy ?? ''
      const val = currentValues[key]
      if (val) void copyText(val, key.toUpperCase())
    })
  })

  copyCssBtn.addEventListener('click', () => {
    if (currentScale.length) void copyText(scaleToCssVars(currentScale), 'CSS')
  })

  copyTwBtn.addEventListener('click', () => {
    if (currentScale.length) void copyText(scaleToTailwindJson(currentScale), 'Tailwind JSON')
  })

  fgPicker.addEventListener('input', () => { fgText.value = fgPicker.value; renderWcag() })
  bgPicker.addEventListener('input', () => { bgText.value = bgPicker.value; renderWcag() })
  fgText.addEventListener('input', renderWcag)
  bgText.addEventListener('input', renderWcag)
  swapBtn.addEventListener('click', () => {
    const tmp = fgText.value
    fgText.value = bgText.value
    bgText.value = tmp
    renderWcag()
  })

  renderColor()
  renderWcag()

  return () => {
    paletteEl.replaceChildren()
  }
}

export default { mount }
