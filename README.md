# WITHOUT.

**88 privacy-first local browser tools — 0 KB uploaded, zero cookies, strict CSP, works offline.**

Every file is processed directly on your device using WebAssembly, Canvas, WebCodecs, and pure TypeScript modules. Turn off Wi-Fi after loading and verify it yourself.

- **Live:** https://without.tools/ (English & German)
- **Self-Host:** One-command Docker / hardened Nginx (`port 8080`)
- **License:** [GNU AGPL-3.0](./LICENSE) (or [commercial license](./LICENSE-COMMERCIAL.md) for closed-source / white-label deployments)
- **Contact:** hello@without.tools

| Light | Dark |
| :---: | :---: |
| ![WITHOUT. light mode UI](docs/screenshots/manifest-light.png) | ![WITHOUT. dark mode UI](docs/screenshots/manifest-dark.png) |

---

## Quick Start (Self-Host with Docker)

```bash
git clone https://github.com/mrpatpat91/without-tools.git
cd calenhall-without
docker compose up -d --build
# Open http://localhost:8080
```

Runs an unprivileged Nginx 1.27 container with exact MIME types (`wasm`, `mjs`, `onnx`, `webp`, `woff2`, `webmanifest`), strict self-only Content Security Policy, and immutable asset caching. Set `WITHOUT_PORT` to bind a custom host port.

---

## Standout Tools (88 Total · EN & DE)

| Area | Highlights |
| --- | --- |
| **AI & Provenance** | **AI Watermark & C2PA Lab** (lossless C2PA/XMP/RDF stripping for PNG, JPG, WebP, SVG & PDF + 4-gram text disruption), **AI Chat Export → Markdown** (Claude & ChatGPT `.json`/`.zip` with Artifacts & Obsidian YAML), **Prompt PII Anonymizer**, **Hidden Unicode Cleaner**, **LLM Context Packager**, **Local Summarizer** |
| **PDF** | **Merge PDFs** (auto-normalizes mismatched page sizes & rotations with lossless copy when sizes match), **Split PDF** (incl. 1-click 100-page Claude visual-safe chunks), **Compress PDF** (structure-preserving first), **True Redaction** (rasterized + metadata stripped), **Sign**, **Fill Forms**, **Local OCR (Tesseract)**, **PDF ↔ Word / Excel / JPG / PDF-A**, **Password (qpdf WASM)** |
| **Documents & Data** | **Document Converter** (`DOCX`, `ODT`, `RTF`, `PPTX`, `EPUB`, `HTML`, `MD`, `TXT` → `PDF`, `MD`, `DOCX`, `HTML`, `TXT`), **Spreadsheet Converter** (`XLSX`, `XLS`, `XLSB`, `ODS`, `FODS`, `CSV`, `TSV`, `XML`, `HTML`, `JSON` → 9 formats incl. Markdown & SQL `INSERT`), **Table Analysis & Merge**, **E-Invoice Viewer (XRechnung / ZUGFeRD)**, **SEPA GiroCode QR** |
| **Images** | **Convert** (`HEIC`/`HEIF`, `JPG`, `PNG`, `WebP`, `AVIF`, `BMP`, `GIF`, `TIFF`), **Target-KB Shrink**, **Lossless EXIF Stripper**, **Local AI Background Removal (TF.js)**, **2× / 4× Neural Upscale (AMD SESR ONNX)**, **Document Scanner**, **Biometric Passport Sheet**, **ID Copy Redaction**, **Favicon Set (ICO + PNG + Manifest)** |
| **Video & Audio** | **Local Whisper Speech-to-Text (`whisper.cpp` WASM)**, **Compress / Convert / Trim / Mute / GIF / Social Crop**, **Frame Extractor**, **Audio Processor**, **Screen Recorder** |
| **Dev & Security** | **AES-256-GCM File Vault (`.without`)**, **`.env` Secret Scanner**, **Tracking-Link Cleaner**, **JSON / YAML / TOML / SQL Formatters**, **JWT / Base64**, **Regex Tester**, **SHA-256 Hash**, **Browser Privacy Check** |

See the full machine-readable catalog at [`public/tools.json`](./public/tools.json) and [`public/llms.txt`](./public/llms.txt).

---

## Security & Privacy Guarantees

- **0 KB uploaded:** No backend, no accounts, no cookies, no analytics scripts on production pages.
- **Strict self-only CSP:** Static security audit (`npm run audit:security`) fails the build on forbidden DOM sinks, dynamic code execution, inline event handlers, inline scripts, or inline style attributes.
- **Exact runtime & supply-chain audits:** `npm run audit:runtime`, `audit:legacy-runtime`, `audit:person-background`, and `audit:pdf-sign-font` verify every emitted HTML page, asset hash, license notice, and dependency boundary.
- **Offline PWA:** Service worker caches the shell and tool modules after the first visit; large WASM/ML models (`OCR`, `Whisper`, `Upscale`, `Background`) load lazily on demand and cache locally.

---

## Local Development

Requires **Node.js >= 20.19** (or >= 22.12).

```bash
npm ci
npm run dev          # Starts Vite dev server after syncing local assets & catalog
```

### Verification Suite

```bash
npm test             # 162 Vitest suites + 25 Node contract checks
npm run build        # Assets, catalog, core check, tsc, Vite build, 196 static HTML pages & audits
npm run audit:runtime
```

Browser E2E smoke tests (headless Chromium):

```bash
node scripts/all-tools-browser-smoke.mjs --interactive-only
```

---

## Project Layout

```text
src/
  tools/             # 88 lazy-loaded tool UI modules
  utils/             # Pure TypeScript engines & unit tests
  workers/           # Dedicated Web Workers (PDF, CSV/table, ZIP, hash)
  content/           # Static bilingual guides (AI labeling & watermarking)
  style.css          # Single Manifest-styled design system (light + dark)
public/
  tools.json         # Canonical bilingual catalog (single source of truth)
  llms.txt           # Generated English agent index
scripts/             # Static page generator, catalog sync, security & runtime audits
deploy/              # Hardened Nginx config for Docker self-hosting
packages/core/       # Shared core modules & migration matrix
ios/                 # Companion native Swift iOS app
```

---

## Licensing (Dual License)

| Usage | License |
| --- | --- |
| Personal, educational, open-source & self-hosted deployments complying with AGPL-3.0 | **GNU AGPL-3.0-only** — see [`LICENSE`](./LICENSE) |
| Proprietary embedding, white-label, or closed-source internal modifications without AGPL-3.0 source disclosure | **Commercial License** — see [`LICENSE-COMMERCIAL.md`](./LICENSE-COMMERCIAL.md) |

Third-party runtime licenses and provenance are documented in [`THIRD_PARTY_LICENSES.md`](./THIRD_PARTY_LICENSES.md), [`docs/vendored.md`](./docs/vendored.md), and the generated `dist/THIRD_PARTY_NOTICES.txt`.

---

## Contributing & Security

- Contributions are welcome — see [`CONTRIBUTING.md`](./CONTRIBUTING.md).
- To report a security issue privately, see [`SECURITY.md`](./SECURITY.md) or email **hello@without.tools**.
