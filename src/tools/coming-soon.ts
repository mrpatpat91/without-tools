import { setTrustedMarkup } from '../utils/dom'
import type { ToolContext } from '../types'

export function mount({ root, locale }: ToolContext): void {
  const english = locale === 'en'
  setTrustedMarkup(root, `
    <div class="soon-view" role="status">
      <div class="big">${english ? 'Coming soon.' : 'Bald verfügbar.'}</div>
      <p class="note centered">${english ? 'This tool is being implemented entirely locally. Until then, no files are accepted.' : 'Dieses Werkzeug wird vollständig lokal umgesetzt. Bis dahin werden keine Dateien angenommen.'}</p>
    </div>
  `)
}
