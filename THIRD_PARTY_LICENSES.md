# Drittanbieter-Lizenzen

Stand: 11. August 2026, `package-lock.json`. Diese Übersicht ersetzt weder die vollständigen Lizenztexte noch eine rechtliche Prüfung. `npm run licenses:notices` erzeugt aus dem installierten Produktionsbaum zusätzlich `dist/THIRD_PARTY_NOTICES.txt` mit den paketlokalen Lizenz- und Hinweisdokumenten.

## Vor einem öffentlichen Release

Die folgenden FFmpeg- und IMG.LY-Hinweise beschreiben ausschließlich frühere
Web-Releases. Der aktuelle Build liefert weder diese Laufzeiten noch ihre Modelle,
Worker, Medienwerkzeuge oder ein aktuelles Quellveröffentlichungsarchiv aus. Das vorhandene
historische Compliance-Archiv bleibt separat und unverändert für die zugesagte
Aufbewahrungsfrist erhalten.

Das Hochskalierungswerkzeug verwendet AMDs fest gepinntes RyzenAI-**SESR**-Modell (`bad8fad865bfb9cc88f72818c7079c6667de4d51`, `sesr_nchw_fp32.onnx`) unter **Apache-2.0**. Die unveränderte AMD-Modellkarte, Lizenztext, Modell- und Runtime-Hashes sowie die ONNX-Runtime-/Eigen-/Emscripten-/emsdk-Evidenz liegen im Repository. Das Modell arbeitet lokal als feste 256×256-zu-512×512-CPU-/WASM-Inferenz. Der ältere Real-ESRGAN-Checkpoint bleibt wegen seiner ungeklärten separaten Rechte ausgeschlossen und ist kein Fallback.

## Kostenlose Nutzung, Werbung und Codec-Patente

Frühere GPL-/AGPL- und Codec-Hinweise betreffen ausschließlich die getrennt aufbewahrten historischen Releases. Sie beschreiben keine Komponente des aktuellen Web-Builds und keinen aktuellen Quellveröffentlichungsprozess.

## Direkt installierte Produktionspakete

| Paket | Version | Lizenz laut Paket | Verwendung / Status |
| --- | --- | --- | --- |
| `@jsquash/avif` | 2.1.1 | Apache-2.0 | lokales AVIF-Decoding und direkter Single-Thread-Encoder |
| `@jsquash/webp` | 1.5.0 | Apache-2.0 (libwebp: BSD-3-Clause) | Single-Thread-WebP-Encoder im eigenen Encode-Worker; Safari-Fallback, da WebKit WebP nicht per Canvas kodieren kann |
| `libheif` + `libde265` (vendored in `src/vendor/libheif/`) | 1.23.7 / 1.1.3 | LGPL-3.0 (vollständige Texte in `src/vendor/libheif/licenses/` und `THIRD_PARTY_NOTICES.txt`) | browserübergreifendes HEIC/HEIF-Decoding in Chrome, Edge und Firefox (inkl. 10-Bit-4:4:4-RExt-iPhone-Screenshots); separat und erst bei Bedarf geladenes Single-Thread-WASM ohne dynamische Codeerzeugung (`DYNAMIC_EXECUTION=0`) |
| `mp4box` | 0.5.3 | BSD-3-Clause | lokales MP4/MOV-Demuxing für die WebCodecs-Video-Engine sowie verlustfreies Stummschalten/Schneiden |
| `mp4-muxer` | 5.2.1 | MIT | lokales Schreiben von MP4/M4A (H.264/AAC/Opus) aus WebCodecs bzw. kopierten Paketen |
| `webm-muxer` | 5.1.1 | MIT | lokales Schreiben von WebM (VP8/VP9/Opus) aus WebCodecs |
| `@tensorflow/tfjs-core` | 4.22.0 | Apache-2.0 | ausgelieferte lokale WebGL-Laufzeit für Personen-Hintergrundentfernung (erst nach explizitem Klick) |
| `@tensorflow/tfjs-converter` | 4.22.0 | Apache-2.0 | ausgelieferter Modell-Konverter für das gehashte Personenmodell (332 KB, Apache-2.0) |
| `@tensorflow/tfjs-backend-webgl` und `@tensorflow/tfjs-backend-cpu` | 4.22.0 | Apache-2.0 | ausgeliefertes WebGL-Backend für die lokale Personen-Hintergrundentfernung |
| TFJS-Transitivabschluss: `@types/long`, beide `@types/offscreencanvas`, `@types/seedrandom`, `seedrandom`, verschachteltes `node-fetch@2.6.13`, `whatwg-url`, `tr46` | gesperrte Versionen | MIT | vollständiger 15-Paket-Abschluss der behaltenen Source-/Test-Evidenz; nicht im Produktionsbundle |
| TFJS-Transitivabschluss: verschachteltes `long@4` | 4.0.0 | Apache-2.0 | ausschließlich TFJS-Abschluss |
| TFJS-Transitivabschluss: `@webgpu/types` / `webidl-conversions` | 0.1.38 / 3.0.1 | BSD-3-Clause / BSD-2-Clause | vollständiger gesperrter Source-/Test-Abschluss; nicht im Produktionsbundle |
| `@pdf-lib/fontkit` | 1.1.1 | MIT | Einbettung lokaler Unicode-Schriften in PDF |
| `pdf-lib` | 1.17.1 | MIT | PDFs erzeugen, zusammenführen, Formulare und Seiten schreiben |
| `pdfjs-dist` | 5.4.149 | Apache-2.0 | PDF-Seiten lesen, rendern und Thumbnails erzeugen |
| `qrcode` | 1.5.4 | MIT | lokale QR-Code-Erzeugung |
| `exifr` | 7.1.3 | MIT | lokale EXIF-Auswertung |
| `sortablejs` | 1.15.6 | MIT | Touch-Drag-Sortierung von PDF-Seiten |
| `fflate` | 0.8.3 | MIT | ZIP-Komprimierung und -Dekomprimierung |
| `diff` | 9.0.0 | BSD-3-Clause | Wortvergleich im Datei-Diff |
| `xlsx` | 0.20.3 | Apache-2.0 | SheetJS Community Edition vom fest gepinnten offiziellen Tarball; lokale XLSX-Verarbeitung |
| `@duckdb/duckdb-wasm` | 1.32.0 | MIT | installiert, aber CSP-inkompatible Worker werden nicht gebaut oder ausgeliefert; CSV-Analyse nutzt einen begrenzten First-Party-UTF-8-Parser ohne SQL oder WASM, Tabellen-Zusammenführen den begrenzten SheetJS-/First-Party-Worker |
| `onnxruntime-common` | 1.21.0 | MIT | ausgelieferte JavaScript-Laufzeitbasis für Hochskalieren |
| `onnxruntime-web` | 1.21.0 | MIT | ausgelieferte JavaScript-API mit getrennten, gehashten CPU-/WASM-Single-Thread-Kernen für AMD SESR; npm-Thread-/WebGPU-Dateien werden nicht ausgeliefert |
| `tesseract.js` | 6.0.1 | Apache-2.0 | lokaler Client und exakt gehashter CSP-Patch des dedizierten OCR-Workers |
| `@tesseract.js-data/deu` | 1.0.0 | MIT laut npm-Paketmetadaten; zugrunde liegende Daten Apache-2.0 | ausgelieferte deutsche `best_int`-OCR-Daten; beide Lizenzebenen sind dokumentiert |
| `@tesseract.js-data/eng` | 1.0.0 | MIT laut npm-Paketmetadaten; zugrunde liegende Daten Apache-2.0 | ausgelieferte englische `best_int`-OCR-Daten; beide Lizenzebenen sind dokumentiert |

`heic2any` und `@techstark/opencv-js` wurden aus `package.json` und `package-lock.json` entfernt. HEIC/HEIF wird browserübergreifend über `libheif-js` (LGPL-3.0 Single-Thread-WASM, siehe Tabelle oben) sowie native Browser-Dekodierung unterstützt; der Scanner nutzt eine eigene reine TypeScript-Perspektivkorrektur ohne OpenCV.

## Vendorte Dateien

| Komponente | Version / Quelle | Lizenz | Status |
| --- | --- | --- | --- |
| qpdf-WASM | qpdf 12.3.2, Wrapper-Commit `2632f44facb835e199600b22f7b10818cb8b63b8` | qpdf Apache-2.0; Wrapper MIT; weitere Emscripten-/Bibliothekstexte lokal | ausgeliefert für PDF-Passwörter; Herkunft in `src/vendor/qpdf/PROVENANCE.txt` |
| `sRGB2014.icc` | ICC 2015, unverändert aus Qt 6.8.3 | ICC-Profillizenz | ausgeliefert/eingebettet für PDF/A-Vorbereitung; Herkunft in `src/vendor/icc/` |
| Noto Sans Regular/Bold | Noto-Commit `c971829a87e7920f960e7277c3dafd9bedd3c601` | SIL OFL-1.1 | ausgeliefert für Lebenslauf-PDFs; Herkunft in `src/vendor/cv/` |
| Roboto Regular | offizieller `googlefonts/roboto-2`-Commit `38062f4b4a0be4346d07a928408da21602545e9e` | Apache-2.0 | lokal und ohne Runtime-Fontabruf in die PDF-Signiermodule eingebettet; im Ergebnis-PDF nur als Subset für aktivierte Datums-/Ortstexte, Herkunft in `src/vendor/pdf-sign/PROVENANCE.txt` |
| AMD RyzenAI SESR ONNX | AMD-Modellrevision `bad8fad865bfb9cc88f72818c7079c6667de4d51`, `sesr_nchw_fp32.onnx`, ONNX Opset 19 | Apache-2.0, explizit in der unveränderten AMD-Modellkarte deklariert | ausgeliefertes lokales 2×-Modell mit 256×256 NCHW-Eingabe und 512×512-Ausgabe; Herkunft, Modellkarte und Byte-Hash in `src/vendor/upscale/PROVENANCE.txt` |
| ONNX Runtime Web | ONNX Runtime v1.21.0, Commit `e0b66cad282043d4377cea5269083f17771b6dfc` | MIT; transitive Hinweise lokal | ausgelieferter eigener SIMD-Single-Thread-WASM-/JSEP-Build ohne SharedArrayBuffer oder pthread; CPU-Ausführung, Herkunft in `src/vendor/onnxruntime/v1.21.0-jsep-single-thread/PROVENANCE.txt` |
| Tesseract OCR | `tesseract.js` 6.0.1, `tesseract.js-core` 6.1.2 und DE/EN-Daten 1.0.0 | Apache-2.0 für Client/Core und die zugrunde liegenden Trainingsdaten; die npm-Datenpakete deklarieren zusätzlich MIT | ausgelieferter, gehashter Single-Thread-LSTM-Kern ohne eigenen IndexedDB-Sprachcache; Herkunft und Patch in `src/vendor/tesseract/PROVENANCE.txt` |
| MediaPipe Selfie Segmentation TFJS-Modell | allgemeines Artefakt, Modellkarte vom 6. Mai 2021 | Apache-2.0 laut unveränderter offizieller Modellkarte | ausgeliefert unter `/vendor/person-background/general-a5d7ce9e/` (332 KB, erst nach Klick geladen) für die lokale Personen-Hintergrundentfernung im Web; iOS verwendet zusätzlich Apples natives Vision-Framework |
| Person-background-Regressionstestbild | Keith Vaughton, `Person walking across street` | CC BY 2.0, vollständiger Lizenztext und erforderliche Namensnennung in `src/fixtures/person-background/` | ausschließlich nicht ausgelieferte Aktivierungs-Regression; nicht in `public/` oder `dist/` |
| Lokale Sprachlaufzeit | `ggml-org/whisper.cpp` v1.9.2 Commit `306c88f4d1286aec1bf96e544632897886af5501`; genau ein multilingualer Tiny-Q5_1-Artifact | whisper.cpp/ggml und OpenAI Whisper MIT; Emscripten MIT/UIUC; LLVM libc++/libc++abi/compiler-rt Apache-2.0 mit LLVM-Exception; musl MIT | Produktive Same-Origin-Dateien unter `vendor/local-speech/whispercpp-v1.9.2-tiny-818710568da3ca15/`. Exakte Hashes, Toolchain-/Konvertierungsherkunft und vollständige Hinweise liegen in `PROVENANCE.txt`, `NOTICE.txt` und `licenses/`; die permissiven Lizenzen begründen keine Copyleft-Quellveröffentlichungspflicht. |

Exakte Dateigrößen, SHA-256, Upstream-Quellen und der produktiv/zurückgestellt-Status aller WASM-, Modell-, Font- und Profilartefakte stehen in [`docs/vendored.md`](./docs/vendored.md). Der Runtime-Audit lässt keine zurückgestellte Binärdatei in `dist/` zu.

## Laufzeitintegrationen

Diese Integrationen sind keine npm-Abhängigkeiten der Webanwendung und erhalten keine Nutzdateien:

| Dienst | Lizenz / Vertrag | Verwendung |
| --- | --- | --- |
| EthicalAds Client | MIT laut `readthedocs/ethical-ad-client` plus separater Publisher-Vertrag | standardmäßig deaktiviert und nicht von der CSP erlaubt; erst nach ausdrücklicher Freigabe genau ein kontextbezogener Slot nach einem Ergebnis |

## Build- und Testpakete

| Paket | Version | Lizenz | Verwendung |
| --- | --- | --- | --- |
| Vite | 8.2.1 | MIT | Bundling, Entwicklungs- und Preview-Server |
| TypeScript | 6.0.3 | Apache-2.0 | Typprüfung und Kompilierung |
| `vite-plugin-pwa` | 1.3.0 | MIT | Manifest- und Service-Worker-Build |
| `workbox-window` | 7.4.1 | MIT | Service-Worker-Registrierung und Update-Hinweis |
| Vitest | 3.2.6 | MIT | Tests |
| `@types/qrcode` | 1.5.6 | MIT | TypeScript-Typen |
| `@types/sortablejs` | 1.15.8 | MIT | TypeScript-Typen |

## Release-Prüfung

```sh
npm ci
npm run licenses:report
npm run build
npm run audit:runtime
npm audit --audit-level=critical
```

`npm ci` ist der einzige unterstützte Installationsweg; `.npmrc` deaktiviert Paket-Lifecycle-Skripte. Das Lockfile enthält exakte transitive Versionen und Integritätswerte. Beim dokumentierten Build vom 9. August 2026 meldete npm **0 vulnerabilities**.

Die erzeugten Notices, diese Übersicht, `docs/vendored.md`, die tatsächlich in `dist/` enthaltenen Dateien sowie etwaige korrespondierende Source-Angebote müssen gemeinsam mit jedem Release archiviert werden.

## Nicht enthalten

- Ghostscript / Ghostscript-WASM: nicht installiert und nicht verwendet.
- C2PA: **Signierung** (Zertifikat/Signierlogik) ist nicht implementiert; **Prüfung und verlustfreies Entfernen** vorhandener C2PA-/Content-Credentials-Container in PNG, JPG, WebP, SVG und PDF sind in `aiwatermark` lokal umgesetzt.
- Sentry oder andere Fehlerreporter: nicht enthalten.
- externe Fonts oder Icon-CDNs: nicht enthalten.
