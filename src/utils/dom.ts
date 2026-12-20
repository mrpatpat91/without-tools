import type { Locale } from '../types'

export type AgentStatusState = 'ready' | 'working' | 'done' | 'error'

/**
 * Parses markup owned by the application without using an HTML string sink.
 *
 * This helper is deliberately limited to static UI templates and already
 * escaped catalog copy. File names, query values and other user-controlled
 * values must be inserted afterwards with textContent or setAttribute.
 */
export function setTrustedMarkup(container: Element, markup: string): void {
  const range = document.createRange()
  range.selectNodeContents(container)
  const fragment = range.createContextualFragment(markup)

  for (const element of fragment.querySelectorAll<HTMLElement>('*')) {
    if (element.tagName === 'STYLE' || element.hasAttribute('style')) {
      throw new Error('Inline styles are not allowed in application templates.')
    }
    if (element.tagName === 'SCRIPT' && element.getAttribute('type') !== 'application/ld+json') {
      throw new Error('Executable scripts are not allowed in application templates.')
    }
    for (const attribute of Array.from(element.attributes)) {
      if (/^on/i.test(attribute.name)) throw new Error('Inline event handlers are not allowed.')
      if ((attribute.name === 'href' || attribute.name === 'src') && /^java\s*script:/i.test(attribute.value.trim())) {
        throw new Error('Executable URLs are not allowed in application templates.')
      }
    }
  }

  container.replaceChildren(fragment)
}

export function required<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector)
  if (!element) throw new Error(`Element fehlt: ${selector}`)
  return element
}

export function setBusy(container: HTMLElement, button: HTMLButtonElement, busy: boolean): void {
  button.disabled = busy
  container.setAttribute('aria-busy', String(busy))
  if (busy) setAgentStatus(container, 'working')
  else syncAgentStatus(container)
}

export function setStatus(element: HTMLElement, message: string, error = false): void {
  const safeMessage = error ? safeUiErrorMessage(message) : message
  if (error && message) console.error('Local tool error:', message)
  element.textContent = safeMessage
  element.classList.toggle('error', error)
  element.setAttribute('role', 'status')
  element.setAttribute('aria-live', error ? 'assertive' : 'polite')
  if (error && safeMessage) setAgentStatus(element, 'error', safeMessage.replace(/^(?:Fehler|Error):\s*/i, ''))
}

export function safeUiErrorMessage(message: string): string {
  const english = typeof document !== 'undefined' && document.documentElement.lang === 'en'
  const cleaned = message.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').trim()
  if (
    !cleaned
    || cleaned.length > 600
    || /(?:file:\/\/|node_modules|(?:^|\s)at\s+\S+\s*\(|\/(?:Users|home|private|var|tmp)\/|[A-Za-z]:\\)/i.test(cleaned)
  ) {
    return english ? 'Error: Local processing failed.' : 'Fehler: Die lokale Verarbeitung ist fehlgeschlagen.'
  }
  return cleaned
}

export function agentStatusText(state: AgentStatusState, locale: Locale, detail = ''): string {
  const english = locale === 'en'
  if (state === 'ready') return english ? 'ready' : 'bereit'
  if (state === 'working') return english ? 'working' : 'arbeitet'
  if (state === 'done') return english ? 'done' : 'fertig'
  const cleanDetail = detail.trim()
  if (english) return cleanDetail ? `Error: ${cleanDetail}` : 'Error'
  return cleanDetail ? `Fehler: ${cleanDetail}` : 'Fehler'
}

export function setAgentStatus(container: ParentNode, state: AgentStatusState, detail = ''): void {
  const status = findAgentStatus(container)
  if (!status) return
  const locale: Locale = document.documentElement.lang === 'en' ? 'en' : 'de'
  status.textContent = agentStatusText(state, locale, detail)
  status.dataset.state = state
  status.setAttribute('aria-live', state === 'error' ? 'assertive' : 'polite')
}

export function syncAgentStatus(container: ParentNode): void {
  const scope = findToolScope(container)
  if (!scope) return
  const error = Array.from(scope.querySelectorAll<HTMLElement>('.status.error, [role="alert"]'))
    .find((candidate) => candidate.textContent?.trim())
  if (error) {
    setAgentStatus(scope, 'error', error.textContent ?? '')
    return
  }
  if (scope.matches('[aria-busy="true"]') || scope.querySelector('[aria-busy="true"]')) {
    setAgentStatus(scope, 'working')
    return
  }
  if (scope.querySelector('[data-result-ready="true"], #result-download')) {
    setAgentStatus(scope, 'done')
    return
  }
  setAgentStatus(scope, 'ready')
}

export function observeAgentStatus(root: HTMLElement): () => void {
  const observer = new MutationObserver(() => syncAgentStatus(root))
  observer.observe(root, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['aria-busy', 'class', 'data-result-ready'],
  })
  syncAgentStatus(root)
  return () => observer.disconnect()
}

function findToolScope(container: ParentNode): HTMLElement | null {
  if (container instanceof HTMLElement) {
    if (container.id === 'tool-root') return container
    const closest = container.closest<HTMLElement>('#tool-root')
    if (closest) return closest
  }
  return container.querySelector<HTMLElement>('#tool-root')
}

function findAgentStatus(container: ParentNode): HTMLElement | null {
  if (container instanceof HTMLElement) {
    const narrow = container.closest<HTMLElement>('.narrow')
    const nearby = narrow?.querySelector<HTMLElement>('[data-agent-status]')
    if (nearby) return nearby
  }
  return container.querySelector<HTMLElement>('[data-agent-status]')
}
