import type { ToolContext } from '../types'
import { required, setStatus, setTrustedMarkup } from '../utils/dom'

const CHARACTER_GROUPS = {
  lower: 'abcdefghijklmnopqrstuvwxyz',
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  numbers: '0123456789',
  symbols: '!@#$%^&*()-_=+[]{};:,.?',
} as const

const AMBIGUOUS = new Set('O0Il1'.split(''))
export const PASSWORD_MAX_LENGTH = 4_096

export function mount(context: ToolContext): void {
  const { root } = context
  const en = isEnglish(context)
  const text = en ? {
    length: 'Length',
    lower: 'Lowercase letters',
    upper: 'Uppercase letters',
    numbers: 'Numbers',
    symbols: 'Symbols',
    ambiguous: 'Exclude ambiguous characters (O, 0, I, l, 1)',
    generate: 'Generate password',
    password: 'Generated password',
    copy: 'Copy',
    copied: 'Password copied.',
    copyError: 'Password could not be copied.',
    groupsError: 'Select at least one character group.',
    lengthError: `Choose a whole-number length from 1 to ${PASSWORD_MAX_LENGTH.toLocaleString('en-US')}.`,
    groupLengthError: 'The length must be at least the number of selected character groups.',
    cryptoError: 'Secure random numbers are not available in this browser.',
    note: `Generated with crypto.getRandomValues. Nothing is saved. Length is capped at ${PASSWORD_MAX_LENGTH.toLocaleString('en-US')} characters to protect device memory. Security depends on the chosen length and character groups.`,
  } : {
    length: 'Länge',
    lower: 'Kleinbuchstaben',
    upper: 'Großbuchstaben',
    numbers: 'Zahlen',
    symbols: 'Sonderzeichen',
    ambiguous: 'Ähnliche Zeichen ausschließen (O, 0, I, l, 1)',
    generate: 'Passwort erzeugen',
    password: 'Erzeugtes Passwort',
    copy: 'Kopieren',
    copied: 'Passwort kopiert.',
    copyError: 'Passwort konnte nicht kopiert werden.',
    groupsError: 'Bitte mindestens eine Zeichengruppe auswählen.',
    lengthError: `Bitte eine ganze Länge von 1 bis ${PASSWORD_MAX_LENGTH.toLocaleString('de-DE')} wählen.`,
    groupLengthError: 'Die Länge muss mindestens der Zahl der gewählten Zeichengruppen entsprechen.',
    cryptoError: 'Sichere Zufallszahlen sind in diesem Browser nicht verfügbar.',
    note: `Erzeugt mit crypto.getRandomValues. Es wird nichts gespeichert. Zum Schutz des Gerätespeichers ist die Länge auf ${PASSWORD_MAX_LENGTH.toLocaleString('de-DE')} Zeichen begrenzt. Die Sicherheit hängt von Länge und Zeichengruppen ab.`,
  }

  setTrustedMarkup(root, `
    <div class="row">
      <label class="lbl" for="password-length">${text.length}</label>
      <input id="password-length" type="number" min="1" max="${PASSWORD_MAX_LENGTH}" step="1" value="20" inputmode="numeric">
    </div>
    <div class="row" role="group" aria-label="${en ? 'Character groups' : 'Zeichengruppen'}">
      <label class="check-label"><input id="password-lower" type="checkbox" checked> ${text.lower}</label>
      <label class="check-label"><input id="password-upper" type="checkbox" checked> ${text.upper}</label>
      <label class="check-label"><input id="password-numbers" type="checkbox" checked> ${text.numbers}</label>
      <label class="check-label"><input id="password-symbols" type="checkbox" checked> ${text.symbols}</label>
    </div>
    <div class="row">
      <label class="check-label"><input id="password-ambiguous" type="checkbox" checked> ${text.ambiguous}</label>
    </div>
    <p class="license-note">${text.note}</p>
    <div class="btn-row"><button class="btn" id="password-go" type="button">${text.generate}</button></div>
    <div class="status" id="password-status" role="status"></div>
    <div class="result" id="password-result" aria-live="polite">
      <div class="frow"><label class="fl" for="password-output">${text.password}</label><input id="password-output" type="text" readonly autocomplete="off" spellcheck="false"></div>
      <div class="btn-row"><button class="btn ghost" id="password-copy" type="button">${text.copy}</button></div>
    </div>
  `)

  const length = required<HTMLInputElement>(root, '#password-length')
  const lower = required<HTMLInputElement>(root, '#password-lower')
  const upper = required<HTMLInputElement>(root, '#password-upper')
  const numbers = required<HTMLInputElement>(root, '#password-numbers')
  const symbols = required<HTMLInputElement>(root, '#password-symbols')
  const excludeAmbiguous = required<HTMLInputElement>(root, '#password-ambiguous')
  const generateButton = required<HTMLButtonElement>(root, '#password-go')
  const status = required<HTMLElement>(root, '#password-status')
  const result = required<HTMLElement>(root, '#password-result')
  const output = required<HTMLInputElement>(root, '#password-output')
  const copyButton = required<HTMLButtonElement>(root, '#password-copy')

  const generate = () => {
    setStatus(status, '')
    delete result.dataset.resultReady
    const requestedLength = Number(length.value)
    if (!isValidPasswordLength(requestedLength)) {
      result.classList.remove('show')
      setStatus(status, text.lengthError, true)
      return
    }
    if (!globalThis.crypto?.getRandomValues) {
      result.classList.remove('show')
      setStatus(status, text.cryptoError, true)
      return
    }

    const selected = [
      lower.checked ? CHARACTER_GROUPS.lower : '',
      upper.checked ? CHARACTER_GROUPS.upper : '',
      numbers.checked ? CHARACTER_GROUPS.numbers : '',
      symbols.checked ? CHARACTER_GROUPS.symbols : '',
    ].filter(Boolean).map((group) => excludeAmbiguous.checked
      ? Array.from(group).filter((character) => !AMBIGUOUS.has(character)).join('')
      : group)

    if (selected.length === 0) {
      result.classList.remove('show')
      setStatus(status, text.groupsError, true)
      return
    }
    if (requestedLength < selected.length) {
      result.classList.remove('show')
      setStatus(status, text.groupLengthError, true)
      return
    }

    const allCharacters = selected.join('')
    const characters = selected.map(randomCharacter)
    while (characters.length < requestedLength) characters.push(randomCharacter(allCharacters))
    secureShuffle(characters)
    output.value = characters.join('')
    result.classList.add('show')
    result.dataset.resultReady = 'true'
    result.tabIndex = -1
    result.focus({ preventScroll: true })
  }

  generateButton.addEventListener('click', generate)
  copyButton.addEventListener('click', async () => {
    if (!output.value) return
    try {
      await copyInputValue(output)
      setStatus(status, text.copied)
    } catch {
      setStatus(status, text.copyError, true)
    }
  })

}

export function isValidPasswordLength(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0 && value <= PASSWORD_MAX_LENGTH
}

function randomCharacter(characters: string): string {
  return characters[secureIndex(characters.length)]
}

function secureShuffle(characters: string[]): void {
  for (let index = characters.length - 1; index > 0; index -= 1) {
    const other = secureIndex(index + 1)
    ;[characters[index], characters[other]] = [characters[other], characters[index]]
  }
}

function secureIndex(limit: number): number {
  if (!Number.isInteger(limit) || limit < 1) throw new Error('Invalid random range.')
  const range = 0x1_0000_0000
  const ceiling = range - (range % limit)
  const buffer = new Uint32Array(1)
  do crypto.getRandomValues(buffer)
  while (buffer[0] >= ceiling)
  return buffer[0] % limit
}

async function copyInputValue(input: HTMLInputElement): Promise<void> {
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(input.value)
    return
  }
  input.focus()
  input.select()
  if (!document.execCommand('copy')) throw new Error('Copy failed.')
  input.setSelectionRange(0, 0)
}

function isEnglish(context: ToolContext): boolean {
  const locale = (context as ToolContext & { locale?: string }).locale
  return locale ? locale.toLowerCase().startsWith('en') : /^\/en(?:\/|$)/.test(window.location.pathname)
}
