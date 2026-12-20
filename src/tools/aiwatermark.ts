import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResultDownloads, createResultDownload } from '../utils/files'
import {
  SAMPLE_CLAUDE_TEXT_DE,
  SAMPLE_CLAUDE_TEXT_EN,
  analyzeImagePixels,
  computeNgramDisruption,
  createSyntheticC2paSamplePng,
  createSyntheticC2paSampleSvg,
  getHighlightedTokens,
  perturbTokenChain,
  renderForensicView,
  runLocalAiRewrite,
  scanFileProvenance,
  scrubPixelWatermarks,
  stripFileProvenance,
  stripPdfProvenance,
  stripSvgProvenance,
  type CadenceBadge,
  type DisruptionStatus,
  type FileCleanMode,
  type ForensicViewMode,
  type PerturbIntensity,
  type PerturbResult,
  type PixelForensicsResult,
  type ProvenanceScanResult,
  type StylometryAudit,
} from '../utils/ai-watermark'

async function decodeBytesToImageData(bytes: Uint8Array, mime: string): Promise<ImageData | null> {
  const blob = new Blob([new Uint8Array(bytes)], { type: mime })
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob)
      try {
        const canvas = document.createElement('canvas')
        canvas.width = bitmap.width
        canvas.height = bitmap.height
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) return null
        ctx.drawImage(bitmap, 0, 0)
        return ctx.getImageData(0, 0, canvas.width, canvas.height)
      } finally {
        bitmap.close()
      }
    } catch {
      // Fall through to HTMLImageElement decoding
    }
  }

  const url = URL.createObjectURL(blob)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('decode-failed'))
      el.src = url
    })
    const w = img.naturalWidth || img.width
    const h = img.naturalHeight || img.height
    if (!w || !h) return null
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(img, 0, 0)
    return ctx.getImageData(0, 0, w, h)
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
}

function encodeImageDataToBlob(
  imageData: ImageData,
  mime: string,
  quality?: number,
): Promise<Blob | null> {
  const canvas = document.createElement('canvas')
  canvas.width = imageData.width
  canvas.height = imageData.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return Promise.resolve(null)
  ctx.putImageData(imageData, 0, 0)
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mime, quality)
  })
}

function mimeForFormat(format: ProvenanceScanResult['format'], fileName: string): string {
  if (format === 'png') return 'image/png'
  if (format === 'jpeg') return 'image/jpeg'
  if (format === 'webp') return 'image/webp'
  if (format === 'svg') return 'image/svg+xml'
  if (format === 'pdf') return 'application/pdf'
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.avif')) return 'image/avif'
  if (lower.endsWith('.heic')) return 'image/heic'
  return 'application/octet-stream'
}

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    modeText: 'Text Watermark & Cadence Lab',
    modeFile: 'Image & PDF Watermark Killer',
    inputLabel: 'AI-generated or draft text',
    inputPlaceholder: 'Paste text to detect SneakyBits, U+202F spaces, homoglyphs, and break 4-gram token chains locally …',
    intensityLabel: 'Perturbation intensity',
    intSubtle: 'Subtle (clichés, hidden chars & em-dashes)',
    intBalanced: 'Balanced (recommended)',
    intDeep: 'Deep (max 4-gram disruption ≥60%)',
    runText: 'Break Token Chain Locally',
    nextSeed: 'New Variation',
    sampleText: 'Load Claude-style AI sample',
    clearText: 'Clear',
    note: '100% local in your browser. Zero uploads, zero cloud AI calls, zero tracking.',
    metricWords: 'Words / Sentences',
    metricBurst: 'Burstiness (CV)',
    metricEmDash: 'Em-dashes / 100w',
    metricCliches: 'AI Clichés',
    metricHidden: 'Hidden / Typo Marks',
    metricCadence: 'Stylometry',
    cadenceHigh: 'High AI Cadence',
    cadenceMixed: 'Mixed Cadence',
    cadenceHuman: 'Human-Varied',
    badgeZw: (n: number) => `Zero-Width / Bidi: ${n}`,
    badgeVs: (n: number) => `SneakyBits Variation Selectors: ${n}`,
    badgeTags: (n: number) => `Unicode Tag Block: ${n}`,
    badgeSpaces: (n: number) => `U+202F / GPT Spaces: ${n}`,
    badgeHomo: (n: number) => `Mixed Homoglyphs: ${n}`,
    disruptTitle: (n: number, pct: number, broken: number, total: number, status: string) =>
      `${n}-Gram Disruption: ${pct}% (${broken}/${total} windows broken — ${status})`,
    statusBroken: 'Broken',
    statusWeakened: 'Weakened',
    statusIntact: 'Intact',
    outputLabel: 'Rewritten text (live-editable — edits recalculate 4-gram disruption)',
    islandsLabel: 'Remaining Original 4-Gram Islands',
    islandsClean: '0 intact 4-gram chains remaining',
    copyBtn: 'Copy Text',
    downloadTxt: 'Download .txt',
    copied: 'Rewritten text copied to clipboard.',
    copyError: 'Could not copy rewritten text.',
    emptyText: 'Paste text or load the sample first.',
    dropFile: 'Drop or select an image, SVG, or PDF',
    dropHint: 'PNG · JPEG · WebP · SVG · AVIF · HEIC · PDF (C2PA, XMP, LSB & Vector Forensics — 100% local)',
    cleanModeLabel: 'Cleaning mode',
    modeDeepPixel: 'Deep Clean: Strip C2PA + Scrub Fragile Pixel/LSB & Light Chroma Noise',
    modeLossless: 'Lossless: Strip C2PA & Metadata Only (0 Pixel/Vector Change)',
    sampleFile: 'Load sample PNG with Anthropic C2PA + LSB',
    sampleSvg: 'Load sample SVG with Claude C2PA',
    engineAi: 'Engine: Chrome Built-in AI (local neural rewrite)',
    engineLocal: 'Engine: Deterministic 4-gram perturber (offline — Chrome AI unavailable)',
    honestyNote: 'Honesty note: No public tool can read Anthropic’s secret-key statistical text detector. This lab strips hidden Unicode traps, audits stylometry, and measures 4-gram overlap disruption directly.',
    shortOrCodeNote: 'Note: Very short text (<30 words) or structured code has little statistical wiggle room — detectors generally need longer prose for reliable confidence.',
    verdictFound: (parts: string[]) => `WATERMARK / PROVENANCE DETECTED — ${parts.join(' · ')}`,
    verdictClean: 'CLEAN — No C2PA, AI provenance, prompt leaks, or LSB anomalies found',
    sourcesLabel: 'Detected sources: ',
    xrayLabel: 'Forensic X-Ray Preview',
    xrayOrig: 'Original',
    xrayLsb: 'LSB Bit-Plane X-Ray',
    xrayResidual: 'High-Pass Residual X-Ray',
    pixelSuspicious: (reasons: string[]) => `Pixel Forensics Alert: ${reasons.join(' · ')}`,
    pixelClean: (dev: number) => `Pixel Forensics: Clean LSB bit-plane distribution (deviation ${dev.toFixed(3)})`,
    colChunk: 'Chunk / Segment',
    colBytes: 'Size',
    colDetail: 'Detail',
    snippetsLabel: 'Extracted provenance / prompt snippets',
    downloadCleanDeep: 'Download Deep-Cleaned Image',
    downloadCleanLossless: 'Download Clean Image (Lossless)',
    downloadCleanSvg: 'Download Clean SVG (Lossless)',
    downloadCleanPdf: 'Download Clean PDF (Lossless)',
    verifiedDeep: (psnr: number) =>
      `✓ Verified: 0 C2PA · 0 Prompt Leaks · LSB Randomized (PSNR ${psnr.toFixed(1)} dB)`,
    verifiedLossless: (bytes: number) =>
      `✓ Verified: 0 C2PA · 0 AI provenance chunks in cleaned output (${bytes} B stripped)`,
    verifiedSvg: (bytes: number) =>
      `✓ Verified: 0 C2PA · 0 AI metadata/comments in cleaned SVG (${bytes} B stripped — vector geometry untouched)`,
    verifiedPdf: (bytes: number) =>
      `✓ Verified: 0 C2PA · 0 AI Producer/XMP metadata in cleaned PDF (${bytes >= 0 ? `${bytes} B stripped` : 'rebuilt cleanly'})`,
    cannotStrip: 'Could not strip or re-encode this file locally (format may be unsupported by your browser). Use PNG, JPEG, WebP, SVG, or PDF for lossless stripping.',
    fileError: 'Could not read or process the selected file.',
    explainerTitle: 'How Multi-Layer AI Watermarks (Text 4-Grams, SneakyBits, C2PA SVG/PNG/JPG & LSB) Work',
    explainerBody:
      'Anthropic / Claude uses two layers (EU AI Act Art. 50, rolled out globally Aug 2026): (1) statistical token-bias watermarking in text (no invisible Unicode chars — no public tool without Anthropic’s secret key can detect it, only heavy structural rewriting weakens the n-gram chain), and (2) cryptographically signed C2PA Content Credentials inside SVG, PNG, and JPG files. This lab inspects and losslessly strips C2PA/XMP/RDF/comments across PNG, JPEG, WebP, SVG, and PDF, plus checks fragile LSB steganography on raster images (robust spectral/diffusion watermarks like SynthID-Image may survive high-PSNR re-encoding).',
  } : {
    modeText: 'Text-Wasserzeichen & Kadenz-Labor',
    modeFile: 'Bild- & PDF-Wasserzeichen-Killer',
    inputLabel: 'KI-generierter oder eigener Text',
    inputPlaceholder: 'Text einfügen, um SneakyBits, U+202F-Leerzeichen, Homoglyphen zu finden und 4-Gramm-Ketten lokal aufzubrechen …',
    intensityLabel: 'Eingriffsstärke',
    intSubtle: 'Dezent (Floskeln, unsichtbare Zeichen & Gedankenstriche)',
    intBalanced: 'Ausgewogen (empfohlen)',
    intDeep: 'Tief (maximale 4-Gramm-Brechung ≥60 %)',
    runText: 'Token-Kette lokal aufbrechen',
    nextSeed: 'Neue Variante',
    sampleText: 'Claude-ähnliches KI-Beispiel laden',
    clearText: 'Leeren',
    note: '100 % lokal im Browser. Kein Upload, keine Cloud-KI, keine Datenübertragung.',
    metricWords: 'Wörter / Sätze',
    metricBurst: 'Burstiness (CV)',
    metricEmDash: 'Gedankenstriche / 100W',
    metricCliches: 'KI-Floskeln',
    metricHidden: 'Unsichtbare / Typo-Zeichen',
    metricCadence: 'Stilometrie',
    cadenceHigh: 'Hohe KI-Kadenz',
    cadenceMixed: 'Gemischte Kadenz',
    cadenceHuman: 'Natürlich variabel',
    badgeZw: (n: number) => `Zero-Width / Bidi: ${n}`,
    badgeVs: (n: number) => `SneakyBits Variationsselektoren: ${n}`,
    badgeTags: (n: number) => `Unicode Tag-Block: ${n}`,
    badgeSpaces: (n: number) => `U+202F / GPT-Leerzeichen: ${n}`,
    badgeHomo: (n: number) => `Gemischte Homoglyphen: ${n}`,
    disruptTitle: (n: number, pct: number, broken: number, total: number, status: string) =>
      `${n}-Gramm-Brechung: ${pct} % (${broken}/${total} Fenster gebrochen — ${status})`,
    statusBroken: 'Gebrochen',
    statusWeakened: 'Geschwächt',
    statusIntact: 'Intakt',
    outputLabel: 'Überarbeiteter Text (live editierbar — Änderungen aktualisieren die 4-Gramm-Brechung)',
    islandsLabel: 'Verbleibende Original-4-Gramm-Inseln',
    islandsClean: '0 intakte 4-Gramm-Ketten übrig',
    copyBtn: 'Text kopieren',
    downloadTxt: 'Als .txt laden',
    copied: 'Text in die Zwischenablage kopiert.',
    copyError: 'Text konnte nicht kopiert werden.',
    emptyText: 'Bitte zuerst Text einfügen oder das Beispiel laden.',
    dropFile: 'Bild, SVG oder PDF ablegen oder auswählen',
    dropHint: 'PNG · JPEG · WebP · SVG · AVIF · HEIC · PDF (C2PA, XMP, LSB & Vektor-Forensik — 100 % lokal)',
    cleanModeLabel: 'Bereinigungsmodus',
    modeDeepPixel: 'Tiefenreinigung: C2PA + fragile Pixel-/LSB-Spuren & leichtes Chroma-Rauschen bereinigen',
    modeLossless: 'Verlustfrei: Nur C2PA & Metadaten entfernen (0 Pixel-/Vektoränderung)',
    sampleFile: 'Beispiel-PNG mit Anthropic-C2PA + LSB laden',
    sampleSvg: 'Beispiel-SVG mit Claude-C2PA laden',
    engineAi: 'Engine: Chrome Built-in AI (lokale neuronale Umformulierung)',
    engineLocal: 'Engine: Deterministischer 4-Gramm-Perturber (offline — Chrome AI nicht verfügbar)',
    honestyNote: 'Ehrlicher Hinweis: Kein öffentliches Tool kann Anthropics geheimen statistischen Text-Detektor lesen. Dieses Labor entfernt unsichtbare Unicode-Fallen, prüft Stilometrie und misst direkt die 4-Gramm-Brechung.',
    shortOrCodeNote: 'Hinweis: Sehr kurzer Text (<30 Wörter) oder Code hat kaum statistischen Spielraum — Detektoren benötigen meist längere Prosa.',
    verdictFound: (parts: string[]) => `WASSERZEICHEN / HERKUNFT ERKANNT — ${parts.join(' · ')}`,
    verdictClean: 'SAUBER — Keine C2PA-Daten, KI-Herkunft, Prompt-Leaks oder LSB-Anomalien gefunden',
    sourcesLabel: 'Erkannte Quellen: ',
    xrayLabel: 'Forensik-Röntgen-Vorschau',
    xrayOrig: 'Original',
    xrayLsb: 'LSB-Bitebenen-Röntgen',
    xrayResidual: 'Hochpass-Residuen-Röntgen',
    pixelSuspicious: (reasons: string[]) => `Pixel-Forensik-Warnung: ${reasons.join(' · ')}`,
    pixelClean: (dev: number) => `Pixel-Forensik: Unauffällige LSB-Verteilung (Abweichung ${dev.toFixed(3)})`,
    colChunk: 'Chunk / Segment',
    colBytes: 'Größe',
    colDetail: 'Detail',
    snippetsLabel: 'Extrahierte Herkunfts- / Prompt-Auszüge',
    downloadCleanDeep: 'Tiefengereinigtes Bild laden',
    downloadCleanLossless: 'Bereinigtes Bild laden (verlustfrei)',
    downloadCleanSvg: 'Bereinigtes SVG laden (verlustfrei)',
    downloadCleanPdf: 'Bereinigtes PDF laden (verlustfrei)',
    verifiedDeep: (psnr: number) =>
      `✓ Geprüft: 0 C2PA · 0 Prompt-Leaks · LSB randomisiert (PSNR ${psnr.toFixed(1)} dB)`,
    verifiedLossless: (bytes: number) =>
      `✓ Geprüft: 0 C2PA · 0 KI-Herkunfts-Chunks in der bereinigten Datei (${bytes} B entfernt)`,
    verifiedSvg: (bytes: number) =>
      `✓ Geprüft: 0 C2PA · 0 KI-Metadaten/Kommentare im bereinigten SVG (${bytes} B entfernt — Vektorpfade unverändert)`,
    verifiedPdf: (bytes: number) =>
      `✓ Geprüft: 0 C2PA · 0 KI-Producer/XMP-Metadaten im bereinigten PDF (${bytes >= 0 ? `${bytes} B entfernt` : 'sauber neu aufgebaut'})`,
    cannotStrip: 'Die Datei konnte lokal weder verlustfrei bereinigt noch neu kodiert werden (Format im Browser ggf. nicht unterstützt). Für verlustfreies Entfernen PNG, JPEG, WebP, SVG oder PDF nutzen.',
    fileError: 'Die gewählte Datei konnte nicht gelesen oder verarbeitet werden.',
    explainerTitle: 'Wie mehrschichtige KI-Wasserzeichen (4-Gramme, SneakyBits, C2PA SVG/PNG/JPG & LSB) funktionieren',
    explainerBody:
      'Anthropic / Claude nutzt zwei Schichten (EU AI Act Art. 50, weltweit seit Aug. 2026): (1) statistische Token-Bias-Wasserzeichen im Text (keine unsichtbaren Unicode-Zeichen — ohne Anthropics geheimen Schlüssel kann kein öffentliches Tool sie direkt erkennen, nur strukturelle Umformulierung schwächt die n-Gramm-Kette), und (2) kryptografisch signierte C2PA Content Credentials in SVG-, PNG- und JPG-Dateien. Dieses Labor prüft und entfernt C2PA/XMP/RDF/Kommentare verlustfrei in PNG, JPEG, WebP, SVG und PDF plus fragile LSB-Steganografie auf Rasterbildern (robuste spektrale/Diffusions-Wasserzeichen wie SynthID-Image können hohe PSNR-Werte überstehen).',
  }

  setTrustedMarkup(root, `
    <div class="btn-row awm-mode-bar" role="tablist">
      <button class="btn primary" id="awm-mode-text" type="button" role="tab" aria-selected="true">${copy.modeText}</button>
      <button class="btn ghost" id="awm-mode-file" type="button" role="tab" aria-selected="false">${copy.modeFile}</button>
    </div>

    <div id="awm-panel-text">
      <div class="frow">
        <label class="fl" for="awm-text-input">${copy.inputLabel}</label>
        <textarea id="awm-text-input" rows="7" placeholder="${copy.inputPlaceholder}" spellcheck="false"></textarea>
      </div>
      <div class="row">
        <label class="lbl" for="awm-intensity">${copy.intensityLabel}</label>
        <select id="awm-intensity">
          <option value="subtle">${copy.intSubtle}</option>
          <option value="balanced" selected>${copy.intBalanced}</option>
          <option value="deep">${copy.intDeep}</option>
        </select>
      </div>
      <div class="btn-row">
        <button class="btn primary" id="awm-run-text" type="button">${copy.runText}</button>
        <button class="btn ghost" id="awm-next-seed" type="button">${copy.nextSeed}</button>
        <button class="btn ghost small" id="awm-sample-text" type="button">${copy.sampleText}</button>
        <button class="btn ghost small" id="awm-clear-text" type="button">${copy.clearText}</button>
      </div>
      <div class="status" id="awm-text-status" role="status"></div>
      <div class="result" id="awm-text-result" aria-live="polite" hidden>
        <div class="status" id="awm-engine-status"></div>
        <div class="awm-metrics" id="awm-metrics"></div>
        <div class="awm-badges" id="awm-text-badges" hidden></div>
        <div class="awm-disrupt-box">
          <div class="status" id="awm-disrupt-label"></div>
          <progress class="awm-progress" id="awm-disrupt-bar" max="100" value="0"></progress>
        </div>
        <div class="frow">
          <label class="fl" for="awm-text-output">${copy.outputLabel}</label>
          <textarea id="awm-text-output" rows="7" spellcheck="false"></textarea>
        </div>
        <div class="awm-islands-box">
          <div class="fl">${copy.islandsLabel}</div>
          <div class="awm-islands" id="awm-islands"></div>
        </div>
        <div class="btn-row">
          <button class="btn primary" id="awm-copy-text" type="button">${copy.copyBtn}</button>
          <div class="btn-row" id="awm-text-download-slot"></div>
        </div>
      </div>
    </div>

    <div id="awm-panel-file" hidden>
      <label class="drop" for="awm-file-input"><b>${copy.dropFile}</b>${copy.dropHint}</label>
      <input class="visually-hidden" id="awm-file-input" type="file" accept=".png,.jpg,.jpeg,.webp,.svg,.avif,.heic,.pdf,image/*,image/svg+xml,application/pdf">
      <div class="row">
        <label class="lbl" for="awm-file-clean-mode">${copy.cleanModeLabel}</label>
        <select id="awm-file-clean-mode">
          <option value="deep-pixel" selected>${copy.modeDeepPixel}</option>
          <option value="lossless">${copy.modeLossless}</option>
        </select>
      </div>
      <div class="btn-row">
        <button class="btn ghost small" id="awm-sample-file" type="button">${copy.sampleFile}</button>
        <button class="btn ghost small" id="awm-sample-svg" type="button">${copy.sampleSvg}</button>
      </div>
      <div class="status" id="awm-file-status" role="status"></div>
      <div class="result" id="awm-file-result" aria-live="polite" hidden>
        <div class="status" id="awm-file-verdict"></div>
        <div class="status" id="awm-file-sources" hidden></div>
        <div class="awm-xray-wrap" id="awm-xray-wrap" hidden>
          <div class="fl">${copy.xrayLabel}</div>
          <div class="btn-row awm-xray-bar" role="tablist">
            <button class="btn primary small" id="awm-xray-orig" type="button" role="tab" aria-selected="true">${copy.xrayOrig}</button>
            <button class="btn ghost small" id="awm-xray-lsb" type="button" role="tab" aria-selected="false">${copy.xrayLsb}</button>
            <button class="btn ghost small" id="awm-xray-residual" type="button" role="tab" aria-selected="false">${copy.xrayResidual}</button>
          </div>
          <canvas id="awm-xray-canvas" class="awm-xray-canvas"></canvas>
          <div class="status" id="awm-pixel-status"></div>
        </div>
        <div class="table-wrap" id="awm-chunk-wrap" hidden>
          <table class="data-table">
            <thead>
              <tr>
                <th>${copy.colChunk}</th>
                <th>${copy.colBytes}</th>
                <th>${copy.colDetail}</th>
              </tr>
            </thead>
            <tbody id="awm-chunk-tbody"></tbody>
          </table>
        </div>
        <div class="frow" id="awm-snippets-wrap" hidden>
          <label class="fl" for="awm-snippets">${copy.snippetsLabel}</label>
          <textarea id="awm-snippets" rows="4" readonly spellcheck="false"></textarea>
        </div>
        <div class="btn-row" id="awm-clean-download-slot"></div>
        <div class="status awm-verify-ok" id="awm-verify-badge" hidden></div>
      </div>
    </div>

    <p class="license-note">${copy.note}</p>
    <details class="awm-explainer">
      <summary>${copy.explainerTitle}</summary>
      <p>${copy.explainerBody}</p>
    </details>
  `)

  const modeTextBtn = required<HTMLButtonElement>(root, '#awm-mode-text')
  const modeFileBtn = required<HTMLButtonElement>(root, '#awm-mode-file')
  const panelText = required<HTMLDivElement>(root, '#awm-panel-text')
  const panelFile = required<HTMLDivElement>(root, '#awm-panel-file')

  const textInput = required<HTMLTextAreaElement>(root, '#awm-text-input')
  const intensitySelect = required<HTMLSelectElement>(root, '#awm-intensity')
  const runTextBtn = required<HTMLButtonElement>(root, '#awm-run-text')
  const nextSeedBtn = required<HTMLButtonElement>(root, '#awm-next-seed')
  const sampleTextBtn = required<HTMLButtonElement>(root, '#awm-sample-text')
  const clearTextBtn = required<HTMLButtonElement>(root, '#awm-clear-text')
  const textStatus = required<HTMLDivElement>(root, '#awm-text-status')
  const textResult = required<HTMLDivElement>(root, '#awm-text-result')
  const engineStatusEl = required<HTMLDivElement>(root, '#awm-engine-status')
  const metricsEl = required<HTMLDivElement>(root, '#awm-metrics')
  const textBadgesEl = required<HTMLDivElement>(root, '#awm-text-badges')
  const disruptLabel = required<HTMLDivElement>(root, '#awm-disrupt-label')
  const disruptBar = required<HTMLProgressElement>(root, '#awm-disrupt-bar')
  const textOutput = required<HTMLTextAreaElement>(root, '#awm-text-output')
  const islandsEl = required<HTMLDivElement>(root, '#awm-islands')
  const copyTextBtn = required<HTMLButtonElement>(root, '#awm-copy-text')
  const textDownloadSlot = required<HTMLDivElement>(root, '#awm-text-download-slot')

  const fileInput = required<HTMLInputElement>(root, '#awm-file-input')
  const cleanModeSelect = required<HTMLSelectElement>(root, '#awm-file-clean-mode')
  const sampleFileBtn = required<HTMLButtonElement>(root, '#awm-sample-file')
  const sampleSvgBtn = required<HTMLButtonElement>(root, '#awm-sample-svg')
  const fileStatus = required<HTMLDivElement>(root, '#awm-file-status')
  const fileResult = required<HTMLDivElement>(root, '#awm-file-result')
  const fileVerdict = required<HTMLDivElement>(root, '#awm-file-verdict')
  const fileSources = required<HTMLDivElement>(root, '#awm-file-sources')
  const xrayWrap = required<HTMLDivElement>(root, '#awm-xray-wrap')
  const xrayOrigBtn = required<HTMLButtonElement>(root, '#awm-xray-orig')
  const xrayLsbBtn = required<HTMLButtonElement>(root, '#awm-xray-lsb')
  const xrayResidualBtn = required<HTMLButtonElement>(root, '#awm-xray-residual')
  const xrayCanvas = required<HTMLCanvasElement>(root, '#awm-xray-canvas')
  const pixelStatus = required<HTMLDivElement>(root, '#awm-pixel-status')
  const chunkWrap = required<HTMLDivElement>(root, '#awm-chunk-wrap')
  const chunkTbody = required<HTMLTableSectionElement>(root, '#awm-chunk-tbody')
  const snippetsWrap = required<HTMLDivElement>(root, '#awm-snippets-wrap')
  const snippetsArea = required<HTMLTextAreaElement>(root, '#awm-snippets')
  const cleanDownloadSlot = required<HTMLDivElement>(root, '#awm-clean-download-slot')
  const verifyBadge = required<HTMLDivElement>(root, '#awm-verify-badge')

  let disposed = false
  let seed = 1
  let activeController: AbortController | null = null
  let fileRunSeq = 0
  let currentFileBytes: Uint8Array | null = null
  let currentFileName = ''
  let currentImageData: ImageData | null = null
  let currentXrayMode: ForensicViewMode = 'original'

  function setMode(mode: 'text' | 'file'): void {
    const isText = mode === 'text'
    panelText.hidden = !isText
    panelFile.hidden = isText
    modeTextBtn.className = isText ? 'btn primary' : 'btn ghost'
    modeFileBtn.className = isText ? 'btn ghost' : 'btn primary'
    modeTextBtn.setAttribute('aria-selected', String(isText))
    modeFileBtn.setAttribute('aria-selected', String(!isText))
  }

  function cadenceLabel(badge: CadenceBadge): string {
    if (badge === 'high-ai-cadence') return copy.cadenceHigh
    if (badge === 'mixed-cadence') return copy.cadenceMixed
    return copy.cadenceHuman
  }

  function statusLabel(status: DisruptionStatus): string {
    if (status === 'broken') return copy.statusBroken
    if (status === 'weakened') return copy.statusWeakened
    return copy.statusIntact
  }

  function renderMetricCard(label: string, value: string): HTMLDivElement {
    const card = document.createElement('div')
    card.className = 'awm-metric-card'
    const dt = document.createElement('span')
    dt.className = 'awm-metric-label'
    dt.textContent = label
    const dd = document.createElement('strong')
    dd.className = 'awm-metric-value'
    dd.textContent = value
    card.append(dt, dd)
    return card
  }

  function renderWatermarkBadges(a: StylometryAudit): void {
    const badges: HTMLSpanElement[] = []
    const addBadge = (text: string, variant: string) => {
      const span = document.createElement('span')
      span.className = `uc-mark ${variant}`
      span.textContent = text
      badges.push(span)
    }
    if (a.variationSelectorCount > 0) {
      addBadge(copy.badgeVs(a.variationSelectorCount), 'uc-mark--invisible')
    }
    if (a.tagBlockCount > 0) {
      addBadge(copy.badgeTags(a.tagBlockCount), 'uc-mark--invisible')
    }
    if (a.zeroWidthCount > 0) {
      addBadge(copy.badgeZw(a.zeroWidthCount), 'uc-mark--bidi')
    }
    if (a.unusualSpaceCount > 0) {
      addBadge(copy.badgeSpaces(a.unusualSpaceCount), 'uc-mark--space')
    }
    if (a.homoglyphCount > 0) {
      addBadge(copy.badgeHomo(a.homoglyphCount), 'uc-mark--typography')
    }

    if (badges.length > 0) {
      textBadgesEl.replaceChildren(...badges)
      textBadgesEl.hidden = false
    } else {
      textBadgesEl.replaceChildren()
      textBadgesEl.hidden = true
    }
  }

  function renderIslandsInspector(original: string, rewritten: string): void {
    const segments = getHighlightedTokens(original, rewritten, 4)
    const hasIntact = segments.some((s) => s.intactWindow)
    if (!hasIntact) {
      const pill = document.createElement('span')
      pill.className = 'awm-island-clean'
      pill.textContent = copy.islandsClean
      islandsEl.replaceChildren(pill)
      return
    }

    const frag = document.createDocumentFragment()
    for (const seg of segments) {
      if (seg.intactWindow) {
        const mark = document.createElement('mark')
        mark.className = 'uc-mark uc-mark--typography awm-island-mark'
        mark.textContent = seg.text
        frag.appendChild(mark)
      } else {
        frag.appendChild(document.createTextNode(seg.text))
      }
    }
    islandsEl.replaceChildren(frag)
  }

  function updateDisruptionUI(original: string, rewritten: string): void {
    const d = computeNgramDisruption(original, rewritten, 4)
    disruptBar.value = d.disruptedPercent
    disruptBar.dataset.status = d.status
    setStatus(
      disruptLabel,
      copy.disruptTitle(d.n, d.disruptedPercent, d.brokenNgrams, d.totalNgrams, statusLabel(d.status)),
    )
    renderIslandsInspector(original, rewritten)
    clearResultDownloads(textDownloadSlot)
    const blob = new Blob([rewritten], { type: 'text/plain;charset=utf-8' })
    textDownloadSlot.replaceChildren(
      createResultDownload(textDownloadSlot, blob, 'cleaned-text.txt', {
        className: 'btn ghost',
        label: copy.downloadTxt,
      }),
    )
  }

  function renderTextResult(original: string, res: PerturbResult): void {
    const a = res.beforeAudit
    const totalHiddenAndTypo = a.hiddenUnicodeCount + a.unusualSpaceCount + a.homoglyphCount
    metricsEl.replaceChildren(
      renderMetricCard(copy.metricWords, `${a.wordCount} / ${a.sentenceCount}`),
      renderMetricCard(copy.metricBurst, a.burstinessCV.toFixed(2)),
      renderMetricCard(copy.metricEmDash, `${a.emDashPer100Words}`),
      renderMetricCard(copy.metricCliches, String(a.clicheMatches.length)),
      renderMetricCard(copy.metricHidden, String(totalHiddenAndTypo)),
      renderMetricCard(copy.metricCadence, cadenceLabel(a.badge)),
    )
    renderWatermarkBadges(a)
    const looksLikeCode = /[{}();=>]{4,}|^\s*(?:import|export|const|let|function|def|class)\b/m.test(original)
    const engineMsg = res.engine === 'chrome-builtin-ai' ? copy.engineAi : copy.engineLocal
    const extraHint = a.wordCount < 30 || looksLikeCode ? ` · ${copy.shortOrCodeNote}` : ''
    setStatus(engineStatusEl, `${engineMsg} · ${copy.honestyNote}${extraHint}`)
    textOutput.value = res.rewrittenText
    updateDisruptionUI(original, res.rewrittenText)
    textResult.hidden = false
    textResult.classList.add('show')
    textResult.dataset.resultReady = 'true'
    setStatus(textStatus, '')
  }

  async function executeTextRewrite(): Promise<void> {
    const input = textInput.value.trim()
    if (!input) {
      textResult.hidden = true
      textResult.classList.remove('show')
      delete textResult.dataset.resultReady
      clearResultDownloads(textDownloadSlot)
      setStatus(textStatus, copy.emptyText)
      return
    }
    activeController?.abort()
    const controller = new AbortController()
    activeController = controller

    const intensity = intensitySelect.value as PerturbIntensity
    const instant = perturbTokenChain(input, { locale, intensity, seed })
    renderTextResult(input, instant)

    const upgraded = await runLocalAiRewrite(input, {
      locale,
      intensity,
      seed,
      signal: controller.signal,
    })
    if (disposed || controller.signal.aborted) return
    if (upgraded.engine === 'chrome-builtin-ai') {
      renderTextResult(input, upgraded)
    }
  }

  function renderXrayCanvas(mode: ForensicViewMode): void {
    currentXrayMode = mode
    const buttons: Array<[HTMLButtonElement, ForensicViewMode]> = [
      [xrayOrigBtn, 'original'],
      [xrayLsbBtn, 'lsb-xray'],
      [xrayResidualBtn, 'residual-xray'],
    ]
    for (const [btn, m] of buttons) {
      const active = m === mode
      btn.className = active ? 'btn primary small' : 'btn ghost small'
      btn.setAttribute('aria-selected', String(active))
    }
    if (!currentImageData) return

    const viewData =
      mode === 'original'
        ? currentImageData
        : renderForensicView(currentImageData, mode)

    xrayCanvas.width = viewData.width
    xrayCanvas.height = viewData.height
    const ctx = xrayCanvas.getContext('2d')
    if (ctx) {
      ctx.putImageData(viewData, 0, 0)
    }
  }

  async function processFileScan(
    bytes: Uint8Array,
    fileName: string,
    preserveXrayMode = false,
  ): Promise<void> {
    const seq = ++fileRunSeq
    currentFileBytes = bytes
    currentFileName = fileName
    currentImageData = null

    setMode('file')
    fileResult.hidden = false
    fileResult.classList.add('show')
    chunkTbody.replaceChildren()
    clearResultDownloads(cleanDownloadSlot)
    cleanDownloadSlot.replaceChildren()
    verifyBadge.hidden = true
    xrayWrap.hidden = true

    const scan = scanFileProvenance(bytes, fileName)
    const isImage =
      scan.format === 'png' ||
      scan.format === 'jpeg' ||
      scan.format === 'webp' ||
      scan.format === 'isobmff'

    let pixelScan: PixelForensicsResult | null = null
    let decodedImage: ImageData | null = null

    if (isImage) {
      decodedImage = await decodeBytesToImageData(bytes, mimeForFormat(scan.format, fileName))
      if (disposed || seq !== fileRunSeq) return
      if (decodedImage) {
        currentImageData = decodedImage
        pixelScan = analyzeImagePixels(decodedImage)
        xrayWrap.hidden = false
        renderXrayCanvas(
          preserveXrayMode
            ? currentXrayMode
            : pixelScan.suspicious
              ? 'lsb-xray'
              : 'original',
        )
        if (pixelScan.suspicious) {
          pixelStatus.className = 'lc-doxx-alert'
          pixelStatus.removeAttribute('role')
          pixelStatus.textContent = copy.pixelSuspicious(pixelScan.reasons)
        } else {
          pixelStatus.className = 'status'
          setStatus(pixelStatus, copy.pixelClean(pixelScan.lsbBalanceDeviation), false)
        }
      }
    }

    const flagged =
      scan.hasC2pa ||
      scan.hasAiProvenance ||
      scan.hasPromptLeak ||
      Boolean(pixelScan?.suspicious)

    if (flagged) {
      const parts: string[] = []
      if (scan.hasC2pa) parts.push('C2PA')
      if (scan.hasAiProvenance) parts.push('AI Provenance')
      if (scan.hasPromptLeak) parts.push('Prompt Leak')
      if (pixelScan?.suspicious) parts.push('LSB / Pixel Anomaly')
      fileVerdict.className = 'lc-doxx-alert'
      fileVerdict.removeAttribute('role')
      fileVerdict.textContent = copy.verdictFound(parts)
    } else {
      fileVerdict.className = 'status'
      setStatus(fileVerdict, copy.verdictClean, false)
    }

    if (scan.detectedSources.length > 0) {
      fileSources.hidden = false
      setStatus(fileSources, `${copy.sourcesLabel}${scan.detectedSources.join(', ')}`)
    } else {
      fileSources.hidden = true
    }

    if (scan.chunks.length > 0) {
      chunkWrap.hidden = false
      for (const ch of scan.chunks) {
        const tr = document.createElement('tr')
        const tdType = document.createElement('td')
        const code = document.createElement('code')
        code.textContent = ch.chunkType
        tdType.appendChild(code)
        const tdSize = document.createElement('td')
        tdSize.textContent = `${ch.byteLength} B`
        const tdDetail = document.createElement('td')
        tdDetail.textContent = ch.detail
        tr.append(tdType, tdSize, tdDetail)
        chunkTbody.appendChild(tr)
      }
    } else {
      chunkWrap.hidden = true
    }

    if (scan.extractedTextSnippets.length > 0) {
      snippetsWrap.hidden = false
      snippetsArea.value = scan.extractedTextSnippets.join('\n')
    } else {
      snippetsWrap.hidden = true
      snippetsArea.value = ''
    }

    const cleanMode = cleanModeSelect.value as FileCleanMode
    const base = fileName.replace(/\.[^.]+$/, '') || 'file'
    let downloadPopulated = false

    let hadFileError = false
    if (scan.format === 'svg') {
      const stripped = stripSvgProvenance(bytes)
      const blob = new Blob([new Uint8Array(stripped.cleanedBytes)], { type: 'image/svg+xml' })
      cleanDownloadSlot.replaceChildren(
        createResultDownload(cleanDownloadSlot, blob, `${base}-clean.svg`, {
          className: 'btn primary',
          label: copy.downloadCleanSvg,
        }),
      )
      downloadPopulated = true
      verifyBadge.hidden = false
      if (
        !stripped.verifyScan.hasC2pa &&
        !stripped.verifyScan.hasAiProvenance &&
        !stripped.verifyScan.hasPromptLeak
      ) {
        verifyBadge.className = 'status awm-verify-ok'
        setStatus(verifyBadge, copy.verifiedSvg(stripped.removedBytes))
      } else {
        verifyBadge.className = 'status error'
        setStatus(
          verifyBadge,
          english
            ? 'Some provenance markers may remain inside SVG text/title elements — inspect the cleaned file manually.'
            : 'Einige Herkunfts-Hinweise stecken eventuell noch in SVG-Text-/Title-Elementen — bitte manuell prüfen.',
          true,
        )
      }
    } else if (scan.format === 'pdf') {
      try {
        const cleanPdfBytes = await stripPdfProvenance(bytes)
        if (disposed || seq !== fileRunSeq) return
        const verify = scanFileProvenance(cleanPdfBytes, `${base}-clean.pdf`)
        const blob = new Blob([new Uint8Array(cleanPdfBytes)], { type: 'application/pdf' })
        cleanDownloadSlot.replaceChildren(
          createResultDownload(cleanDownloadSlot, blob, `${base}-clean.pdf`, {
            className: 'btn primary',
            label: copy.downloadCleanPdf,
          }),
        )
        downloadPopulated = true
        if (!verify.hasC2pa && !verify.hasAiProvenance && !verify.hasPromptLeak) {
          verifyBadge.hidden = false
          verifyBadge.className = 'status awm-verify-ok'
          setStatus(verifyBadge, copy.verifiedPdf(bytes.length - cleanPdfBytes.length))
        }
      } catch {
        if (disposed || seq !== fileRunSeq) return
        hadFileError = true
        setStatus(fileStatus, copy.fileError, true)
      }
    } else if (cleanMode === 'deep-pixel' && decodedImage) {
      const scrubbed = scrubPixelWatermarks(decodedImage, seed)
      const outMime =
        scan.format === 'jpeg'
          ? 'image/jpeg'
          : scan.format === 'webp'
            ? 'image/webp'
            : 'image/png'
      const outExt =
        outMime === 'image/jpeg' ? 'jpg' : outMime === 'image/webp' ? 'webp' : 'png'
      const quality = outMime === 'image/png' ? undefined : 0.95
      const cleanBlob = await encodeImageDataToBlob(scrubbed.cleaned, outMime, quality)
      if (disposed || seq !== fileRunSeq) return
      if (cleanBlob) {
        const outBytes = new Uint8Array(await cleanBlob.arrayBuffer())
        if (disposed || seq !== fileRunSeq) return
        const verify = scanFileProvenance(outBytes, `${base}-clean.${outExt}`)
        cleanDownloadSlot.replaceChildren(
          createResultDownload(cleanDownloadSlot, cleanBlob, `${base}-clean.${outExt}`, {
            className: 'btn primary',
            label: copy.downloadCleanDeep,
          }),
        )
        downloadPopulated = true
        if (!verify.hasC2pa && !verify.hasAiProvenance && !verify.hasPromptLeak) {
          verifyBadge.hidden = false
          verifyBadge.className = 'status awm-verify-ok'
          setStatus(verifyBadge, copy.verifiedDeep(scrubbed.psnrDb))
        }
      }
    }

    if (!downloadPopulated && scan.format !== 'pdf' && scan.format !== 'svg' && scan.canStripLosslessly) {
      const stripped = stripFileProvenance(bytes)
      if (stripped) {
        const mime =
          stripped.format === 'png'
            ? 'image/png'
            : stripped.format === 'jpeg'
              ? 'image/jpeg'
              : 'image/webp'
        const cleanName = `${base}-clean.${stripped.format === 'jpeg' ? 'jpg' : stripped.format}`
        const blob = new Blob([new Uint8Array(stripped.cleanedBytes)], { type: mime })
        cleanDownloadSlot.replaceChildren(
          createResultDownload(cleanDownloadSlot, blob, cleanName, {
            className: 'btn primary',
            label: copy.downloadCleanLossless,
          }),
        )
        downloadPopulated = true
        if (
          !stripped.verifyScan.hasC2pa &&
          !stripped.verifyScan.hasAiProvenance &&
          !stripped.verifyScan.hasPromptLeak
        ) {
          verifyBadge.hidden = false
          verifyBadge.className = 'status awm-verify-ok'
          setStatus(verifyBadge, copy.verifiedLossless(stripped.removedBytes))
        }
      }
    }

    if (!downloadPopulated && scan.format !== 'pdf' && scan.format !== 'svg') {
      hadFileError = true
      verifyBadge.hidden = false
      verifyBadge.className = 'status error'
      setStatus(verifyBadge, copy.cannotStrip, true)
      setStatus(fileStatus, copy.cannotStrip, true)
    }

    fileResult.dataset.resultReady = 'true'
    if (!hadFileError) {
      setStatus(fileStatus, '')
    }
  }

  modeTextBtn.addEventListener('click', () => setMode('text'))
  modeFileBtn.addEventListener('click', () => setMode('file'))

  runTextBtn.addEventListener('click', () => {
    void executeTextRewrite()
  })

  intensitySelect.addEventListener('change', () => {
    if (!textResult.hidden && textInput.value.trim()) {
      void executeTextRewrite()
    }
  })

  nextSeedBtn.addEventListener('click', () => {
    seed += 1
    void executeTextRewrite()
  })

  sampleTextBtn.addEventListener('click', () => {
    textInput.value = english ? SAMPLE_CLAUDE_TEXT_EN : SAMPLE_CLAUDE_TEXT_DE
    intensitySelect.value = 'deep'
    seed = 1
    void executeTextRewrite()
  })

  clearTextBtn.addEventListener('click', () => {
    activeController?.abort()
    textInput.value = ''
    textOutput.value = ''
    textResult.hidden = true
    textResult.classList.remove('show')
    delete textResult.dataset.resultReady
    textBadgesEl.replaceChildren()
    textBadgesEl.hidden = true
    islandsEl.replaceChildren()
    clearResultDownloads(textDownloadSlot)
    setStatus(textStatus, '')
  })

  textOutput.addEventListener('input', () => {
    const orig = textInput.value.trim()
    if (!orig) return
    updateDisruptionUI(orig, textOutput.value)
  })

  copyTextBtn.addEventListener('click', () => {
    const val = textOutput.value
    if (!val) return
    navigator.clipboard
      .writeText(val)
      .then(() => setStatus(textStatus, copy.copied))
      .catch(() => setStatus(textStatus, copy.copyError))
  })

  xrayOrigBtn.addEventListener('click', () => renderXrayCanvas('original'))
  xrayLsbBtn.addEventListener('click', () => renderXrayCanvas('lsb-xray'))
  xrayResidualBtn.addEventListener('click', () => renderXrayCanvas('residual-xray'))

  cleanModeSelect.addEventListener('change', () => {
    if (currentFileBytes) {
      void processFileScan(currentFileBytes, currentFileName, true)
    }
  })

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0]
    if (!file) return
    fileInput.value = ''
    void file
      .arrayBuffer()
      .then((buf) => {
        if (disposed) return
        void processFileScan(new Uint8Array(buf), file.name)
      })
      .catch(() => {
        if (disposed) return
        setStatus(fileStatus, copy.fileError)
      })
  })

  sampleFileBtn.addEventListener('click', () => {
    const sampleBytes = createSyntheticC2paSamplePng()
    void processFileScan(sampleBytes, 'anthropic-c2pa-sample.png')
  })

  sampleSvgBtn.addEventListener('click', () => {
    const sampleBytes = createSyntheticC2paSampleSvg()
    void processFileScan(sampleBytes, 'claude-c2pa-sample.svg')
  })

  return () => {
    disposed = true
    fileRunSeq += 1
    activeController?.abort()
    clearResultDownloads(textDownloadSlot)
    clearResultDownloads(cleanDownloadSlot)
  }
}
