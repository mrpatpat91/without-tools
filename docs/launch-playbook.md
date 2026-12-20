# without.tools — Launch & Monetization Playbook

Kompakter, direkt umsetzbarer Launch- und Vermarktungsplan für **without.tools** (75 lokale Browser-Tools, 0 KB Upload, AI Prompt Anonymizer & Re-Hydrator, LLM Context Packager, XRechnung/ZUGFeRD E-Rechnung Viewer, Hidden Unicode Inspector, WebCodecs-Video, HEIC in Chrome, qpdf-WASM, lokales Whisper, destruktives PDF-Schwärzen, 1-Click Tool-Chaining, Live-„0 KB Uploaded“-Proof-Inspector mit interaktiver Flugmodus-Challenge, Self-Hosted Docker-Image & native iOS SwiftUI App).

---

## 1. Launch-Reihenfolge & Timing

1. **Tag 1 (Di–Do, 14:30–15:30 CET / 08:30–09:30 EST):** `Show HN` (höchster technischer Multiplikator + Backlinks).
2. **Tag 1 (+2 Std.):** X/Twitter-Thread mit dem 20-Sekunden-„Flugmodus“-Demo-Video.
3. **Tag 2 (Vormittag CET):** `r/de_EDV` (DACH-Kernzielgruppe, hohe DSGVO-Sensibilität) + `r/selfhosted` (abends CET / vormittags EST).
4. **Tag 3–4:** `r/privacy`, `r/InternetIsBeautiful` und `r/SideProject` (nicht am selben Tag cross-posten, um Spam-Filter zu vermeiden).
5. **Ab Woche 2:** DACH B2B-Outreach (Steuerberater, Kanzleien, Mittelstand) für die **Self-Hosted DSGVO Edition (€490/Jahr)**.

---

## 2. Show HN (EN — Ready to Paste)

### Titel (max. 80 Zeichen)
`Show HN: without.tools – 75 local-first file tools (0 KB uploaded, verifiable)`

### Erster Kommentar (direkt nach dem Posten veröffentlichen)
```text
Hi HN,

I built without.tools — a collection of 75 file & AI-workflow tools (PDF, images, video, audio, CSV/Excel, E-Rechnung, prompt anonymizer, LLM context packager, dev utilities) that run 100% locally in your browser with zero server uploads.

A few technical details that might be interesting here:

1. Verifiable "0 KB uploaded" proof + Airplane Mode Challenge: Instead of asking you to trust a privacy policy, there is an interactive Network Proof inspector in the UI backed by `performance.getEntriesByType('resource')` that classifies every request as same-origin vs. external — click "Start Offline Test", flip on Airplane Mode mid-session, and watch it switch live to a verified offline badge while all 75 tools keep working.
2. Destructive PDF redaction: Unlike tools that just draw a black rectangle over text, our PDF redaction rasterizes/strips the underlying text layer so redacted text cannot be copy-pasted out.
3. Heavy local engines:
   - qpdf compiled to WASM for PDF encryption/decryption/linearization
   - WebCodecs for local video compression, trimming, muting, and GIF export (no server FFmpeg)
   - Local HEIC decoding in Chrome/Firefox
   - Whisper running locally in WebAssembly for speech-to-text
4. 2026 local AI & DACH flagship tools:
   - AI Prompt Anonymizer & 1-Click Re-Hydrator (`promptmask`): masks names, emails, IBANs, and API keys before pasting into ChatGPT/Claude, then re-hydrates the LLM reply locally.
   - LLM Context Packager + Token Counter (`llmpack`): bundles project files into clean XML/Markdown with live token budgets.
   - XRechnung / ZUGFeRD E-Rechnung Viewer → PDF (`erechnung`): parses German EN16931 XML invoices locally and exports clean PDFs.
   - Hidden Unicode / AI-Artifact Inspector (`unicodestrip`): reveals and strips zero-width watermarks and invisible characters.
5. 1-click tool chaining: When a tool produces a local `blob:` result (e.g., compressed PDF or converted image), you can pass it directly to the next tool ("Continue with → Sign / Password / Redact") via IndexedDB without downloading and re-uploading.
6. Self-hosted & native: Ships as a `read_only` Docker container with a strict CSP (zero external network calls) plus a companion native iOS SwiftUI app.

Happy to answer questions on WASM memory limits, WebCodecs quirks across browsers, or keeping 75 tools fast without bloating the initial bundle.
```

---

## 3. Reddit-Posts (Authentisch & Subreddit-konform)

### A) `r/selfhosted` (EN)
**Titel:** `without.tools – 75 local-first PDF, image, video & audio tools in a read-only Docker container (strict CSP, 0 external calls)`

```text
I wanted a single self-hostable Swiss Army knife for everyday file tasks (PDF redaction/signing/compression, HEIC conversion, WebCodecs video trimming, Whisper transcription, CSV/Excel conversion) that I could drop on my homelab or recommend to non-technical family members without worrying about data leaving the device.

Highlights for self-hosters:
- Runs as a static, `read_only: true` Docker container — no database, no backend worker queue, no temp files on disk.
- Strict Content-Security-Policy blocking external network calls.
- Built-in live "0 KB Uploaded" Network Proof inspector in the UI so users can verify same-origin-only requests (or just turn off Wi-Fi and keep using it).
- 1-click chaining between tools (e.g., Compress PDF -> Sign -> Password protect) completely in-browser.

Live demo: https://without.tools
Would love feedback on the Docker setup and which self-hosted workflows are still missing.
```

### B) `r/privacy` (EN)
**Titel:** `I built a verifiable zero-upload alternative to online PDF/image/video converters (75 tools, works offline)`

```text
Most "free online PDF/image converters" upload your contracts, IDs, or photos to third-party servers. Even when they promise "deleted after 1 hour", you can't verify it.

I built without.tools (75 tools: PDF redaction that actually strips the text layer, AI Prompt Anonymizer & Re-Hydrator, EXIF removal, qpdf password protection, HEIC conversion, local Whisper transcription, WebCodecs video compression) where every byte stays on your machine.

Two things I focused on for verifiability:
- Built-in Network Proof inspector: inspects `performance.getEntriesByType('resource')` live in the UI to show 0 external requests and 0 KB uploaded.
- Offline-first: turn off Wi-Fi after loading the page and the tools keep running.

Link: https://without.tools
```

### C) `r/de_EDV` (DE)
**Titel:** `Ich habe 75 lokale Browser-Tools gebaut (PDF schwärzen, XRechnung, Prompt-Anonymizer, HEIC, Video, Whisper) – 0 KB Upload, Flugmodus-Test & Docker`

```text
Hallo zusammen,

mich hat es lange genervt, dass Kolleg:innen und Bekannte für simple Aufgaben (PDF komprimieren, Ausweiskopie schwärzen, iPhone-HEIC umwandeln, Video kürzen, XRechnung öffnen) sensible Dateien bei irgendwelchen Gratis-Online-Konvertern hochladen.

Deshalb habe ich without.tools gebaut — 75 Tools, die zu 100 % lokal im Browser laufen (WebAssembly, WebCodecs, Web Worker):
- PDF: Echtes destruktives Schwärzen (Textebene wird entfernt, nicht nur übermalt), Signieren, Passwortschutz via qpdf-WASM, OCR, Komprimieren
- Bilder: HEIC-Konvertierung auch in Chrome, Zielgröße in KB, EXIF/GPS entfernen, Wasserzeichen
- Video & Audio: Lokales Komprimieren/Schneiden via WebCodecs, Sprache-zu-Text lokal mit Whisper
- 1-Klick-Verkettung: Ergebnis direkt ans nächste Tool weitergeben (z. B. PDF komprimieren -> unterschreiben -> Passwort setzen)

Statt „Vertrau unserer Datenschutzerklärung“ gibt es direkt in der UI einen Live-Netzwerkbeweis (prüft `performance.getEntriesByType('resource')` auf 0 externe Anfragen) — und man kann einfach das WLAN ausschalten und weiterarbeiten.

Läuft auch als `read_only` Docker-Container mit strikter CSP für eigene Server / Firmennetze, plus native iOS-App.

Link: https://without.tools — Feedback aus der Praxis ist sehr willkommen!
```

### D) `r/InternetIsBeautiful` (EN)
**Titel:** `without.tools – 75 file tools (PDF, video, audio, images, AI privacy) that run 100% in your browser even in Airplane Mode`

*(Hinweis: `r/InternetIsBeautiful` ist ein Link-Post ohne Body-Text; kurzen, sachlichen Kommentar mit den 3 spannendsten Features direkt darunter setzen.)*

### E) `r/SideProject` (EN)
**Titel:** `Built 75 local-first browser tools (no server uploads) with 1-click tool chaining & an interactive Airplane Mode proof challenge`

```text
After months of building, I'm launching without.tools — 75 local-first tools for PDFs, images, video, audio, AI workflows, and data.

What makes it different from typical wrapper sites:
- Zero backend processing: qpdf WASM, WebCodecs video, local HEIC in Chrome, local Whisper transcription.
- Live "0 KB uploaded" proof inspector inside the app so skeptical users can verify zero external requests in 1 click.
- 1-click tool chaining: finish compressing a PDF and jump straight to Sign or Redact without saving/re-uploading.
- Also ships as a self-hosted Docker container (aimed at privacy-conscious teams) and a native iOS SwiftUI app.

Would love your thoughts on the UX and positioning!
https://without.tools
```

---

## 4. X / Twitter Viral Post + 20-Sekunden-„Flugmodus“-Video

### Post-Text (EN — mit angehängtem 20s Video)
```text
Stop uploading your contracts, IDs, and photos to random "free online converters."

I built 75 file & AI-privacy tools that run 100% locally in your browser — and you can prove it yourself in 2 seconds:

1. Open without.tools
2. Click "Start Offline Test" & turn ON Airplane Mode ✈️
3. Watch the live VERIFIED OFFLINE badge flip green, then redact a PDF, mask a ChatGPT prompt, or convert HEIC.

0 KB uploaded. 0 accounts. Works offline.
```

### Shot-List: 20-Sekunden-Demo-Video (Screen-Recording, 1080p, 60fps, kein Gelaber)
- **0:00–0:03:** `without.tools` öffnen, kurz über die Tool-Auswahl fahren. Text-Overlay: *"75 file tools. 0 KB uploaded."*
- **0:03–0:06:** Klick auf den **„0 KB Uploaded“ Network Proof Inspector** → Klick auf **"Start Offline Test"** (aktiver Warte-Status: *"Listening for offline status — turn off Wi-Fi now …"*).
- **0:06–0:09:** macOS/iOS Kontrollzentrum öffnen → **WLAN ausschalten / Flugmodus AN** → Live-Umschaltung auf das fette grüne Badge: **`VERIFIED OFFLINE — 0 KB uploaded · 0 external requests · All 75 tools keep working`** + Zeitstempel + *"Copy proof for X / Reddit"*.
- **0:09–0:14:** Sensible PDF-Datei per Drag & Drop reinziehen → Bereich schwärzen → Exportieren (weiterhin im Flugmodus!).
- **0:14–0:17:** Klick auf **"Continue with → Sign"** (1-Click Tool-Chaining!) → Datei ist sofort geladen, Unterschrift drauf.
- **0:17–0:20:** Endcard: `without.tools — Free in browser · Self-Hosted Docker · iOS App`.

---

## 5. DACH B2B Outreach (Self-Hosted DSGVO Edition — €490/Jahr)

### Template 1: LinkedIn-Nachricht (Steuerberater / Rechtsanwälte / Datenschutzbeauftragte)
**Betreff (bei InMail):** Kurze Frage zu Online-PDF-Tools in Ihrer Kanzlei

```text
Hallo [Vorname/Nachname],

kurze Frage aus der Praxis: Wie verhindern Sie aktuell, dass Mitarbeitende für schnelle Aufgaben (PDF verkleinern, Ausweiskopien schwärzen, Mandantenfotos umwandeln) kostenlose Online-Konverter nutzen?

Genau für dieses DSGVO-Risiko haben wir without.tools entwickelt: 75 Datei-Tools (inkl. XRechnung/ZUGFeRD E-Rechnung Viewer → PDF, AI Prompt Anonymizer, PDF-Schwärzung mit echter Entfernung der Textebene, Signatur, Passwortschutz, OCR, HEIC, Video/Audio), die zu 100 % lokal im Browser laufen — ohne einen einzigen Byte Upload.

Für Kanzleien und Mittelstand gibt es die Self-Hosted DSGVO Edition als read-only Docker-Container für das eigene Intranet (€490/Jahr, unbegrenzte Nutzer, kein AV-Vertrag nötig, da keine Daten abfließen).

Darf ich Ihnen einen kurzen Link zum Live-Test (funktioniert auch im Flugmodus) schicken?

Viele Grüße
[Dein Name]
```

### Template 2: Cold-Email (IT-Leitung / Geschäftsführung Mittelstand)
**Betreff:** Schatten-IT bei PDF- & Datei-Tools in 5 Minuten abschalten (DSGVO / On-Prem)

```text
Hallo [Vorname/Nachname],

in fast jedem Unternehmen landen täglich Verträge, Lohnabrechnungen oder Ausweiskopien bei werbefinanzierten Online-PDF-Tools – schlicht weil Mitarbeitende schnell eine Datei verkleinern, zusammenfügen oder schwärzen müssen.

Mit without.tools (Self-Hosted DSGVO Edition) stellen Sie Ihrem gesamten Team 75 Werkzeuge für PDF, E-Rechnung (XRechnung/ZUGFeRD), KI-Prompt-Anonymisierung, Bilder, Video, Audio und Tabellen bereit – komplett lokal im Browser ausgeführt:

- 0 KB Upload: Alle Berechnungen laufen per WebAssembly direkt auf dem Endgerät (inkl. Live-Netzwerkbeweis in der Oberfläche).
- Echtes PDF-Schwärzen: Entfernt die Textebene zuverlässig statt nur schwarze Balken darüberzulegen.
- Minimaler IT-Aufwand: Ein einziger read-only Docker-Container mit strikter CSP, keine Datenbank, keine Wartung.
- Transparente Lizenz: €490/Jahr pauschal für das gesamte Unternehmen (unbegrenzte Arbeitsplätze, kein AVV erforderlich).

Testen Sie die Web-Version gern direkt selbst – schalten Sie nach dem Laden einfach das WLAN aus: https://without.tools

Soll ich Ihnen die Docker-Compose-Datei für einen unverbindlichen 14-Tage-Test in Ihrem Netz zusenden?

Beste Grüße
[Dein Name]
```

---

## 6. Virale Launch-Hooks für die 4 Flagship-Trend-Tools 2026 (Ready to Paste)

### A) AI Prompt Anonymizer & 1-Click Re-Hydrator (`promptmask` — X, LinkedIn, HN, Reddit)
**Hook (EN — X / LinkedIn / `r/ChatGPT` / `r/ClaudeAI`):**
```text
Everyone pastes client names, IBANs, contracts, and API keys straight into ChatGPT/Claude — and hopes for the best.

I built a 100% local AI Prompt Anonymizer & 1-Click Re-Hydrator:
1. Paste sensitive text → names, emails, IBANs, IPs & keys become `[PERSON_1]`, `[IBAN_1]`, `[EMAIL_1]` locally in your browser.
2. Send the clean prompt to ChatGPT/Claude.
3. Paste the AI reply back → 1 click re-hydrates the real values on your device.

0 KB uploaded. Works in Airplane Mode: https://without.tools/#promptmask
```

### B) LLM Context Packager + Token Counter (`llmpack` — Students & Devs auf X / `r/LocalLLaMA` / `r/programming`)
**Hook (EN — X / Reddit):**
```text
Stop manually copy-pasting 14 files into ChatGPT or Claude just to debug one feature.

Drop your files into `without.tools/#llmpack`:
- Packages code, docs, or lecture notes into clean XML/Markdown with file tree headers
- Live token counter + context window budget check (GPT / Claude / Gemini)
- Runs 100% locally in your browser — your repo never touches a third-party server.

Free, no login, works offline: https://without.tools/#llmpack
```

### C) XRechnung / ZUGFeRD E-Rechnung Viewer → PDF (`erechnung` — DACH SEO + Steuerberater/Freelancer B2B)
**Hook (DE — LinkedIn / `r/Finanzen` / `r/selbststaendig` / Steuerberater-Outreach):**
```text
Seit der E-Rechnungspflicht bekommen Freelancer, KMU und Kanzleien ständig rohe XRechnung-XML-Dateien — und laden sensible Rechnungsdaten bei irgendwelchen Online-Viewern hoch.

Mit https://without.tools/#erechnung öffnest du XRechnung- & ZUGFeRD-Dateien komplett lokal im Browser und exportierst sie mit 1 Klick als sauberes PDF:
- 0 KB Upload (funktioniert sogar im Flugmodus)
- Kein Account, keine Cloud, 100 % DSGVO-konform
- Ideal für Steuerberater, Buchhaltung & Selbstständige (auch als Self-Hosted Docker fürs Intranet).
```

### D) Hidden Unicode / AI-Artifact Inspector (`unicodestrip` — X / TikTok 15s Short-Clip Hook)
**Hook (EN — X / TikTok / Reels):**
```text
Did you know AI-generated text and copy-pasted web snippets often hide invisible zero-width spaces, soft hyphens, and non-breaking Unicode characters?

Paste any text into https://without.tools/#unicodestrip:
- Highlights every hidden Unicode / AI artifact in real time
- Strips invisible characters in 1 click without touching your formatting
- 100% local in your browser (0 KB uploaded).
```
