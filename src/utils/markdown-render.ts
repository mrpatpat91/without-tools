export type MarkdownInline =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'strong'; children: MarkdownInline[] }
  | { kind: 'em'; children: MarkdownInline[] }
  | { kind: 'link'; href: string; children: MarkdownInline[] }
  | { kind: 'del'; children: MarkdownInline[] }

export interface MarkdownListItem {
  children: MarkdownInline[]
  /** undefined = normal item, boolean = GFM task list item */
  checked?: boolean
  blocks: MarkdownBlock[]
}

export type MarkdownAlign = 'left' | 'center' | 'right' | null

export type MarkdownBlock =
  | { kind: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; children: MarkdownInline[] }
  | { kind: 'paragraph'; children: MarkdownInline[] }
  | { kind: 'code'; language: string; text: string }
  | { kind: 'blockquote'; blocks: MarkdownBlock[] }
  | { kind: 'list'; ordered: boolean; items: MarkdownListItem[] }
  | { kind: 'table'; align: MarkdownAlign[]; header: MarkdownInline[][]; rows: MarkdownInline[][][] }
  | { kind: 'hr' }

const MAX_MARKDOWN_CHARS = 500_000

export function parseMarkdown(source: string): MarkdownBlock[] {
  const input = source.slice(0, MAX_MARKDOWN_CHARS).replace(/\r\n?/g, '\n')
  const lines = input.split('\n')
  return parseBlocks(lines, 0)
}

function parseBlocks(lines: readonly string[], depth: number): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i += 1
      continue
    }

    // Fenced code block (accept any info string so non-word tokens like c++ or meta attrs never stall)
    const fence = /^```([^\n]*)$/.exec(line.trim())
    if (fence) {
      const firstToken = (fence[1] ?? '').trim().split(/\s+/)[0] ?? ''
      const language = firstToken.replace(/[^a-zA-Z0-9_+-]/g, '')
      const codeLines: string[] = []
      i += 1
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
        codeLines.push(lines[i])
        i += 1
      }
      if (i < lines.length) i += 1
      blocks.push({ kind: 'code', language, text: codeLines.join('\n') })
      continue
    }

    // Horizontal rule
    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
      blocks.push({ kind: 'hr' })
      i += 1
      continue
    }

    // ATX Heading
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line.trim())
    if (heading) {
      const level = heading[1].length as 1 | 2 | 3 | 4 | 5 | 6
      blocks.push({ kind: 'heading', level, children: parseInline(heading[2]) })
      i += 1
      continue
    }

    // Blockquote
    if (/^\s*>\s?/.test(line) && depth < 6) {
      const quoteLines: string[] = []
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''))
        i += 1
      }
      blocks.push({ kind: 'blockquote', blocks: parseBlocks(quoteLines, depth + 1) })
      continue
    }

    // Table (GFM)
    if (line.includes('|') && i + 1 < lines.length && isTableDelimiter(lines[i + 1])) {
      const headerCells = splitTableRow(line)
      const align = splitTableRow(lines[i + 1]).map(cellAlign)
      if (headerCells.length === align.length) {
        const rows: MarkdownInline[][][] = []
        i += 2
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          const cells = splitTableRow(lines[i])
          const row: MarkdownInline[][] = []
          for (let c = 0; c < align.length; c += 1) row.push(parseInline(cells[c] ?? ''))
          rows.push(row)
          i += 1
        }
        blocks.push({ kind: 'table', align, header: headerCells.map((c) => parseInline(c)), rows })
        continue
      }
    }

    // Lists (nested, task lists)
    const marker = LIST_MARKER.exec(line)
    if (marker) {
      const ordered = /\d/.test(marker[2])
      const baseIndent = marker[1].length
      const items: MarkdownListItem[] = []
      while (i < lines.length) {
        const m = LIST_MARKER.exec(lines[i])
        if (!m || m[1].length > baseIndent + 1 || /\d/.test(m[2]) !== ordered) break
        let text = lines[i].slice(m[0].length)
        let checked: boolean | undefined
        const task = /^\[([ xX])\]\s+/.exec(text)
        if (task) {
          checked = task[1] !== ' '
          text = text.slice(task[0].length)
        }
        i += 1
        const sub: string[] = []
        while (i < lines.length) {
          const next = lines[i]
          if (!next.trim()) {
            // blank line only continues the item when followed by an indented line
            if (i + 1 < lines.length && /^\s{2,}\S/.test(lines[i + 1]) && indentOf(lines[i + 1]) > baseIndent) { sub.push(''); i += 1; continue }
            break
          }
          if (indentOf(next) > baseIndent + 1) {
            sub.push(next.slice(Math.min(indentOf(next), baseIndent + 2)))
            i += 1
            continue
          }
          break
        }
        items.push({
          children: parseInline(text),
          checked,
          blocks: sub.length && depth < 8 ? parseBlocks(sub, depth + 1) : [],
        })
      }
      if (items.length) {
        blocks.push({ kind: 'list', ordered, items })
        continue
      }
    }

    // Paragraph
    const paragraphLines: string[] = []
    while (
      i < lines.length
      && lines[i].trim()
      && !/^```/.test(lines[i].trim())
      && !/^(#{1,6})\s+/.test(lines[i].trim())
      && !(depth < 6 && /^\s*>\s?/.test(lines[i]))
      && !LIST_MARKER.test(lines[i])
      && !/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(lines[i])
    ) {
      paragraphLines.push(lines[i].trim())
      i += 1
    }
    if (!paragraphLines.length && i < lines.length) {
      paragraphLines.push(lines[i].trim())
      i += 1
    }
    if (paragraphLines.length) {
      blocks.push({ kind: 'paragraph', children: parseInline(paragraphLines.join(' ')) })
    }
  }

  return blocks
}

const LIST_MARKER = /^(\s*)([-*+]|\d+[.)])\s+/

function indentOf(line: string): number {
  return line.length - line.trimStart().length
}

function splitTableRow(line: string): string[] {
  let t = line.trim()
  if (t.startsWith('|')) t = t.slice(1)
  if (t.endsWith('|') && !t.endsWith('\\|')) t = t.slice(0, -1)
  const cells: string[] = []
  let cur = ''
  for (let k = 0; k < t.length; k += 1) {
    if (t[k] === '\\' && t[k + 1] === '|') { cur += '|'; k += 1 } else if (t[k] === '|') { cells.push(cur.trim()); cur = '' } else cur += t[k]
  }
  cells.push(cur.trim())
  return cells
}

function isTableDelimiter(line: string): boolean {
  if (!line.includes('-')) return false
  const cells = splitTableRow(line)
  return cells.length > 0 && cells.every((c) => /^:?-+:?$/.test(c))
}

function cellAlign(cell: string): MarkdownAlign {
  const l = cell.startsWith(':')
  const r = cell.endsWith(':')
  return l && r ? 'center' : r ? 'right' : l ? 'left' : null
}

export function isSafeLinkUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) return false
  if (trimmed.startsWith('#') || (trimmed.startsWith('/') && !trimmed.startsWith('//'))) return true
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:'
  } catch {
    return false
  }
}

export function parseInline(text: string): MarkdownInline[] {
  const nodes: MarkdownInline[] = []
  let rest = text

  while (rest.length > 0) {
    // Inline code
    const codeMatch = /^`([^`]+)`/.exec(rest)
    if (codeMatch) {
      nodes.push({ kind: 'code', text: codeMatch[1] })
      rest = rest.slice(codeMatch[0].length)
      continue
    }

    // Link [label](url)
    const linkMatch = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(rest)
    if (linkMatch) {
      const label = linkMatch[1]
      const url = linkMatch[2]
      if (isSafeLinkUrl(url)) {
        nodes.push({ kind: 'link', href: url.trim(), children: [{ kind: 'text', text: label }] })
      } else {
        nodes.push({ kind: 'text', text: label })
      }
      rest = rest.slice(linkMatch[0].length)
      continue
    }

    // Strong **text** or __text__
    const strongMatch = /^(?:\*\*([^*]+)\*\*|__([^_]+)__)/.exec(rest)
    if (strongMatch) {
      nodes.push({ kind: 'strong', children: [{ kind: 'text', text: strongMatch[1] ?? strongMatch[2] }] })
      rest = rest.slice(strongMatch[0].length)
      continue
    }

    // Strikethrough ~~text~~
    const delMatch = /^~~([^~]+)~~/.exec(rest)
    if (delMatch) {
      nodes.push({ kind: 'del', children: parseInline(delMatch[1]) })
      rest = rest.slice(delMatch[0].length)
      continue
    }

    // Emphasis *text* or _text_
    const emMatch = /^(?:\*([^*]+)\*|_([^_]+)_)/.exec(rest)
    if (emMatch) {
      nodes.push({ kind: 'em', children: [{ kind: 'text', text: emMatch[1] ?? emMatch[2] }] })
      rest = rest.slice(emMatch[0].length)
      continue
    }

    // Plain text up to next special token
    const nextSpecial = rest.slice(1).search(/[`[*_~]/)
    const chunkLen = nextSpecial === -1 ? rest.length : nextSpecial + 1
    const chunk = rest.slice(0, chunkLen)
    const prev = nodes[nodes.length - 1]
    if (prev && prev.kind === 'text') prev.text += chunk
    else nodes.push({ kind: 'text', text: chunk })
    rest = rest.slice(chunkLen)
  }

  return nodes
}

export function renderMarkdownToDom(blocks: readonly MarkdownBlock[], doc: Document = document): DocumentFragment {
  const fragment = doc.createDocumentFragment()
  for (const block of blocks) {
    fragment.appendChild(renderBlockNode(block, doc))
  }
  return fragment
}

function renderBlockNode(block: MarkdownBlock, doc: Document): Node {
  switch (block.kind) {
    case 'heading': {
      const el = doc.createElement(`h${block.level}`)
      appendInlineNodes(el, block.children, doc)
      return el
    }
    case 'paragraph': {
      const el = doc.createElement('p')
      appendInlineNodes(el, block.children, doc)
      return el
    }
    case 'code': {
      const pre = doc.createElement('pre')
      const code = doc.createElement('code')
      if (block.language) code.dataset.language = block.language
      code.textContent = block.text
      pre.appendChild(code)
      return pre
    }
    case 'blockquote': {
      const el = doc.createElement('blockquote')
      for (const child of block.blocks) el.appendChild(renderBlockNode(child, doc))
      return el
    }
    case 'list': {
      const list = doc.createElement(block.ordered ? 'ol' : 'ul')
      for (const item of block.items) {
        const li = doc.createElement('li')
        if (item.checked !== undefined) {
          const box = doc.createElement('input')
          box.type = 'checkbox'
          box.disabled = true
          box.checked = item.checked
          li.appendChild(box)
          li.appendChild(doc.createTextNode(' '))
        }
        appendInlineNodes(li, item.children, doc)
        for (const sub of item.blocks) li.appendChild(renderBlockNode(sub, doc))
        list.appendChild(li)
      }
      return list
    }
    case 'table': {
      const table = doc.createElement('table')
      const addRow = (parent: HTMLElement, cells: MarkdownInline[][], tag: 'th' | 'td'): void => {
        const tr = doc.createElement('tr')
        cells.forEach((cell, idx) => {
          const el = doc.createElement(tag)
          const al = block.align[idx]
          if (al) el.setAttribute('align', al)
          appendInlineNodes(el, cell, doc)
          tr.appendChild(el)
        })
        parent.appendChild(tr)
      }
      const thead = doc.createElement('thead')
      addRow(thead, block.header, 'th')
      const tbody = doc.createElement('tbody')
      for (const row of block.rows) addRow(tbody, row, 'td')
      table.append(thead, tbody)
      return table
    }
    case 'hr':
      return doc.createElement('hr')
  }
}

function appendInlineNodes(parent: HTMLElement, children: readonly MarkdownInline[], doc: Document): void {
  for (const child of children) {
    switch (child.kind) {
      case 'text':
        parent.appendChild(doc.createTextNode(child.text))
        break
      case 'code': {
        const el = doc.createElement('code')
        el.textContent = child.text
        parent.appendChild(el)
        break
      }
      case 'strong': {
        const el = doc.createElement('strong')
        appendInlineNodes(el, child.children, doc)
        parent.appendChild(el)
        break
      }
      case 'del': {
        const el = doc.createElement('del')
        appendInlineNodes(el, child.children, doc)
        parent.appendChild(el)
        break
      }
      case 'em': {
        const el = doc.createElement('em')
        appendInlineNodes(el, child.children, doc)
        parent.appendChild(el)
        break
      }
      case 'link': {
        const el = doc.createElement('a')
        el.href = child.href
        el.rel = 'noopener noreferrer'
        el.target = '_blank'
        appendInlineNodes(el, child.children, doc)
        parent.appendChild(el)
        break
      }
    }
  }
}

export function serializeMarkdownBodyHtml(blocks: readonly MarkdownBlock[]): string {
  return blocks.map(serializeBlockHtml).join('\n')
}

export function serializeStandaloneHtml(blocks: readonly MarkdownBlock[], title: string, lang: 'de' | 'en'): string {
  const body = serializeMarkdownBodyHtml(blocks)
  return [
    '<!DOCTYPE html>',
    `<html lang="${lang}">`,
    '<head>',
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1">',
    `  <title>${escapeHtml(title)}</title>`,
    '</head>',
    '<body>',
    '<main>',
    body,
    '</main>',
    '</body>',
    '</html>',
    '',
  ].join('\n')
}

function serializeBlockHtml(block: MarkdownBlock): string {
  switch (block.kind) {
    case 'heading':
      return `<h${block.level}>${serializeInlines(block.children)}</h${block.level}>`
    case 'paragraph':
      return `<p>${serializeInlines(block.children)}</p>`
    case 'code': {
      const langAttr = block.language ? ` class="language-${escapeHtml(block.language)}"` : ''
      return `<pre><code${langAttr}>${escapeHtml(block.text)}</code></pre>`
    }
    case 'blockquote':
      return `<blockquote>\n${block.blocks.map(serializeBlockHtml).join('\n')}\n</blockquote>`
    case 'list': {
      const tag = block.ordered ? 'ol' : 'ul'
      const items = block.items.map((item) => {
        const box = item.checked === undefined ? '' : `<input type="checkbox" disabled${item.checked ? ' checked' : ''}> `
        const sub = item.blocks.length ? `\n${item.blocks.map(serializeBlockHtml).join('\n')}\n` : ''
        return `  <li>${box}${serializeInlines(item.children)}${sub}</li>`
      }).join('\n')
      return `<${tag}>\n${items}\n</${tag}>`
    }
    case 'table': {
      const cell = (tag: string, c: MarkdownInline[], idx: number): string => {
        const al = block.align[idx]
        return `<${tag}${al ? ` align="${al}"` : ''}>${serializeInlines(c)}</${tag}>`
      }
      const head = `<tr>${block.header.map((c, k) => cell('th', c, k)).join('')}</tr>`
      const body = block.rows.map((r) => `<tr>${r.map((c, k) => cell('td', c, k)).join('')}</tr>`).join('\n')
      return `<table>\n<thead>\n${head}\n</thead>\n<tbody>\n${body}\n</tbody>\n</table>`
    }
    case 'hr':
      return '<hr>'
  }
}

function serializeInlines(nodes: readonly MarkdownInline[]): string {
  return nodes.map((node) => {
    switch (node.kind) {
      case 'text':
        return escapeHtml(node.text)
      case 'code':
        return `<code>${escapeHtml(node.text)}</code>`
      case 'strong':
        return `<strong>${serializeInlines(node.children)}</strong>`
      case 'del':
        return `<del>${serializeInlines(node.children)}</del>`
      case 'em':
        return `<em>${serializeInlines(node.children)}</em>`
      case 'link':
        return `<a href="${escapeHtml(node.href)}" rel="noopener noreferrer">${serializeInlines(node.children)}</a>`
    }
  }).join('')
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
