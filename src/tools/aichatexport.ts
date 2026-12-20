import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'
import { clearResultDownloads, createResultDownload } from '../utils/files'
import {
  buildMarkdownZipArchive,
  createSampleClaudeExportJson,
  parseAiChatExport,
  renderConversationMarkdown,
  type MarkdownExportOptions,
  type NormalizedConversation,
  type ParsedChatExport,
} from '../utils/ai-chat-export'

export function mount({ root, locale }: ToolContext): () => void {
  const english = locale === 'en'
  const copy = english ? {
    dropTitle: 'Drop your Claude or ChatGPT export',
    dropHint: 'conversations.json or full export .zip (Settings → Privacy → Export Data — 100% local, 0 KB uploaded)',
    sampleBtn: 'Load sample Claude export',
    clearBtn: 'Clear',
    searchLabel: 'Search all chats & messages',
    searchPlaceholder: 'Filter by title or message keyword …',
    optTimestamps: 'Include timestamps',
    optThinking: 'Include thinking / tool traces',
    optFrontmatter: 'Obsidian YAML frontmatter',
    downloadZip: (n: number) => `Download all ${n} as Markdown (.zip)`,
    downloadOne: 'Download .md',
    copyOne: 'Copy Markdown',
    copied: 'Markdown copied to clipboard.',
    copyFailed: 'Could not copy Markdown.',
    statSource: 'Source',
    statChats: 'Chats',
    statMsgs: 'Messages',
    statWords: 'Words',
    statRange: 'Range',
    noMatches: 'No matching conversations found.',
    errEmpty: 'This export contains no readable conversations.',
    errNoJson: 'Could not find conversations.json inside this ZIP archive.',
    errUnsupported: 'Unrecognized JSON format. Drop an official Claude or ChatGPT conversations.json export.',
    errGeneric: 'Could not read this file. Make sure it is a valid UTF-8 JSON or official export ZIP.',
    previewHeading: 'Selected conversation (Markdown)',
    colDate: 'Date',
    colTitle: 'Title',
    colMsgs: 'Msgs',
    colWords: 'Words',
  } : {
    dropTitle: 'Claude- oder ChatGPT-Export ablegen',
    dropHint: 'conversations.json oder vollständige Export-.zip (Einstellungen → Datenschutz → Daten exportieren — 100 % lokal)',
    sampleBtn: 'Beispiel-Claude-Export laden',
    clearBtn: 'Leeren',
    searchLabel: 'Alle Chats & Nachrichten durchsuchen',
    searchPlaceholder: 'Nach Titel oder Stichwort filtern …',
    optTimestamps: 'Zeitstempel einfügen',
    optThinking: 'Thinking- / Tool-Spuren einfügen',
    optFrontmatter: 'Obsidian-YAML-Frontmatter',
    downloadZip: (n: number) => `Alle ${n} als Markdown laden (.zip)`,
    downloadOne: '.md laden',
    copyOne: 'Markdown kopieren',
    copied: 'Markdown in die Zwischenablage kopiert.',
    copyFailed: 'Markdown konnte nicht kopiert werden.',
    statSource: 'Quelle',
    statChats: 'Chats',
    statMsgs: 'Nachrichten',
    statWords: 'Wörter',
    statRange: 'Zeitraum',
    noMatches: 'Keine passenden Chats gefunden.',
    errEmpty: 'Dieser Export enthält keine lesbaren Konversationen.',
    errNoJson: 'Im ZIP-Archiv wurde keine conversations.json gefunden.',
    errUnsupported: 'Unbekanntes JSON-Format. Bitte eine offizielle Claude- oder ChatGPT-conversations.json verwenden.',
    errGeneric: 'Datei konnte nicht gelesen werden (bitte gültiges JSON oder Export-ZIP wählen).',
    previewHeading: 'Ausgewählter Chat (Markdown)',
    colDate: 'Datum',
    colTitle: 'Titel',
    colMsgs: 'Nachr.',
    colWords: 'Wörter',
  }

  setTrustedMarkup(root, `
    <label class="drop" for="aichat-file"><b>${copy.dropTitle}</b>${copy.dropHint}</label>
    <input class="visually-hidden" id="aichat-file" type="file" accept=".json,.zip,application/json,application/zip">
    <div class="btn-row">
      <button class="btn ghost small" id="aichat-sample" type="button">${copy.sampleBtn}</button>
      <button class="btn ghost small" id="aichat-clear" type="button">${copy.clearBtn}</button>
    </div>
    <div class="status" id="aichat-status" role="status"></div>
    <div class="result" id="aichat-result" aria-live="polite" hidden>
      <div class="awm-metrics" id="aichat-stats"></div>
      <details class="adv-options">
        <summary>${english ? 'Advanced options' : 'Erweiterte Optionen'}</summary>
        <div class="adv-options-body">
          <div class="btn-row">
            <label><input type="checkbox" id="aichat-opt-ts" checked> ${copy.optTimestamps}</label>
            <label><input type="checkbox" id="aichat-opt-think"> ${copy.optThinking}</label>
            <label><input type="checkbox" id="aichat-opt-fm" checked> ${copy.optFrontmatter}</label>
          </div>
        </div>
      </details>
      <div class="btn-row" id="aichat-zip-slot"></div>
      <div class="frow">
        <label class="fl" for="aichat-search">${copy.searchLabel}</label>
        <input id="aichat-search" type="search" placeholder="${copy.searchPlaceholder}">
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>${copy.colDate}</th>
              <th>${copy.colTitle}</th>
              <th>${copy.colMsgs}</th>
              <th>${copy.colWords}</th>
            </tr>
          </thead>
          <tbody id="aichat-list"></tbody>
        </table>
      </div>
      <div class="frow" id="aichat-preview-wrap" hidden>
        <label class="fl" for="aichat-preview">${copy.previewHeading}</label>
        <textarea id="aichat-preview" rows="12" readonly spellcheck="false"></textarea>
        <div class="btn-row">
          <button class="btn primary" id="aichat-copy-one" type="button">${copy.copyOne}</button>
          <div class="btn-row" id="aichat-one-slot"></div>
        </div>
      </div>
    </div>
  `)

  const fileInput = required<HTMLInputElement>(root, '#aichat-file')
  const sampleBtn = required<HTMLButtonElement>(root, '#aichat-sample')
  const clearBtn = required<HTMLButtonElement>(root, '#aichat-clear')
  const statusEl = required<HTMLDivElement>(root, '#aichat-status')
  const resultEl = required<HTMLDivElement>(root, '#aichat-result')
  const statsEl = required<HTMLDivElement>(root, '#aichat-stats')
  const optTs = required<HTMLInputElement>(root, '#aichat-opt-ts')
  const optThink = required<HTMLInputElement>(root, '#aichat-opt-think')
  const optFm = required<HTMLInputElement>(root, '#aichat-opt-fm')
  const zipSlot = required<HTMLDivElement>(root, '#aichat-zip-slot')
  const searchInput = required<HTMLInputElement>(root, '#aichat-search')
  const listEl = required<HTMLTableSectionElement>(root, '#aichat-list')
  const previewWrap = required<HTMLDivElement>(root, '#aichat-preview-wrap')
  const previewEl = required<HTMLTextAreaElement>(root, '#aichat-preview')
  const copyOneBtn = required<HTMLButtonElement>(root, '#aichat-copy-one')
  const oneSlot = required<HTMLDivElement>(root, '#aichat-one-slot')

  let parsed: ParsedChatExport | null = null
  let selectedId: string | null = null

  function getOptions(): MarkdownExportOptions {
    return {
      includeTimestamps: optTs.checked,
      includeThinking: optThink.checked,
      includeFrontmatter: optFm.checked,
    }
  }

  function makeStat(label: string, value: string): HTMLDivElement {
    const card = document.createElement('div')
    card.className = 'awm-metric'
    const l = document.createElement('span')
    l.className = 'awm-metric-label'
    l.textContent = label
    const v = document.createElement('strong')
    v.className = 'awm-metric-val'
    v.textContent = value
    card.append(l, v)
    return card
  }

  function renderPreview(conv: NormalizedConversation | null): void {
    clearResultDownloads(oneSlot)
    if (!conv) {
      previewWrap.hidden = true
      previewEl.value = ''
      return
    }
    const md = renderConversationMarkdown(conv, getOptions())
    previewEl.value = md
    previewWrap.hidden = false
    const numFmt = english ? 'en-US' : 'de-DE'
    const safeName = `${(conv.createdAt ?? conv.updatedAt ?? 'chat').slice(0, 10)}-${conv.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'chat'}.md`
    void numFmt
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
    oneSlot.replaceChildren(
      createResultDownload(oneSlot, blob, safeName, {
        className: 'btn ghost',
        label: copy.downloadOne,
      }),
    )
  }

  function renderZipButton(): void {
    clearResultDownloads(zipSlot)
    if (!parsed) return
    const archive = buildMarkdownZipArchive(parsed, getOptions())
    const blob = new Blob([new Uint8Array(archive)], { type: 'application/zip' })
    zipSlot.replaceChildren(
      createResultDownload(zipSlot, blob, `${parsed.provider}-chats-markdown.zip`, {
        className: 'btn primary',
        label: copy.downloadZip(parsed.conversations.length),
      }),
    )
  }

  function renderList(): void {
    listEl.replaceChildren()
    if (!parsed) return
    const q = searchInput.value.trim().toLowerCase()
    const filtered = q
      ? parsed.conversations.filter(
          (c) =>
            c.title.toLowerCase().includes(q) ||
            c.messages.some((m) => m.text.toLowerCase().includes(q)),
        )
      : parsed.conversations

    if (filtered.length === 0) {
      const tr = document.createElement('tr')
      const td = document.createElement('td')
      td.colSpan = 4
      td.textContent = copy.noMatches
      tr.appendChild(td)
      listEl.appendChild(tr)
      renderPreview(null)
      return
    }

    if (!selectedId || !filtered.some((c) => c.id === selectedId)) {
      selectedId = filtered[0].id
    }

    const numFmt = english ? 'en-US' : 'de-DE'
    for (const conv of filtered.slice(0, 250)) {
      const tr = document.createElement('tr')
      const tdDate = document.createElement('td')
      tdDate.textContent = (conv.createdAt ?? conv.updatedAt ?? '').slice(0, 10) || '—'
      const tdTitle = document.createElement('td')
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = conv.id === selectedId ? 'btn primary small' : 'btn ghost small'
      btn.textContent = conv.title
      btn.addEventListener('click', () => {
        selectedId = conv.id
        renderList()
        renderPreview(conv)
      })
      tdTitle.appendChild(btn)
      const tdMsgs = document.createElement('td')
      tdMsgs.textContent = String(conv.messages.length)
      const tdWords = document.createElement('td')
      tdWords.textContent = conv.wordCount.toLocaleString(numFmt)
      tr.append(tdDate, tdTitle, tdMsgs, tdWords)
      listEl.appendChild(tr)
    }
    if (filtered.length > 250) {
      const tr = document.createElement('tr')
      const td = document.createElement('td')
      td.colSpan = 4
      td.textContent = english
        ? `Showing first 250 of ${filtered.length.toLocaleString(numFmt)} matching chats. Filter above or download the full ZIP.`
        : `Zeige die ersten 250 von ${filtered.length.toLocaleString(numFmt)} passenden Chats. Oben filtern oder vollständige ZIP laden.`
      tr.appendChild(td)
      listEl.appendChild(tr)
    }

    const active = filtered.find((c) => c.id === selectedId) ?? filtered[0]
    renderPreview(active)
  }

  function loadExport(input: string | Uint8Array, fileName: string): void {
    try {
      parsed = parseAiChatExport(input, fileName)
      selectedId = parsed.conversations[0]?.id ?? null
      const range =
        parsed.dateFrom && parsed.dateTo
          ? `${parsed.dateFrom.slice(0, 10)} → ${parsed.dateTo.slice(0, 10)}`
          : '—'
      statsEl.replaceChildren(
        makeStat(copy.statSource, parsed.provider === 'claude' ? 'Claude' : 'ChatGPT'),
        makeStat(copy.statChats, String(parsed.conversations.length)),
        makeStat(copy.statMsgs, String(parsed.totalMessages)),
        makeStat(copy.statWords, parsed.totalWords.toLocaleString(english ? 'en-US' : 'de-DE')),
        makeStat(copy.statRange, range),
      )
      resultEl.hidden = false
      resultEl.classList.add('show')
      resultEl.dataset.resultReady = 'true'
      setStatus(statusEl, '')
      renderZipButton()
      renderList()
    } catch (err) {
      const msg = err instanceof Error ? err.message : ''
      const userMsg =
        msg === 'no-conversations-json'
          ? copy.errNoJson
          : msg === 'unsupported-format'
            ? copy.errUnsupported
            : msg === 'empty-export'
              ? copy.errEmpty
              : copy.errGeneric
      setStatus(statusEl, userMsg, true)
    }
  }

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0]
    if (!file) return
    fileInput.value = ''
    void file
      .arrayBuffer()
      .then((buf) => loadExport(new Uint8Array(buf), file.name))
      .catch(() => setStatus(statusEl, copy.errGeneric, true))
  })

  sampleBtn.addEventListener('click', () => {
    loadExport(createSampleClaudeExportJson(), 'conversations.json')
  })

  clearBtn.addEventListener('click', () => {
    parsed = null
    selectedId = null
    searchInput.value = ''
    resultEl.hidden = true
    resultEl.classList.remove('show')
    delete resultEl.dataset.resultReady
    listEl.replaceChildren()
    previewEl.value = ''
    clearResultDownloads(zipSlot)
    clearResultDownloads(oneSlot)
    setStatus(statusEl, '')
  })

  searchInput.addEventListener('input', () => renderList())
  for (const el of [optTs, optThink, optFm]) {
    el.addEventListener('change', () => {
      if (!parsed) return
      renderZipButton()
      const active = parsed.conversations.find((c) => c.id === selectedId) ?? null
      renderPreview(active)
    })
  }

  copyOneBtn.addEventListener('click', () => {
    if (!previewEl.value) return
    navigator.clipboard
      .writeText(previewEl.value)
      .then(() => setStatus(statusEl, copy.copied))
      .catch(() => setStatus(statusEl, copy.copyFailed, true))
  })

  return () => {
    clearResultDownloads(zipSlot)
    clearResultDownloads(oneSlot)
  }
}
