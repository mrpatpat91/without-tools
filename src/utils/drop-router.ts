import type { Locale, ToolRoute } from '../types'

export type DropFileKind =
  | 'pdf'
  | 'heic'
  | 'image'
  | 'video'
  | 'audio'
  | 'csv'
  | 'xlsx'
  | 'json'
  | 'xml'
  | 'sql'
  | 'yaml'
  | 'cron'
  | 'uuid'
  | 'color'
  | 'markdown'
  | 'jwt'
  | 'url'
  | 'docx'
  | 'zip'
  | 'encrypted'
  | 'env'
  | 'whatsapp'
  | 'text'
  | 'unknown'

export interface InspectedFile {
  file: File
  kind: DropFileKind
}

export interface DropInspection {
  kind: DropFileKind
  files: InspectedFile[]
  text?: string
  totalBytes: number
  mixed: boolean
}

export interface DropSuggestion {
  route: ToolRoute
  reason: string
}

export interface DropRoutingResult {
  suggestions: DropSuggestion[]
  moreSuggestions: DropSuggestion[]
}

const MAGIC_READ_BYTES = 16
const MAX_INSPECTED_FILES = 20
const JWT_PATTERN = /^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*$/
const URL_PATTERN = /^https?:\/\/\S+$/i
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ULID_PATTERN = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i
const HEX_COLOR_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const CRON_PATTERN = /^(?:[\d*/,-]+)\s+(?:[\d*/,-]+)\s+(?:[\d*/,-]+)\s+(?:[\d*/,-]+|[a-z]{3}(?:-[a-z]{3})?)\s+(?:[\d*/,-]+|[a-z]{3}(?:-[a-z]{3})?)$/i
const SQL_PATTERN = /^\s*(?:SELECT|WITH|INSERT\s+INTO|UPDATE|DELETE\s+FROM|CREATE\s+(?:TABLE|VIEW|INDEX)|ALTER\s+TABLE|DROP\s+TABLE)\b[\s\S]+/i
const YAML_PATTERN = /^[a-zA-Z0-9_-]+:\s+.+\n[a-zA-Z0-9_\s-]+:\s*.+/m
const WHATSAPP_CHAT_PATTERN = /^[\u200E\uFEFF]?(?:\[\d{1,4}[./-]\d{1,2}[./-]\d{1,4},?\s+\d{1,2}:\d{2}(?::\d{2})?(?:[\s\u00A0\u202F]*[APap]\.?[Mm]\.?)?\]\s+|\d{1,4}[./-]\d{1,2}[./-]\d{1,4},?\s+\d{1,2}:\d{2}(?::\d{2})?(?:[\s\u00A0\u202F]*[APap]\.?[Mm]\.?)?\s+-\s+)[^:\n]+:\s+/m
const ENV_SECRET_PATTERN = /^[A-Z][A-Z0-9_]{2,}\s*=\s*(?:["']?(?:sk-|ghp_|gho_|AKIA|xox[bpas]-|AIza|SG\.|pk_live_|rk_live_|eyJ))/m
const TRACKING_URL_PATTERN = /(?:[?&](?:igsh|igshid|_t|_r|sec_uid|si|fbclid|gclid|utm_[a-z0-9_]+)=|amazon\.[a-z.]{2,})/i

const KIND_LABELS: Record<Locale, Record<DropFileKind, string>> = {
  en: {
    pdf: 'PDF document',
    heic: 'Apple HEIC photo',
    image: 'Image',
    video: 'Video',
    audio: 'Audio',
    csv: 'CSV table',
    xlsx: 'Excel spreadsheet',
    json: 'JSON data',
    xml: 'XML / E-Invoice',
    sql: 'SQL query',
    yaml: 'YAML / TOML config',
    cron: 'Cron expression',
    uuid: 'UUID / ULID',
    color: 'Color value',
    markdown: 'Markdown document',
    jwt: 'JWT token',
    url: 'URL / Link',
    docx: 'Word document',
    zip: 'ZIP archive',
    encrypted: 'Encrypted .without vault',
    env: '.env / Secrets config',
    whatsapp: 'WhatsApp chat export',
    text: 'Text',
    unknown: 'File',
  },
  de: {
    pdf: 'PDF-Dokument',
    heic: 'Apple-HEIC-Foto',
    image: 'Bild',
    video: 'Video',
    audio: 'Audio',
    csv: 'CSV-Tabelle',
    xlsx: 'Excel-Tabelle',
    json: 'JSON-Daten',
    xml: 'XML / E-Rechnung',
    sql: 'SQL-Abfrage',
    yaml: 'YAML- / TOML-Konfiguration',
    cron: 'Cron-Ausdruck',
    uuid: 'UUID / ULID',
    color: 'Farbwert',
    markdown: 'Markdown-Dokument',
    jwt: 'JWT-Token',
    url: 'URL / Link',
    docx: 'Word-Dokument',
    zip: 'ZIP-Archiv',
    encrypted: 'Verschlüsselter .without-Tresor',
    env: '.env- / Secrets-Datei',
    whatsapp: 'WhatsApp-Chat-Export',
    text: 'Text',
    unknown: 'Datei',
  },
}

const TOOL_REASONS: Record<Locale, Record<string, string>> = {
  en: {
    redact: 'Black out sensitive areas & strip text layer',
    pdfcompress: 'Shrink PDF file size for email or portals',
    sign: 'Draw or place a signature on any page',
    pdfsplit: 'Split into individual pages or custom ranges',
    ocr: 'Recognize text locally in English & German',
    pdfpassword: 'Protect with a password or unlock a PDF',
    merge: 'Combine all dropped PDFs into one file',
    pdfcompare: 'Spot text differences between two PDFs',
    pdfpages: 'Reorder, rotate or delete pages visually',
    pdfdocx: 'Convert PDF text into an editable Word file',
    pdfxlsx: 'Extract tables from PDF into Excel',
    convert: 'Convert between JPG, PNG, WebP, AVIF & HEIC',
    shrink: 'Compress to an exact target KB size',
    imageedit: 'Crop, rotate or flip locally',
    imageresize: 'Resize exact width, height or percentage',
    upscale: 'Upscale 2× locally with AMD SESR AI',
    idcopy: 'Redact sensitive fields on an ID photo',
    exif: 'Strip GPS location & camera metadata',
    img2pdf: 'Combine images into one A4 PDF',
    imagecollage: 'Arrange images side-by-side or in a grid',
    wm: 'Add a corner or diagonal text watermark',
    ki: 'Label AI-generated images (EU AI Act Art. 50)',
    videocompress: 'Reduce video file size locally',
    videotrim: 'Cut start and end timestamps precisely',
    videoaudio: 'Extract the audio track from this video',
    videogif: 'Turn a video clip into a lightweight GIF',
    videoconvert: 'Export video in a web-friendly format',
    videomute: 'Remove audio track cleanly without upload',
    videoframe: 'Extract full-resolution still frames or 6-frame ZIP burst',
    fileencrypt: 'Encrypt or decrypt locally with AES-256-GCM password',
    voice: 'Transcribe speech to text locally (Whisper)',
    audioprocess: 'Convert format or trim audio clips',
    csv: 'Filter, sort, summarize & chart CSV locally',
    tableconvert: 'Convert between CSV, Excel (XLSX) & JSON',
    tablemerge: 'Join multiple CSV or Excel tables into one',
    diff: 'Compare two files or text snippets side-by-side',
    qr: 'Turn this text or URL into a crisp QR code',
    zipfiles: 'Extract archive contents or bundle files',
    hash: 'Calculate or verify a SHA-256 checksum',
    jsonformat: 'Pretty-print, validate, sort keys & minify JSON',
    jwtbase64: 'Decode JWT header/payload, Base64 or URL locally',
    wordcount: 'Count words, chars, reading time & convert case',
    regextester: 'Test regular expressions & replacements safely',
    mdpdf: 'Preview Markdown, export HTML or print to PDF',
    sqlformat: 'Format or minify SQL queries locally',
    yamljson: 'Convert & validate YAML, JSON and TOML locally',
    cronparse: 'Explain cron schedules & preview next 10 runs',
    uuidgen: 'Inspect UUID/ULID timestamps or generate in bulk',
    colorconvert: 'Convert HEX/RGB/HSL/OKLCH & check WCAG contrast',
    background: 'Remove image background locally with AI',
    social: 'Crop & size for Instagram, LinkedIn & YouTube',
    imagecolors: 'Extract color palette & HEX codes from image',
    exifview: 'Inspect camera, lens, GPS & EXIF metadata',
    shotframe: 'Frame screenshot with gradients & pixelate redaction',
    passport: 'Create biometric passport or ID photo sheet',
    favicon: 'Generate favicon & app icon sizes',
    scan: 'Enhance photo as a crisp document scan',
    pdfextract: 'Extract selected pages into a new PDF',
    pdfimages: 'Render PDF pages as PNG or JPG images',
    pdftext: 'Extract plain text from every PDF page',
    pdfa: 'Convert PDF to archival PDF/A format',
    pdfwatermark: 'Stamp text or diagonal watermark on pages',
    pdfnumbers: 'Add page numbers to header or footer',
    pdfmetadata: 'View, edit or strip PDF title & author info',
    pdfembeddedimages: 'Extract original embedded images from PDF',
    form: 'Fill out PDF form fields directly in browser',
    videosocial: 'Crop & format video for Reels, Shorts & TikTok',
    chatwrapped: 'Create 2026 WhatsApp Chat Wrapped & 9:16 Story PNG offline',
    linkclean: 'Strip Instagram igsh, TikTok _t, YouTube si & ad trackers',
    envscan: 'Scan for leaked API keys, tokens & generate safe .env.example',
    localsummarize: 'Summarize key bullets & action items 100% offline',
    aiwatermark: 'Audit AI stylometry, break 4-grams & strip C2PA metadata',
    aichatexport: 'Search & convert Claude/ChatGPT conversations.json or .zip to Markdown',
    docconvert: 'Convert DOCX, ODT, RTF, PPTX, EPUB & HTML to PDF, MD, DOCX, HTML or TXT',
    sheetconvert: 'Convert XLS, XLSX, ODS, XLSB, CSV, TSV, XML, HTML & JSON to 9 formats',
    promptmask: 'Mask PII, IBANs & API keys before ChatGPT/Claude & re-hydrate in 1 click',
    llmpack: 'Bundle files or PDFs into an LLM prompt with live token counter',
    erechnung: 'View XRechnung / ZUGFeRD e-invoices & export clean A4 PDF',
    unicodestrip: 'Reveal & strip hidden zero-width / AI Unicode artifacts',
  },
  de: {
    redact: 'Sensible Stellen schwärzen & Textebene entfernen',
    pdfcompress: 'PDF-Dateigröße für E-Mail oder Portale verkleinern',
    sign: 'Unterschrift direkt auf jeder Seite platzieren',
    pdfsplit: 'In einzelne Seiten oder Bereiche aufteilen',
    ocr: 'Text lokal auf Deutsch & Englisch erkennen',
    pdfpassword: 'PDF mit Passwort schützen oder entsperren',
    merge: 'Alle abgelegten PDFs zu einer Datei verbinden',
    pdfcompare: 'Textunterschiede zwischen zwei PDFs finden',
    pdfpages: 'Seiten visuell sortieren, drehen oder löschen',
    pdfdocx: 'PDF-Text in eine bearbeitbare Word-Datei wandeln',
    pdfxlsx: 'Tabellen aus PDF nach Excel extrahieren',
    convert: 'Zwischen JPG, PNG, WebP, AVIF & HEIC wandeln',
    shrink: 'Auf eine exakte Zielgröße in KB verkleinern',
    imageedit: 'Lokal zuschneiden, drehen oder spiegeln',
    imageresize: 'Breite, Höhe oder Prozent exakt anpassen',
    upscale: '2× lokal mit AMD-SESR-KI hochskalieren',
    idcopy: 'Sensible Felder auf einer Ausweiskopie schwärzen',
    exif: 'GPS-Standort & Kameradaten sicher entfernen',
    img2pdf: 'Bilder zu einer A4-PDF zusammenfügen',
    imagecollage: 'Bilder nebeneinander oder als Raster anordnen',
    wm: 'Text-Wasserzeichen in Ecke oder diagonal setzen',
    ki: 'KI-Bilder nach Art. 50 KI-VO kennzeichnen',
    videocompress: 'Video-Dateigröße lokal reduzieren',
    videotrim: 'Start- und Endzeitpunkt genau zuschneiden',
    videoaudio: 'Tonspur lokal aus dem Video extrahieren',
    videogif: 'Videoclip in ein kompaktes GIF umwandeln',
    videoconvert: 'Video in ein kompatibles Format exportieren',
    videomute: 'Tonspur sauber ohne Upload entfernen',
    voice: 'Sprache lokal in Text transkribieren (Whisper)',
    audioprocess: 'Audioformat umwandeln oder schneiden',
    csv: 'CSV lokal filtern, sortieren, auswerten & plotten',
    tableconvert: 'Zwischen CSV, Excel (XLSX) & JSON umwandeln',
    tablemerge: 'Mehrere CSV- oder Excel-Tabellen verbinden',
    diff: 'Zwei Dateien oder Texte direkt vergleichen',
    qr: 'Text oder Link direkt als QR-Code erzeugen',
    zipfiles: 'ZIP-Archiv entpacken oder Dateien bündeln',
    hash: 'SHA-256-Prüfsumme lokal berechnen oder prüfen',
    jsonformat: 'JSON lokal formatieren, prüfen, sortieren & minifizieren',
    jwtbase64: 'JWT-Header/Payload, Base64 oder URL lokal dekodieren',
    wordcount: 'Wörter, Zeichen, Lesezeit zählen & Schreibweise ändern',
    regextester: 'Reguläre Ausdrücke & Ersetzungen ReDoS-sicher testen',
    mdpdf: 'Markdown-Vorschau, sauberes HTML oder Drucken als PDF',
    sqlformat: 'SQL-Abfragen lokal formatieren oder minifizieren',
    yamljson: 'YAML, JSON und TOML lokal umwandeln & prüfen',
    cronparse: 'Cron-Ausdrücke erklären & nächste 10 Läufe prüfen',
    uuidgen: 'UUID/ULID-Zeitstempel prüfen oder im Bulk erzeugen',
    colorconvert: 'HEX/RGB/HSL/OKLCH umrechnen & WCAG-Kontrast prüfen',
    background: 'Bildhintergrund lokal per KI freistellen',
    social: 'Für Instagram, LinkedIn & YouTube zuschneiden',
    imagecolors: 'Farbpalette & HEX-Codes aus dem Bild extrahieren',
    exifview: 'Kamera-, Objektiv-, GPS- & EXIF-Daten ansehen',
    shotframe: 'Screenshot mit Verlauf, Rahmen & Pixel-Schwärzung',
    passport: 'Biometrisches Passfoto oder Bogen erstellen',
    favicon: 'Favicon & App-Icons in allen Größen erzeugen',
    scan: 'Foto wie einen sauberen Dokumenten-Scan optimieren',
    pdfextract: 'Ausgewählte Seiten als neues PDF extrahieren',
    pdfimages: 'PDF-Seiten als PNG- oder JPG-Bilder speichern',
    pdftext: 'Klartext aus allen PDF-Seiten extrahieren',
    pdfa: 'PDF ins archivfeste PDF/A-Format wandeln',
    pdfwatermark: 'Text- oder Diagonal-Wasserzeichen auf Seiten setzen',
    pdfnumbers: 'Seitenzahlen in Kopf- oder Fußzeile einfügen',
    pdfmetadata: 'PDF-Titel, Autor & Metadaten prüfen oder löschen',
    pdfembeddedimages: 'Eingebettete Originalbilder aus PDF extrahieren',
    form: 'PDF-Formularfelder direkt im Browser ausfüllen',
    videosocial: 'Video für Reels, Shorts & TikTok zuschneiden',
    chatwrapped: 'WhatsApp Chat Wrapped 2026 & 9:16-Story-PNG offline erstellen',
    linkclean: 'Instagram igsh, TikTok _t, YouTube si & Werbe-Tracker entfernen',
    envscan: 'Auf geleakte API-Keys & Secrets prüfen + .env.example erzeugen',
    localsummarize: 'Kernaussagen & Action-Items 100 % offline zusammenfassen',
    aiwatermark: 'KI-Stilometrie & 4-Gramme prüfen oder C2PA verlustfrei entfernen',
    aichatexport: 'Claude-/ChatGPT-Exporte (conversations.json/.zip) durchsuchen & als Markdown speichern',
    docconvert: 'DOCX, ODT, RTF, PPTX, EPUB & HTML in PDF, MD, DOCX, HTML oder TXT umwandeln',
    sheetconvert: 'XLS, XLSX, ODS, XLSB, CSV, TSV, XML, HTML & JSON in 9 Formate umwandeln',
    promptmask: 'PII, IBANs & API-Keys vor ChatGPT/Claude maskieren & wiederherstellen',
    llmpack: 'Dateien oder PDFs mit Live-Token-Zähler als LLM-Prompt bündeln',
    erechnung: 'XRechnung / ZUGFeRD E-Rechnung anzeigen & als A4-PDF speichern',
    unicodestrip: 'Unsichtbare Zero-Width- & KI-Unicode-Zeichen prüfen und entfernen',
    videoframe: 'Einzelbilder in voller Auflösung oder 6er-ZIP-Serie extrahieren',
    fileencrypt: 'Lokal mit AES-256-GCM und Passwort ver- oder entschlüsseln',
  },
}

export function dropKindLabel(kind: DropFileKind, locale: Locale): string {
  return KIND_LABELS[locale][kind]
}

export function detectMagicKind(bytes: Uint8Array, name = '', mime = ''): DropFileKind | null {
  const lowerName = name.toLowerCase()
  const lowerMime = mime.toLowerCase()

  if (bytes.length >= 5 && bytes[0] === 0x57 && bytes[1] === 0x45 && bytes[2] === 0x4e && bytes[3] === 0x43 && bytes[4] === 0x01) {
    return 'encrypted'
  }
  if (bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d) {
    return 'pdf'
  }
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return 'image'
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image'
  }
  if (bytes.length >= 6 && ascii(bytes, 0, 4) === 'GIF8' && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) {
    return 'image'
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'image'
  }
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF') {
    const form = ascii(bytes, 8, 4)
    if (form === 'WEBP') return 'image'
    if (form === 'WAVE') return 'audio'
    if (form === 'AVI ') return 'video'
  }
  if (bytes.length >= 12 && ascii(bytes, 4, 4) === 'ftyp') {
    const brand = ascii(bytes, 8, 4)
    if (['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1'].includes(brand)) return 'heic'
    if (brand === 'avif' || brand === 'avis') return 'image'
    if (brand === 'M4A ' || brand === 'M4B ' || brand === 'F4A ') return 'audio'
    if (['isom', 'iso2', 'mp41', 'mp42', 'avc1', 'qt  ', '3gp4', '3gp5', 'M4V '].includes(brand)) return 'video'
  }
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05) && (bytes[3] === 0x04 || bytes[3] === 0x06)) {
    if (lowerName.endsWith('.xlsx') || lowerMime.includes('spreadsheetml')) return 'xlsx'
    if (lowerName.endsWith('.docx') || lowerMime.includes('wordprocessingml')) return 'docx'
    return 'zip'
  }
  if (bytes.length >= 4 && ascii(bytes, 0, 4) === 'fLaC') {
    return 'audio'
  }
  if (bytes.length >= 4 && ascii(bytes, 0, 4) === 'OggS') {
    return lowerName.endsWith('.ogv') || lowerMime === 'video/ogg' ? 'video' : 'audio'
  }
  if (
    (bytes.length >= 3 && ascii(bytes, 0, 3) === 'ID3')
    || (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x06) !== 0)
  ) {
    return 'audio'
  }
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return lowerMime.startsWith('audio/') ? 'audio' : 'video'
  }
  return null
}

export function detectExtensionOrMimeKind(name = '', mime = ''): DropFileKind {
  const ext = fileExtension(name)
  const lowerName = name.split(/[\\/]/).pop()?.toLowerCase().trim() ?? ''
  const lowerMime = mime.toLowerCase().trim()

  if (lowerName === '.env' || lowerName.startsWith('.env.') || ext === '.env') return 'env'
  if (lowerName === '_chat.txt' || /^whatsapp.*chat.*\.txt$/i.test(lowerName)) return 'whatsapp'
  if (ext === '.without') return 'encrypted'
  if (ext === '.pdf' || lowerMime === 'application/pdf') return 'pdf'
  if (ext === '.heic' || ext === '.heif' || lowerMime === 'image/heic' || lowerMime === 'image/heif') return 'heic'
  if (
    ['.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif', '.bmp', '.tif', '.tiff'].includes(ext)
    || lowerMime.startsWith('image/')
  ) return 'image'
  if (
    ['.mp4', '.mov', '.m4v', '.mkv', '.avi', '.ogv', '.mpeg', '.mpg', '.3gp', '.3g2', '.flv', '.wmv', '.ts', '.mts', '.m2ts'].includes(ext)
    || lowerMime.startsWith('video/')
  ) return 'video'
  if (
    ['.mp3', '.wav', '.wave', '.m4a', '.m4b', '.aac', '.ogg', '.oga', '.opus', '.flac', '.aif', '.aiff', '.caf', '.wma', '.ac3', '.alac', '.amr', '.ape', '.wv'].includes(ext)
    || lowerMime.startsWith('audio/')
  ) return 'audio'
  if (ext === '.webm') return lowerMime.startsWith('audio/') ? 'audio' : 'video'
  if (ext === '.csv' || ext === '.tsv' || lowerMime === 'text/csv' || lowerMime === 'text/tab-separated-values') return 'csv'
  if (ext === '.docx' || ext === '.odt' || ext === '.rtf' || ext === '.pptx' || ext === '.epub' || lowerMime.includes('wordprocessingml') || lowerMime.includes('opendocument.text') || lowerMime.includes('presentationml') || lowerMime === 'application/epub+zip' || lowerMime === 'application/rtf') return 'docx'
  if (ext === '.xlsx' || ext === '.xlsm' || ext === '.xls' || ext === '.xlsb' || ext === '.ods' || ext === '.fods' || lowerMime.includes('spreadsheetml') || lowerMime.includes('opendocument.spreadsheet') || lowerMime === 'application/vnd.ms-excel') return 'xlsx'
  if (ext === '.json' || lowerMime === 'application/json') return 'json'
  if (ext === '.xml' || lowerMime === 'application/xml' || lowerMime === 'text/xml') return 'xml'
  if (ext === '.sql' || lowerMime === 'application/sql' || lowerMime === 'text/x-sql') return 'sql'
  if (ext === '.yaml' || ext === '.yml' || ext === '.toml' || lowerMime === 'application/yaml' || lowerMime === 'text/yaml' || lowerMime === 'application/toml') return 'yaml'
  if (ext === '.md' || ext === '.markdown' || lowerMime === 'text/markdown') return 'markdown'
  if (ext === '.zip' || lowerMime === 'application/zip' || lowerMime === 'application/x-zip-compressed') return 'zip'
  if (
    ['.txt', '.text', '.log', '.html', '.htm', '.css', '.js', '.mjs', '.ts'].includes(ext)
    || lowerMime.startsWith('text/')
  ) return 'text'

  return 'unknown'
}

export async function inspectDroppedFiles(files: readonly File[]): Promise<DropInspection> {
  const list = Array.from(files)
  const totalBytes = list.reduce((sum, file) => sum + file.size, 0)
  const inspected: InspectedFile[] = []

  for (let index = 0; index < list.length; index += 1) {
    const file = list[index]
    let kind: DropFileKind | null = null
    if (index < MAX_INSPECTED_FILES && file.size > 0) {
      try {
        const buffer = await file.slice(0, MAGIC_READ_BYTES).arrayBuffer()
        kind = detectMagicKind(new Uint8Array(buffer), file.name, file.type)
      } catch {
        kind = null
      }
    }
    inspected.push({
      file,
      kind: kind ?? detectExtensionOrMimeKind(file.name, file.type),
    })
  }

  const kinds = new Set(inspected.map((entry) => entry.kind))
  const firstKind = inspected[0]?.kind ?? 'unknown'
  const allImages = inspected.length > 0 && inspected.every((entry) => entry.kind === 'image' || entry.kind === 'heic')
  const primaryKind: DropFileKind = allImages
    ? (kinds.has('heic') && kinds.size === 1 ? 'heic' : 'image')
    : firstKind

  return {
    kind: primaryKind,
    files: inspected,
    totalBytes,
    mixed: kinds.size > 1 && !allImages,
  }
}

export function inspectPastedText(text: string): DropInspection {
  const trimmed = text.trim()
  let kind: DropFileKind = 'text'
  if (trimmed.startsWith('WITHOUT-ENC-V1:')) {
    kind = 'encrypted'
  } else if (WHATSAPP_CHAT_PATTERN.test(trimmed)) {
    kind = 'whatsapp'
  } else if (ENV_SECRET_PATTERN.test(trimmed)) {
    kind = 'env'
  } else if (JWT_PATTERN.test(trimmed)) {
    kind = 'jwt'
  } else if (URL_PATTERN.test(trimmed)) {
    kind = 'url'
  } else if (HEX_COLOR_PATTERN.test(trimmed)) {
    kind = 'color'
  } else if (UUID_PATTERN.test(trimmed) || ULID_PATTERN.test(trimmed)) {
    kind = 'uuid'
  } else if (CRON_PATTERN.test(trimmed)) {
    kind = 'cron'
  } else if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      JSON.parse(trimmed)
      kind = 'json'
    } catch {
      kind = 'text'
    }
  } else if (SQL_PATTERN.test(trimmed)) {
    kind = 'sql'
  } else if (YAML_PATTERN.test(trimmed)) {
    kind = 'yaml'
  } else if (/^#{1,6}\s+\S/m.test(trimmed) || /```[\s\S]*```/.test(trimmed)) {
    kind = 'markdown'
  }
  return {
    kind,
    files: [],
    text,
    totalBytes: new TextEncoder().encode(text).byteLength,
    mixed: false,
  }
}

export function routeToolsForDrop(
  inspection: DropInspection,
  routes: readonly ToolRoute[],
  locale: Locale,
  topLimit = 6,
): DropRoutingResult {
  const fileCount = inspection.files.length
  const orderedIds = candidateToolIds(inspection, fileCount)
  const routeMap = new Map(routes.map((entry) => [entry.id, entry]))
  const reasons = TOOL_REASONS[locale]
  const all: DropSuggestion[] = []
  const seen = new Set<string>()

  for (const id of orderedIds) {
    if (seen.has(id)) continue
    const route = routeMap.get(id)
    if (!route || route.status !== 'ready') continue
    seen.add(id)
    all.push({
      route,
      reason: reasons[id] ?? route.description,
    })
  }

  return {
    suggestions: all.slice(0, topLimit),
    moreSuggestions: all.slice(topLimit),
  }
}

export function suggestToolsForDrop(
  inspection: DropInspection,
  routes: readonly ToolRoute[],
  locale: Locale,
  limit = 6,
): DropSuggestion[] {
  return routeToolsForDrop(inspection, routes, locale, limit).suggestions
}

function candidateToolIds(inspection: DropInspection, fileCount: number): string[] {
  if (inspection.mixed && fileCount > 1) {
    return ['zipfiles', 'diff', 'hash', 'img2pdf', 'merge']
  }

  switch (inspection.kind) {
    case 'encrypted':
      return ['fileencrypt', 'hash']
    case 'env':
      return ['envscan', 'promptmask', 'diff', 'fileencrypt', 'hash']
    case 'whatsapp':
      return ['chatwrapped', 'localsummarize', 'wordcount', 'diff', 'hash']
    case 'pdf':
      return fileCount > 1
        ? [
            'merge', 'pdfcompare', 'pdfcompress', 'redact', 'pdfsplit', 'pdfpages',
            'pdfextract', 'sign', 'pdfpassword', 'ocr', 'pdfimages', 'pdftext',
            'pdfdocx', 'pdfxlsx', 'erechnung', 'localsummarize', 'aiwatermark', 'llmpack', 'pdfa', 'pdfwatermark',
            'pdfnumbers', 'pdfmetadata', 'pdfembeddedimages', 'form', 'zipfiles', 'fileencrypt', 'hash',
          ]
        : [
            'redact', 'pdfcompress', 'sign', 'pdfsplit', 'ocr', 'pdfpassword',
            'pdfpages', 'pdfextract', 'merge', 'pdfimages', 'pdftext', 'pdfdocx',
            'pdfxlsx', 'erechnung', 'localsummarize', 'llmpack', 'pdfa', 'pdfwatermark', 'pdfnumbers',
            'pdfmetadata', 'pdfembeddedimages', 'form', 'pdfcompare', 'zipfiles', 'fileencrypt', 'hash',
          ]
    case 'heic':
      return fileCount > 1
        ? [
            'convert', 'img2pdf', 'imagecollage', 'imageresize', 'shrink', 'wm',
            'exif', 'imageedit', 'background', 'social', 'upscale', 'imagecolors',
            'exifview', 'aiwatermark', 'idcopy', 'passport', 'favicon', 'ki', 'scan', 'ocr',
            'redact', 'zipfiles', 'fileencrypt', 'hash',
          ]
        : [
            'convert', 'shrink', 'exif', 'imageresize', 'imageedit', 'background',
            'wm', 'social', 'upscale', 'imagecolors', 'exifview', 'idcopy',
            'passport', 'favicon', 'ki', 'img2pdf', 'scan', 'ocr', 'redact',
            'imagecollage', 'zipfiles', 'fileencrypt', 'hash',
          ]
    case 'image':
      return fileCount > 1
        ? [
            'img2pdf', 'imagecollage', 'convert', 'imageresize', 'shrink', 'wm',
            'exif', 'imageedit', 'background', 'social', 'shotframe', 'upscale', 'imagecolors',
            'exifview', 'aiwatermark', 'idcopy', 'passport', 'favicon', 'ki', 'scan', 'ocr',
            'redact', 'zipfiles', 'fileencrypt', 'hash',
          ]
        : [
            'convert', 'shrink', 'exif', 'imageresize', 'imageedit', 'background',
            'shotframe', 'wm', 'social', 'upscale', 'imagecolors', 'exifview', 'idcopy',
            'passport', 'favicon', 'ki', 'img2pdf', 'scan', 'ocr', 'redact',
            'imagecollage', 'zipfiles', 'fileencrypt', 'hash',
          ]
    case 'video':
      return [
        'videocompress', 'videotrim', 'videoframe', 'videoconvert', 'videomute', 'videogif',
        'videosocial', 'videoaudio', 'zipfiles', 'fileencrypt', 'hash',
      ]
    case 'audio':
      return ['voice', 'audioprocess', 'zipfiles', 'fileencrypt', 'hash']
    case 'csv':
      return fileCount > 1
        ? ['tablemerge', 'tableconvert', 'sheetconvert', 'diff', 'csv', 'zipfiles', 'hash']
        : ['csv', 'tableconvert', 'sheetconvert', 'tablemerge', 'diff', 'zipfiles', 'hash']
    case 'xlsx':
      return fileCount > 1
        ? ['tablemerge', 'sheetconvert', 'tableconvert', 'csv', 'diff', 'zipfiles', 'hash']
        : ['sheetconvert', 'tableconvert', 'tablemerge', 'csv', 'diff', 'zipfiles', 'hash']
    case 'json':
      return ['jsonformat', 'aichatexport', 'yamljson', 'tableconvert', 'diff', 'wordcount', 'regextester', 'jwtbase64', 'llmpack', 'zipfiles', 'hash']
    case 'xml':
      return ['erechnung', 'diff', 'unicodestrip', 'llmpack', 'zipfiles', 'hash']
    case 'sql':
      return ['sqlformat', 'diff', 'wordcount', 'regextester', 'llmpack', 'zipfiles', 'hash']
    case 'yaml':
      return ['yamljson', 'jsonformat', 'diff', 'wordcount', 'regextester', 'llmpack', 'zipfiles', 'hash']
    case 'cron':
      return ['cronparse', 'wordcount', 'diff', 'regextester']
    case 'uuid':
      return ['uuidgen', 'hash', 'diff', 'wordcount', 'qr']
    case 'color':
      return ['colorconvert', 'wordcount', 'diff']
    case 'markdown':
      return ['mdpdf', 'localsummarize', 'wordcount', 'llmpack', 'promptmask', 'unicodestrip', 'diff', 'regextester', 'zipfiles', 'hash']
    case 'jwt':
      return ['jwtbase64', 'jsonformat', 'diff', 'wordcount', 'hash']
    case 'url':
      return inspection.text && TRACKING_URL_PATTERN.test(inspection.text)
        ? ['linkclean', 'qr', 'jwtbase64', 'wordcount', 'diff', 'hash']
        : ['qr', 'linkclean', 'jwtbase64', 'wordcount', 'diff', 'hash']
    case 'docx':
      return ['docconvert', 'diff', 'zipfiles', 'hash']
    case 'zip':
      return ['zipfiles', 'aichatexport', 'chatwrapped', 'fileencrypt', 'hash']
    case 'text':
      return inspection.text !== undefined
        ? ['wordcount', 'promptmask', 'unicodestrip', 'mdpdf', 'regextester', 'diff', 'aiwatermark', 'localsummarize', 'jwtbase64', 'qr', 'jsonformat', 'yamljson', 'sqlformat', 'fileencrypt', 'hash']
        : ['wordcount', 'promptmask', 'unicodestrip', 'llmpack', 'diff', 'mdpdf', 'aiwatermark', 'localsummarize', 'regextester', 'jwtbase64', 'qr', 'jsonformat', 'yamljson', 'sqlformat', 'zipfiles', 'fileencrypt', 'hash']
    default:
      return ['fileencrypt', 'hash', 'zipfiles', 'diff']
  }
}

function fileExtension(name: string): string {
  const index = name.lastIndexOf('.')
  if (index <= 0) return ''
  return name.slice(index).toLowerCase()
}

function ascii(bytes: Uint8Array, start: number, length: number): string {
  let value = ''
  for (let i = start; i < start + length && i < bytes.length; i += 1) {
    value += String.fromCharCode(bytes[i])
  }
  return value
}
