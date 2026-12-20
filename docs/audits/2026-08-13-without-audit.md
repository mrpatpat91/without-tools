# WITHOUT. Product-/Engineering-Audit — 13. August 2026

## Ergebnis vor der ersten Änderung

Der kanonische Katalog enthält **61** Werkzeuge: 16 Bild-, 22 PDF-/Dokument-,
6 Daten-/Office-, 8 Alltags-/Technik- und 9 Video-/Audio-Werkzeuge. Davon sind
**60 im Web aktiv**; `background` ist als einziges Werkzeug ausdrücklich
Web-off. Die native Registry markiert **58 als source-ready** und exakt
`upscale`, `screenrecord` und `pdfpassword` als Soon.

Diese Zählung ist reproduzierbar, aber die Statusbegriffe sind derzeit nicht aus
einer einzigen Wahrheit abgeleitet: `public/tools.json` nennt alle 61 generisch
`ready`; der Web-Generator wertet nur `platforms.web` aus; `platforms.ios` wird
zwar decodiert, aber nicht zur Statusentscheidung benutzt; die native Wahrheit
liegt separat in `NativeCapabilityRegistry.readyToolIDs`. Deshalb bedeutet
„native Ready“ in diesem Bericht ausschließlich **Implementierung, UI und
Ergebnisweg im Source vorhanden**, nicht Release-Freigabe.

Die vollständige Tool×Feature-Matrix mit Plattformstatus, Kernvertrag, Ein- und
Ausgaben, Limits, Abbruch, Verifikation, UX/Accessibility, Fehlern,
Vergleichsbasis und Status steht in
[2026-08-13-tool-matrix.md](./2026-08-13-tool-matrix.md). Das deduplizierte
Quellenregister steht in
[2026-08-13-sources.md](./2026-08-13-sources.md).

## Scope und unveränderliche Ausgangsbasis

- Ausgangsbranch: `codex/free-tools-integration`
- Ausgangscommit: `def11759606b738a9cba7cd4a3fa0b16ecdbe841`
- Auditdatum und Zugriff auf externe Quellen: 13. August 2026
- Inventarquelle: `public/tools.json`; Web-Filter:
  `scripts/generate-catalog-assets.mjs`; native Registry:
  `ios/Sources/WithoutCore/CatalogModels.swift`
- Die Read-only-Phase lief auf einem sauberen detached Worktree. Änderungen
  beginnen danach auf `codex/without-audit-20260813`.
- Der verifizierte Implementierungs-Freeze `F1` ist der saubere Commit
  `6d915b4a35b7f7065bc34bf64d2084111d439603` auf
  `codex/without-audit-20260813`. Frühere Dirty-Worktree-Läufe bleiben im
  Verifikationsregister historisch ausgewiesen und dürfen nicht auf andere Diffs
  übertragen werden.
- Für den historischen `F1`-Block erfolgten keine Änderungen an Deployment,
  Caddy, Compose, externer Infrastruktur, GitHub, PRs oder Live-Systemen; kein
  Push. Der spätere Integrationsabgleich ist unten separat benannt und ändert
  diese Aussage über den damaligen Lauf nicht.
- Keine neue Laufzeit, kein neues Modell und kein neuer Codec im ersten Block.
- `background` bleibt im Web deaktiviert.

## Integrationsabgleich — 17. August 2026

- Die aktuelle lokale Integrationsbasis ist GitHub-`main` bei
  `b64b1d6c3600387aa6e556c749e24907b0630c5d` (gemergter PR #2). Darin liegt
  `03a51f4480a879a4fd917eac670bbe008778942d`: Umami, das Ereignis
  `tool_used` und `src/analytics.ts` wurden entfernt; der Standardbuild erlaubt
  bei `script-src` und `connect-src` keine fremde Herkunft mehr. Die optionale,
  ausdrücklich konfigurierte EthicalAds-Variante bleibt davon getrennt.
- Die bisherigen Audit-/Wahrheits-/Canvas-Commits wurden auf
  `codex/without-audit-followup` rekonstruiert; die isolierte
  `pdfembeddedimages`-Härtung wurde anschließend konfliktaufgelöst auf PR #2 als
  Commit `f861c6184bacc4abca816739e035602246657016` übernommen. Die PR-#2-
  ZIP64-, Data-Descriptor-, Größen- und CRC-Prüfungen blieben dabei erhalten.
- Full Check, fokussierte Tests, alle verfügbaren Produktionsbundle-Smokes sowie
  die nativen Command-Line-Gates wurden zunächst auf diesem integrierten
  Produktstand erneut ausgeführt. `I1` bezeichnet diese inzwischen historische
  Integrationsstufe; die älteren `P0-C`-Läufe bleiben ebenfalls nur als Historie
  erhalten.
- Der danach weiter gehärtete aktuelle Worktree-Kandidat besitzt den rohen
  Browser-Worker schon vor dem PDF.js-Handshake selbst und terminiert ihn bei
  Abbruch, Timeout und Teardown explizit. Außerdem tragen der emittierte
  PDF.js-Hauptchunk und der PDF-Worker jeweils genau einmal den lokalen
  Änderungshinweis sowie den vollständigen Upstream-Lizenzheader. `I2`
  bezeichnet den dafür eingefrorenen Produktcommit
  `f8a182ba35e9c4621618e3810a6b634edb383368`; die Auditdokumente selbst folgen
  getrennt und ändern dessen Produktbytes nicht.
- Für diesen Abgleich wurden weder Live-Deployment noch Safari/WebKit, Full
  Xcode, Simulator oder reale iOS-Geräte als bestanden behauptet.

## Evidenzstufen und Sprachgrenzen

| Begriff | Bedeutung |
| --- | --- |
| `repo-geprüft` | Source, Katalog, Copy, Tests oder Buildregeln wurden an der benannten Revision oder der ausdrücklich benannten Dirty-Worktree-Identität im Verifikationsregister inspiziert; der Begriff behauptet keinen Testlauf |
| `dokumentiert` | Eine primäre/autoritative Quelle dokumentiert die Funktion; kein eigener Produktlauf |
| `source-ready` | Prozessor, UI und Ergebnisweg existieren; noch kein Release-Nachweis |
| `build-verifiziert` | Die im Verifikationsregister genannten Generator-, Typecheck- und Produktionsbuild-Gates liefen an einer eingefrorenen Revision oder einem archivierten Dirty-Diff-Hash erfolgreich |
| `fixture-verifiziert` | Ein im Verifikationsregister definiertes Fixture bestand dort sein vorab festgelegtes Oracle |
| `artefakt-verifiziert` | Ein echtes Resultat wurde mit gespeichertem SHA-256 strukturell/visuell wieder geöffnet |
| `production-smoke` | Der tatsächlich emittierte Produktionschunk lief an der registrierten Identität unter CSP-/Request-Gates |
| `device-verifiziert` | Reales Zielgerät und OS wurden geprüft |
| `vergleichend getestet` | WITHOUT. und Referenzprodukt erhielten dasselbe Fixture und dasselbe Oracle |
| `verworfen` | Kandidat scheiterte an Qualität, Lizenz, Sicherheit, Supply Chain oder Machbarkeit |

Eine Produktseite belegt Funktionsumfang, nicht Qualität. Ein Chrome-Smoke belegt
kein Safari-Verhalten. Accessibility-Labels im Source sind kein VoiceOver-Test.
Ein PDF-Reopen mit derselben Bibliothek ist schwächer als ein unabhängiger
Parser. PDF/A-Marker sind keine PDF/A-Konformität. Eine sichtbare Unterschrift
ist keine kryptografische Signatur. Lokale Dateiverarbeitung bedeutet nicht,
dass die Seite keinerlei Netzwerkanfragen ausführt. Ein bestandenes Fixture
belegt keine allgemeine Überlegenheit.

## Verifikationsregister

`B0` bezeichnet den sauberen Inventarcommit
`def11759606b738a9cba7cd4a3fa0b16ecdbe841`. `W1` bezeichnet historische,
nicht eingefrorene Zwischenstände des Worktrees
`codex/without-audit-20260813`; ihr exakter Dirty-Diff-Hash wurde vor den
jeweiligen Läufen nicht archiviert. Diese Resultate bleiben Laufbeobachtungen,
keine commitstabile Freigabeevidenz. `F1` bezeichnet den sauberen, erneut
geprüften Implementierungs-Freeze
`6d915b4a35b7f7065bc34bf64d2084111d439603`. `G0` bezeichnet die oben genannte
GitHub-`main`-Basis; `I1` den integrierten Produktstand
`f861c6184bacc4abca816739e035602246657016`. `P0-C` bezeichnet den ursprünglichen
isolierten Kandidaten `e26bde0`. `I2` bezeichnet den aktuellen eingefrorenen
Produktcommit `f8a182ba35e9c4621618e3810a6b634edb383368` nach Raw-Worker- und
Lizenznotice-Härtung; die Auditdokumente wurden bei den Läufen getrennt als
uncommitted geführt und folgen in einem eigenen Dokumentationscommit.
Nur die unten ausdrücklich auf `I2` wiederholten Resultate gelten als aktuelle
Kandidaten-Evidenz.
Nicht archivierte Rohlogs oder Outputdateien bleiben ausdrücklich ohne
Hash-Nachweis; ausdrücklich genannte Artefakthashes sind davon ausgenommen.

| ID | Kommando | Revision / Dirty-Identität | Datum / Plattform | Fixture und Oracle | Artefakt-SHA-256 | Ergebnis |
| --- | --- | --- | --- | --- | --- | --- |
| INV-01 | `git show def11759606b738a9cba7cd4a3fa0b16ecdbe841:public/tools.json` plus benannte Generator-/Registry-Sourceinspektion | `B0`, clean | 13.08.2026; Repository | 61 IDs; Web-Generator und native Registry als Zählorakel | nicht anwendbar | `repo-geprüft`: 61 kanonisch, 60 Web Ready/1 Web Off, 58 iOS source-ready/3 Soon |
| INT-ANALYTICS-01 | `git merge-base --is-ancestor 03a51f4480a879a4fd917eac670bbe008778942d b64b1d6c3600387aa6e556c749e24907b0630c5d`; Abwesenheitsprüfung für `src/analytics.ts`, Umami-/`tool_used`-Marker im Template/App-Pfad und Sourceprüfung der CSP-Tests | `G0`, clean | 17.08.2026; Repository | PR-#2-Ahnenbeziehung; kein Analytics-Modul/Template-Script/App-Ereignis; Standard-CSP `script-src 'self' 'wasm-unsafe-eval'` und `connect-src 'self'` | nicht anwendbar | **repo-geprüft, Exit 0**; belegt den integrierten Sourcevertrag, nicht einen Live- oder 60-Routen-Netzwerklauf |
| WEB-TEST-01 | `pnpm --silent dlx npm@11.6.2 run test` | `W1`, dirty; exakter Diff-Hash beim Lauf nicht archiviert | 13.08.2026; macOS 26.4.1 arm64 | Suite-eigene Fixtures und Assertions | nicht archiviert | PASS beobachtet: 96 Vitest-Dateien/635 Tests und 24 Node-Checks; Rohlog offen |
| WEB-BUILD-01 | `pnpm --silent dlx npm@11.6.2 run build` und `pnpm --silent dlx npm@11.6.2 run audit:runtime` | `W1`, dirty; exakter Diff-Hash beim Lauf nicht archiviert | 13.08.2026; macOS 26.4.1 arm64 | Generator-Sync, TypeScript, Produktionsbundle, Notices, Security-/Runtime-Orakel | nicht archiviert | PASS beobachtet; Rohlog und Bundle-Hash offen |
| WEB-VOICE-01 | `pnpm --silent dlx npm@11.6.2 run test:voice:browser` | früherer `W1`-Stand, dirty; exakter Diff-Hash beim Lauf nicht archiviert | 13.08.2026; Chrome 151.0.7922.109 | emittierte Web-Route mit divergentem `?model=base`; sichtbarer Tiny-Migrationshinweis, Sprachfixture, CSP-/Request-Allowlist, Cancel/Offline/Cache; semantisch identisches `model=tiny` bleibt laut Parservertrag still | nicht archiviert | historischer PASS; durch `WEB-VOICE-02` überholt; kein Safari-Nachweis |
| WEB-MEDIA-00 | `pnpm --silent dlx npm@11.6.2 run test:media:browser` | früherer `W1`-Harness-Diff, dirty; nicht eingefroren | 13.08.2026; Chrome 151.0.7922.109 | emittierte Legacy-Routen und Request-Allowlist | nicht archiviert | **FAILED (Harnessregression)**: legitime Shell-Requests waren im Testharness noch nicht modelliert; diagnostiziert, korrigiert und durch `WEB-MEDIA-02` überholt; kein Produktfehler |
| WEB-MEDIA-01 | `node scripts/local-media-browser-smoke.mjs` | früherer `W1`-Stand, dirty; nicht eingefroren | 13.08.2026; Chrome 151.0.7922.109 | Legacy-Routen, typisierte Document-/Non-Document-Beobachtung, acht Route-Chunks, Fixture-Reopen, WebM-Paketidentität und Lifecycle | nicht archiviert | historischer PASS mit schwächerem Request-Orakel; durch `WEB-MEDIA-02` überholt |
| WEB-CANVAS-01 | `node node_modules/vitest/vitest.mjs run src/utils/image-export.test.ts` | historischer `W1`-Stand, dirty; exakter Diff-Hash beim Lauf nicht archiviert | 13.08.2026; Node 24.19.0 | Fake-Canvas: unmittelbarer `toBlob`-Erfolg, 30-s-`toDataURL`-Recovery, Timer-Cleanup, ignorierter später Callback und Doppelversagen | nicht anwendbar | **PASS: 4/4 Tests**; dieselben vier Tests sind zusätzlich in `WEB-CHECK-02` auf `F1` enthalten; kein Safari-Browserlauf |
| WEB-IMAGE-01 | `node scripts/image-convert-browser-smoke.mjs` | `F1`, clean | 13.08.2026; Chrome 151.0.7922.109 | emittierter Convert-Chunk plus exakt referenzierter Bilddecoder-Worker; reales 3×2-PNG, erneutes Decode, Geometrie-/Pixeloracle, self-only CSP, 11 allowlistete GET/HEAD, null HTTP-/CSP-/Runtime-/External-Fehler | `be5565bd288522f4037a2778d3fb77173f20ecf227c40f5e70adda603304f0f0` (100-Byte-Output; Datei nicht archiviert) | **PASS, Exit 0**; normaler PNG-Pfad, kein AVIF-Fallback-/Safari-Nachweis |
| WEB-VOICE-02 | `node scripts/voice-browser-smoke.mjs` | `F1`, clean | 13.08.2026; Chrome 151.0.7922.109 | reale `?model=base`-Route, sichtbarer Tiny-Hinweis, bilinguales Fixture, CSP-/Request-/Offline-/Cache-Orakel | nicht archiviert | **PASS, Exit 0**; Auto-Sprache `de`, gemeldeter JS-Heap 2.672.020 B; kein Worker-/WASM-/Native-Peak und kein Safari-Nachweis |
| WEB-MEDIA-02 | `node scripts/local-media-browser-smoke.mjs` | `F1`, clean | 13.08.2026; Chrome 151.0.7922.109 | exakte Legacy-URLs `/en/extract-audio-from-video/?bitrate_kbps=192` und `/en/convert-trim-audio/?format=mp3`; je exakt ein `Document`, je queryloser kanonischer Pfad exakt ein `Fetch`, genau ein Harness-`Document`; null HTTP≥400/externe/CSP-/Runtime-Fehler; acht Route-Chunks; reale Outputs reopened; bytegleiche WebM-Videopakete; Cancel/Replace/Dispose | nicht archiviert | **PASS, Exit 0**; gehärteter Chrome-Produktionssmoke; kein Safari-Nachweis |
| WEB-CHECK-02 | `pnpm --silent dlx npm@11.6.2 run check` nach `npm ci` aus `package-lock.json` | `F1`, clean | 13.08.2026; macOS 26.4.1 arm64, Node 24.19.0 | 96 Vitest-Dateien/637 Tests, 24 Node-Checks, Generator-Sync, TypeScript/Core, Produktionsbuild, 133 HTML/120 Toolseiten, 103 Notices, Security-/Legacy-/Background-/Font-/Runtime- und Dependency-Audits | nicht archiviert | **PASS, Exit 0**; `npm audit` 0 Schwachstellen; ersetzt `WEB-TEST-01`/`WEB-BUILD-01` für den eingefrorenen Stand |
| IOS-BUILD-01 | `cd ios && swift build --target WithoutAppTypecheck && swift run ios-audit .` | früherer `W1`-Stand, dirty; exakter Diff-Hash beim Lauf nicht archiviert | 13.08.2026; macOS 26.4.1 arm64, Swift 6.3.1, Command Line Tools | Compiler- und statische Source-Audit-Orakel; kein iOS-SDK | nicht archiviert | historischer PASS; durch `IOS-BUILD-02` überholt; kein Full-Xcode-/App-/Gerätenachweis |
| IOS-TEST-01 | `cd ios && ./scripts/test-with-command-line-tools.sh` | früherer `W1`-Stand, dirty; exakter Diff-Hash beim Lauf nicht archiviert | 13.08.2026; macOS 26.4.1 arm64, Swift 6.3.1, Command Line Tools | XCTest-/Swift-Testing-Suite; kein Simulator-/Device-Fixture | nicht archiviert | historischer PASS: **317 Tests in 63 Suites**; durch spätere Läufe überholt |
| IOS-TEST-02 | `cd ios && ./scripts/test-with-command-line-tools.sh` | späterer `W1`-Zwischenstand, dirty; exakter Diff-Hash beim Lauf nicht archiviert | 13.08.2026; macOS 26.4.1 arm64, Swift 6.3.1, Command Line Tools | XCTest-/Swift-Testing-Suite; kein Simulator-/Device-Fixture | nicht archiviert | historischer PASS: **320 Tests in 63 Suites**; durch `IOS-TEST-03` überholt |
| IOS-BUILD-02 | `cd ios && swift run catalog-generator --check ../public/tools.json Sources/WithoutCore/Generated/ToolCatalog.generated.swift Sources/WithoutIntents/Generated/AppShortcuts.generated.swift && swift build --target WithoutAppTypecheck && swift run core-checks && swift run ios-audit .` | `F1`, clean | 13.08.2026; macOS 26.4.1 arm64, Swift 6.3.1, Command Line Tools | Generator, macOS-Typecheckersatz, 29 Core-Check-Gruppen und Source-/Privacy-Audit; kein iOS-SDK | nicht archiviert | **PASS, Exit 0**; kein Full-Xcode-/App-/Gerätenachweis |
| IOS-TEST-03 | `cd ios && ./scripts/test-with-command-line-tools.sh` | `F1`, clean | 13.08.2026; macOS 26.4.1 arm64, Swift 6.3.1, Command Line Tools | XCTest-/Swift-Testing-Suite; kein Simulator-/Device-Fixture | nicht archiviert | **PASS: 321 Tests in 63 Suites, Exit 0**; commitstabiler CLT-Lauf, Rohlog nicht archiviert |
| IOS-DEVICE-01 | Full-Xcode-Build, Simulator, reale iPhone-/iPad-Öffnung, VoiceOver und Export-Reopen | noch nicht gelaufen | offen; iOS/iPadOS | reale Dateien, UI, Accessibility und Share-/Reopen-Orakel | offen | **OFFEN**; auf diesem Host ohne Full Xcode nicht ausführbar |
| WEB-PDFEMBED-01 | `vitest src/utils/pdfjs.test.ts src/utils/pdf-embedded-images.test.ts src/utils/zip-files.test.ts src/utils/zip-worker.test.ts` | `P0-C`, clean commit; Lauf nicht als finaler Integrations-Freeze wiederholt | 16.08.2026; Node | PDF-Load-Abbruch/Cleanup/Seitenlimit, Operator-/Objekt-/Raster-/Pixel-/Bytebudgets, ZIP-Worker und ZIP-Inspektion | nicht anwendbar | **vorläufiger PASS: 4 Dateien/29 Tests**; Full Check auf dem späteren Integrationsstand bleibt Pflicht |
| WEB-PDFEMBED-02 | `node scripts/pdf-embedded-images-browser-smoke.mjs` und derselbe Lauf mit `--stress` | `P0-C`; Kandidatenartefakte unter ungetracktem `tmp/`, kein finaler Integrations-Freeze | 16.08.2026; Chrome 151.0.7922.109 | Produktionsbundle; 6×4-MP-PNG+STORE-ZIP mit unabhängigem Byte/CRC-Reopen, Operator-/8-MP-/Negativdimensionsgrenzen, Request/CSP/Runtime-Orakel, Replace/Dispose; Stress: fünf serielle 4000×2000-High-Entropy-Läufe mit identischen Encoded-/Pixelhashes | Manifest `b99221b6cc86d92f4a536e8d21b086326f011d30ca5446b800709f1a82b8ccc3`; 508.386-B-ZIP `f068a5206ca21cbe88bb756ebdba5bf997dc388367f39ddbd3fec20255becd65` | **vorläufiger PASS**; Standard 41 allowlistete Requests, Stress 47, jeweils null externe/HTTP≥400/CSP-/Runtime-Fehler. Gemessene Chrome-Prozessbaum-Peaks 1.756.725.248 B bzw. 1.696.677.888 B sind reine Hostbeobachtungen, kein allgemeines RAM-Gate; Safari offen |
| WEB-CHECK-03 | `SITE_URL=https://without.tools npm run check` nach sauberem `npm@11.6.2 ci` aus `package-lock.json` | Produktcode `I1`; nur Auditdokumente während des Laufs noch uncommitted | 17.08.2026; macOS 26.4.1 arm64, Node 24.19.0 | 100 Vitest-Dateien/680 Tests, 24 Node-Checks, Katalog/TypeScript/Core, Produktionsbuild, 133 HTML/120 Toolseiten, 103 Notices, Security-/Legacy-/Background-/Font-/Runtime- und Dependency-Audits | Produktionsbundle wird in `WEB-PDFEMBED-03` exakt gehasht | **historischer PASS, Exit 0; durch `WEB-CHECK-04` überholt**; `npm audit` meldete 0 Schwachstellen |
| WEB-SMOKE-03 | Direkte Node-Läufe von `ocr-browser-smoke.mjs`, `voice-browser-smoke.mjs`, `image-convert-browser-smoke.mjs`, `local-media-browser-smoke.mjs`, `pdf-sign-browser-smoke.mjs` und `pdf-redact-browser-smoke.mjs` | `I1` mit dem durch `WEB-CHECK-03` erzeugten Produktionsbundle | 17.08.2026; Chrome 151.0.7922.109 | OCR; reales Voice-Fixture/Legacy-URL; 3×2-PNG-Pixeloracle; acht Medienrouten inklusive bytegleicher WebM-Videopakete; Signatur auf 0/90/180/270° CropBoxes; destruktive Redaction-Pixel | PNG `be5565bd288522f4037a2778d3fb77173f20ecf227c40f5e70adda603304f0f0`; übrige Rohartefakte nicht archiviert | **historischer PASS; durch `WEB-SMOKE-04` überholt**; kein Safari-Nachweis |
| WEB-PDFEMBED-03 | `node scripts/pdf-embedded-images-browser-smoke.mjs` sowie `node scripts/pdf-embedded-images-browser-smoke.mjs --stress` | `I1` mit dem durch `WEB-CHECK-03` erzeugten Produktionsbundle | 17.08.2026; Chrome 151.0.7922.109 | 6×4 MP PASS/7×4 MP strict fail nach zwei echten 996-Op-Partial-Chunks, 8 MP PASS/8.004.000 px und negative Breite pre-Canvas fail, `commonObjs`, vollständige PNG-Pixel, STORE-ZIP Directory/CRC/Entrybytes, Cancel/Replace/Dispose; 5×4000×2000 High-Entropy deterministisch | Tool `620c906379812997a8a7b73f1ac09e372e16ace65071246ad4fbaf5ae82ea3e3`; PDF-Worker `695b7ded5f04bb7f06ddbb2723f94eb1eec7fae50fe930817afdae5801bab25d`; ZIP-Worker `1333235bfa2cfe9de398c8d73bdefddb8edb0e5854e9e8d1d2f6930f91525b18`; damaliges ungetracktes Artefaktregister `b2b4b084494428fdaac670dbdf40616f16ade55a9c11861319daab651c5e65c7` | **historischer PASS; durch `WEB-PDFEMBED-04` überholt**; Safari offen |
| IOS-BUILD-03 | `swift run catalog-generator --check ... && swift build --target WithoutAppTypecheck && swift run core-checks && swift run ios-audit .` | `I1`; Auditdokumente uncommitted | 17.08.2026; macOS 26.4.1 arm64, Swift 6.3.1, Command Line Tools | Generator, macOS-Typecheckersatz, 29 Core-Check-Gruppen, Source-/Privacy-Audit; kein iOS-SDK | nicht anwendbar | **historischer PASS; durch `IOS-BUILD-04` überholt**; kein Full-Xcode-/App-/Gerätenachweis |
| IOS-TEST-04 | `cd ios && ./scripts/test-with-command-line-tools.sh` | `I1`; Auditdokumente uncommitted | 17.08.2026; macOS 26.4.1 arm64, Swift 6.3.1, Command Line Tools | XCTest-/Swift-Testing-Suite; kein Simulator-/Device-Fixture | nicht archiviert | **historischer PASS: 324 Tests in 63 Suites; durch `IOS-TEST-05` überholt** |
| WEB-CHECK-04 | `SITE_URL=https://without.tools npm run check` nach sauberem `npm@11.6.2 ci` aus `package-lock.json` | Produktcommit `I2`; Auditdokumente getrennt uncommitted | 17.08.2026; macOS 26.4.1 arm64, Node 24.19.0 | 100 Vitest-Dateien/686 Tests; 25 Node-Tests; Generator-Sync, TypeScript/Core, Produktionsbuild, Runtime-/Security-/CSP-/Lizenz-/Notice-/Legacy-/Background-/Font-/Dependency-Audits | Bundlebestandteile in `WEB-PDFEMBED-04` exakt benannt und gehasht | **PASS, Exit 0**; `npm audit` 0 Schwachstellen. Lizenz-/Runtime-Audit bestätigt den lokalen Änderungshinweis und vollständigen Upstream-Header jeweils genau einmal im PDF.js-Hauptchunk und PDF-Worker |
| WEB-SMOKE-04 | Direkte Node-Läufe von `ocr-browser-smoke.mjs`, `voice-browser-smoke.mjs`, `image-convert-browser-smoke.mjs`, `local-media-browser-smoke.mjs`, `pdf-sign-browser-smoke.mjs` und `pdf-redact-browser-smoke.mjs` | Produktcommit `I2` mit dem durch `WEB-CHECK-04` erzeugten Produktionsbundle | 17.08.2026; Chrome 151.0.7922.109 | OCR; reales Voice-Fixture mit exakt sichtbarer `?model=base`→Tiny-Migrationsnote; exaktes 3×2-PNG-Pixeloracle; alle acht lokalen Medienrouten; PDF-Signatur; destruktive PDF-Redaction | PNG `be5565bd288522f4037a2778d3fb77173f20ecf227c40f5e70adda603304f0f0`; übrige Rohartefakte nicht archiviert | **PASS, jeweils Exit 0**; jeweilige Request-/CSP-/Output-/Lifecycle-Orakel; kein Safari-Nachweis |
| WEB-PDFEMBED-04 | fokussierter Vitest-Lauf für `pdf-embedded-images`, `pdfjs`, `zip-files` und `zip-worker`; danach `node scripts/pdf-embedded-images-browser-smoke.mjs` sowie derselbe Lauf mit `--stress` | Produktcommit `I2` mit dem durch `WEB-CHECK-04` erzeugten Produktionsbundle | 17.08.2026; Node 24.19.0 und Chrome 151.0.7922.109 | Fokussiert: 4 Dateien/39 Tests, darunter explizite Raw-Worker-Terminierung bei Abbruch, Timeout und Teardown. Browser-Standard: vollständige PNG-Pixel, STORE-ZIP Directory/CRC/Entrybytes, Objekt-/Operator-/Dimensions-/Pixel-/Bytegrenzen, `commonObjs`, Cancel/Replace/Dispose; Stress: fünf deterministische 4000×2000-Ausgaben | Tool `assets/pdfembeddedimages-Q58BAvxm.js`, 13.648 B, `07f86356a18aa73c92f08f91c6b1d4db378356ed97b0211e1f54c7e9f29a04cd`; PDF-Hauptchunk `assets/pdfjs-Bek-fdyw.js`, 400.085 B, `c49ffc87cebf01c7225be2284e0e70f4bbab346c5c853b9b577fb3ecb390f966`; PDF-Worker `assets/pdf.worker-CwQXBW1h.mjs`, 1.893.051 B, `6f4b8192404f63dc3da8ade365863a098f7ab563671ad33ada38268bef6f66df`; ZIP-Worker `assets/zip.worker-Ch8-fYFf.js`, 22.193 B, `1333235bfa2cfe9de398c8d73bdefddb8edb0e5854e9e8d1d2f6930f91525b18`; jede Stress-Ausgabe 6.172.293 B, Datei-SHA `7373a2e4821a1d30a582290e2af65f1182e2548b657e6e8c768c6a3bd7b33060`, Pixel-SHA `b7072adbd22a2d11478170da188484fde4c59593207784cf1fad4cbb25804ca0` | **PASS**: fokussiert 39/39; Browser Standard und Stress jeweils Exit 0. Standard 42, Stress 48 ausschließlich allowlistete Requests; fünf Stressausgaben byte- und pixelidentisch; null externe/HTTP≥400/CSP-/Runtime-Fehler. Der Browserharness zählt Worker-Konstruktionen, instrumentiert aber `terminate()` nicht; Safari und ein portables RAM-Gate offen |
| IOS-BUILD-04 | `swift run catalog-generator --check ../public/tools.json Sources/WithoutCore/Generated/ToolCatalog.generated.swift Sources/WithoutIntents/Generated/AppShortcuts.generated.swift && swift build --target WithoutAppTypecheck && swift run core-checks && swift run ios-audit .` | Produktcommit `I2`; Auditdokumente getrennt uncommitted | 17.08.2026; macOS 26.4.1 arm64, Swift 6.3.1, Command Line Tools | beide Generatorausgaben, macOS-Typecheckersatz, 29 Core-Check-Gruppen, Source-/Privacy-Audit; kein iOS-SDK | nicht anwendbar | **PASS, Exit 0**; kein Full-Xcode-/App-/Gerätenachweis |
| IOS-TEST-05 | `cd ios && ./scripts/test-with-command-line-tools.sh` | Produktcommit `I2`; Auditdokumente getrennt uncommitted | 17.08.2026; macOS 26.4.1 arm64, Swift 6.3.1, Command Line Tools | XCTest-/Swift-Testing-Suite; kein Simulator-/Device-Fixture | nicht archiviert | **PASS: 324 Tests in 63 Suites, Exit 0**; aktueller Command-Line-Lauf |
| LIVE-PRE-01 | HTTPS-/Manifest-/Sitemap-/Source-Exposure- und Browserinspektion von `https://without.tools` | live weiterhin `G0`, vor Follow-up-Deployment | 17.08.2026; öffentliche Produktion | Live-`tools.json` bytegleich zu `G0`; 95/95 Manifestdateien und 132/132 Sitemap-URLs 200; Background-Routen 404; acht Source/Map-Probes 404; Home/Videomute/PDF-Bilder ohne externe Ressourcen oder Consolefehler | Live-`tools.json` `94f29abff3c499156a2c576bf3e9b5c8d72b016b1aac86a2a82500582bc5c455` | **PASS als Vorher-Zustand**; belegt ausdrücklich noch nicht den Follow-up-Release |

Der bestehende WebM-Stummschaltpfad ist enger und belastbarer formuliert: Im
unterstützten WebM-Profil bleiben die **codierten Videopakete bytegleich**; das
ist durch ein Produktionsbundle-Fixture geprüft. Für andere Container oder den
Neurendering-Rückfall gilt diese Aussage nicht.

## Methodik

1. Alle 61 Katalogeinträge wurden gegen Web-Generator, Route-Loader und native
   Registry gezählt.
2. Für jedes Web-Werkzeug wurden Kernfunktion, Ein-/Ausgabe, Datei-, Objekt-,
   Pixel-, Seiten-/Frame-, Zeit- und Outputgrenzen, sichtbarer Abbruch,
   Worker-/Cleanup-Verhalten sowie Outputprüfung erfasst.
3. Für jedes native Werkzeug wurden Registry/Route, Prozessor, UI, Ergebnisweg,
   Limits, Tests, Intents und dokumentierte Plattformabweichungen erfasst.
4. Vergleichsfunktionen wurden ausschließlich aus Standards,
   Behördenmaterial, offiziellen Dokumentationen, Releases und realen
   Produktseiten übernommen. Sie sind als `dokumentiert`, nicht als selbst
   getestet gekennzeichnet.
5. GPL/LGPL/mischlizenzierte und kommerzielle Produkte dienen nur als
   Benchmark. Apache/MIT-Kandidaten sind ohne exakten Pin, Hash, Notices,
   Transitiv-/Patent-/Export-, CSP-, Netzwerk-, Browser-, RAM- und
   Supply-Chain-Audit nicht freigegeben.
6. Implementierungen werden erst nach dem Read-only-Inventar begonnen und
   erhalten reale Fixtures, Output-Reopen, Produktionsbundle-Smoke und die
   vorhandenen Full-Check-/Security-/License-/Runtime-Gates.

## Grundfunktionsmatrix der Referenzklassen

„Referenz“ bedeutet hier ein seriöses, funktionsbreites Vergleichsprodukt oder
eine normative/behördliche Baseline — nicht automatisch das qualitativ beste
Produkt. Eine Qualitätsrangfolge folgt erst nach identischen Fixtures und
Orakeln.

### Bilder

| Vergleichsklasse | Referenzset | Dokumentierte Grundfunktionen | WITHOUT.-Stand | Reproduzierbare nächste Vergleichstests |
| --- | --- | --- | --- | --- |
| Konvertierung/Kompression | Squoosh, Adobe Express | Codec-/Qualitätssteuerung, Größenvergleich, Presets | lokale Batch-Konvertierung; Ziel-KB-JPEG | ICC/Alpha/Animation, PSNR/SSIM, Dateigröße, Peak-RAM, Chrome/Safari |
| Crop/Resize/Social | Adobe Express | freie/feste Maße, Formmasken, Presets, mehrere Formate | zugängliche Crop-Editoren, sieben Presets, exakte Geometrie | Kanten/Pixelart, Safe Zones, 200/400 % Zoom, Tastatur/Screenreader, Outputdecode |
| Wasserzeichen/Collage | Photoshop/Adobe Express | Text/Logo, freie Position/Skala; flexible Zellen | Text/Kacheln; drei Collagelayouts | Alpha, Logo, Zellen/Abstand, visuelle Goldens, Batch-RAM |
| Upscale | Topaz Gigapixel | Modell-/Skalen-/Inhaltsspezialisierung | ein lokales SESR-2×-Modell | natürliche Fotos, Text, Anime, Gesichter; LPIPS/SSIM und Blind-Rating; Tile-RAM/Latenz |
| Background | remove.bg/Adobe; native Apple Vision | breite Motivklassen, Restore/Refine; Cloud bei Referenzen | Web aus; native Vision | Gate: versionierter 27-Fall-Alpha-Korpus, Hair/Fur/Spokes, Ground Truth, RAM/Latenz, Safari/Chromium, Lizenz/SBOM |
| Metadaten/Provenienz | ExifTool, C2PA 2.2 | gruppierte/duplizierte Tags; signierte Provenienzmanifeste | JPEG-Reencode/Allowlist; Selbstauskunft+XMP/PDF | GPS-Dubletten/ICC/Preview; XMP-Reread; klare Abgrenzung zu C2PA |
| Identitäts-/Passfoto | BSI/Bundesdruckerei | Qualität+Operatorprüfung; gesicherter deutscher Digitalweg | 35×45-JPG und Papierbogen | Deutschland-Submission-Copy; exakte Geometrie/DPI/Printscale; keine Biometriebehauptung |
| Favicon | RealFaviconGenerator | PNG/SVG/ICO, Markup/Manifest, Preview/Checker | fünf PNGs+ZIP | Browser-/OS-Matrix, ZIP/PNG-Reopen, Markup-Checker |

### PDF und Dokumente

| Vergleichsklasse | Referenzset | Dokumentierte Grundfunktionen | WITHOUT.-Stand | Reproduzierbare nächste Vergleichstests |
| --- | --- | --- | --- | --- |
| Seitenoperationen | Acrobat, pdfcpu | merge/split/extract/reorder/insert/replace/crop | lokale Kernoperationen, meist 5-min-Worker | Outlines, Forms, Tags, Anhänge, Signaturen, Seitenboxen/Rotation, n−1/n/n+1 |
| Render/Text/OCR | PDFBox, Acrobat, ABBYY | DPI/Farbe/Crop; OCR/Lesereihenfolge/Layout | JPG/PNG, TXT, DE/EN-OCR | Renderpixel, Lesereihenfolge, Scan-/Tabellenkorpus, Output-/Textcaps |
| Formulare | Acrobat | Erstellung/Erkennung, Feldtypen, Validierung, Tooltips | Web füllt; native bewusste statische Text/Checkbox-Teilmenge | XFA/Dropdown/Radio/Signatur, Accessibility, Aktionen, Flatten-Negativprüfung |
| sichtbare/digitale Signatur | Acrobat Digital Signatures | Zertifikat, Identität, Validierung, Locking | statische Grafik; Legacy-Intent typed text | Copy-Konsistenz, PDF-Struktur, echte signierte Fixtures; keine Krypto-Behauptung |
| Redaction/Sanitisierung | Acrobat | sichtbare+versteckte Inhalte, JS, Anhänge, Ebenen, Metadaten | destruktiver Rasterpfad | XMP, Kommentare, Attachments, JS, Layers, OCR-Text, Revisionen; unabhängiger Negativbericht |
| Kompression | Acrobat Optimizer | Komponentensteuerung für Bilder/Fonts/Objekte/Daten | Web Bildkandidaten; native Raster-PDF | visueller Korpus, Strukturverlust, Outputcap, Peak-RAM, Komponentenbericht |
| Office-Export | ABBYY/Acrobat | OCR, Layout, Tabellen, Bilder, Fonts | einfache PDF→XLSX/DOCX-Teilmenge | Scans, Spalten, Tabellen/Merges, Zahlenlocale, Output-Reopen |
| Embedded Images | Acrobat, PDFBox 3.0.8, pdfcpu 0.13.0 | Objekt- statt Seitenexport, Filter/Farb-/Direct-JPEG-Diagnostik | PDF.js→PNG/ZIP; native enger DCT-Teilpfad | dokumentweites Budget, Masks/Decode/ICC/CMYK/Flate/JPX/JBIG2, Pixelhash, async ZIP, RAM |
| Passwort | Acrobat, PDFBox, pdfcpu | User/Owner-Passwort, Algorithmen, Berechtigungen | Web qpdf-WASM; iOS Soon | Algorithmus/Key/Permissions, Adobe/PDFBox-Interop, Reopen; keine neue native Runtime ungeprüft |
| PDF/A | veraPDF, ABBYY | normativer Validator/Archivexport | vorbereiteter Rasterkandidat | veraPDF-Bericht als externes Artefakt je OS/device; bis dahin keine Konformitätsaussage |

### Daten/Office, Alltag und Technik

| Vergleichsklasse | Referenzset | Dokumentierte Grundfunktionen | WITHOUT.-Stand | Reproduzierbare nächste Vergleichstests |
| --- | --- | --- | --- | --- |
| CSV/Conversion/Merge | Power Query | Encoding/Schema/Typen, Transformationsschritte, Union/Joins | lokale CSV-Analyse, CSV/XLSX/JSON, Merge | adversariale Workbook-Dimensionen, locale/type conflicts, Outputcaps, Mapping/Join-Preview |
| Dokumentvergleich | Word Legal Blackline, Acrobat Compare | Text, Kommentare, Format, visuelle PDF-Inhalte | extrahierter Worttext | DOCX-Stile/Kommentare/Tabellen, PDF-Layout, DOM-/Change-Budgets |
| CV/Rechnung | Canva, Zoho | Templates, Layout/Branding, Geschäftsworkflows | statische lokale PDFs | ATS-Parser, Pflichtfelder/Steuer/Nummern, hard caps, Voll-PDF-Reopen/Visuals |
| QR | QRCode Monkey, Nayuki | ECC, Versionen, Vektor, Scanprüfung | PNG, drei Payloadtypen | UTF-8-Cap, ECC/SVG, unabhängiger Decode-Roundtrip; Kandidat erst nach Pin/Hash/Notices |
| Passwort/Hash | 1Password, Microsoft `Get-FileHash` | Passphrase/PIN; mehrere sichere Hashes | Zufallspasswort; SHA-256-Streaming | Length-Cap/Entropie; Manifest/Batch/SHA-512 |
| Zeit/Einheiten | Apple Calculator, timeanddate | breite Einheiten, Multi-Zone/DST | lokale Standardumrechnung | doppelte DST-Stunde, Multi-Zone; kein undatierter Live-FX-Fallback |
| Screen/Device | OBS, Apple Support | robuste Container/Tracks/Recovery; Permissiondiagnostik | Browseraufnahme; lokaler Hardwaretest | Recorder-Stop-Timeout/Reopen, Geräte-/Permission-/Busy-Matrix; OBS nur Benchmark |
| ICS/vCard | Apple Contacts, Google Calendar | Import/Export, Feld-/Interopgrenzen | ein Event/Kontakt | Caps, recurrence/time zones, mehrfache Einträge, Roundtrip |
| ZIP | 7-Zip | ZIP64, AES, Unicode, große Archive | bounded ZIP32 pack/unpack; native create-only | globales Batchbudget, CRC/truncation/duplicate/names, Output-Reopen, Cancel; 7-Zip nur Benchmark |

### Video, Audio und Sprache

| Vergleichsklasse | Referenzset | Dokumentierte Grundfunktionen | WITHOUT.-Stand | Reproduzierbare nächste Vergleichstests |
| --- | --- | --- | --- | --- |
| Transkription | MacWhisper, Apple Voice Memos | lokale Sprachen, Zeitcodes, Untertitel, Sprecher/Exports | Web Whisper Tiny≤5 min; native Apple on-device | Akzente/Lärm/Sprachen, WER, Zeitcodes, RAM/Latenz, Chrome/Safari/device; keine Base-Behauptung nativ |
| Transcode/Compress | HandBrake, Adobe | Presets, Quality/Bitrate, Codecs, Preview, Filter/HDR | browserfähiges MP4/WebM; native Apple H.264/AAC | VMAF/SSIM, HDR/VFR/10-bit, A/V-sync, Browsercapability; HandBrake nur Benchmark |
| Trim/Mute/Audioextract | HandBrake, Audacity | Ranges, Trackwahl/Passthrough, Formate | Rendertrim; lossless WebM mute; Web WAV extraction | keyframe/frame semantics, packet/timebase hashes, Trackauswahl, channel/rate |
| GIF/Social | Adobe | Crop, Safe Zones, Clips, Captions, GIF quick actions | bounded GIF; square/vertical fit/fill | Palette/dither/loop, Safe Zones/focus/captions, visuelle Goldens |
| Audio processing | Audacity | LUFS/RMS, EBU-R128, Formate/Effekte | Web Peak −1 dBFS WAV; native AAC/M4A trim | LUFS/true peak/clipping/DC/fades; perceptual corpus; Audacity nur Benchmark |

## Datenschutz-, Netzwerk- und Supply-Chain-Befund

Die geprüften Dateioperationen laden keine Nutzdatei hoch und besitzen keinen
Remote-Inferenzpfad. OCR, Voice und Upscale laden ihre gepinnten produktiven
Laufzeiten/Modelle erst nach Nutzeraktion und same-origin. Am unveränderlichen
Baselinecommit `B0` lud `index.html` dennoch selbstgehostetes Umami von
`https://stats.without.tools/s.js`; nach einem Ergebnis wurde ein validierter
Tool-Slug gesendet. Das war die historische Grundlage für die Trennung von
**Dateiinhaltslokalität** und **sonstigem Seitenverkehr**.

Der in GitHub-`main` integrierte PR #2 hat diesen Pfad mit Commit `03a51f4`
entfernt und die Herkunftsfreigaben des Standardbuilds für `script-src` und
`connect-src` auf self-only verengt. `INT-ANALYTICS-01` bestätigt diesen
Sourcevertrag. Das ist weiterhin kein vollständiger 60-Routen- oder
Live-Netzwerknachweis; bewusst ausgelöste Navigationen und die optionale
EthicalAds-Konfiguration sind getrennt zu prüfen. Native-app-spezifische
Privacy-/Imprint-URLs ohne Zahlungs-CTA bleiben ein eigener Releasepunkt.

Im nativen Source wurden keine Drittanbieter-Runtime, Modelle,
Binärframeworks oder Netzwerkpfade gefunden. Das statische iOS-Audit verbietet
`URLSession`, WebKit und unerwartete URLs. Ein Binary-/Privacy-Report auf einem
echten Archiv fehlt trotzdem.

## Harte Widersprüche und belegte Querschnittslücken

1. **Native Signaturwahrheit (umgesetzt):** Die echte UI zeichnet/importiert
   Grafiken, platziert sie frei und ergänzt optional Datum/Ort. Registry,
   Architecture/Coverage/Release-Doku beschreiben jetzt diesen UI-Vertrag und
   den bewusst engeren typed-name-only Legacy-Intent getrennt.
   Weiß→transparent und separater PNG-Share werden nativ ausdrücklich nicht
   behauptet. `IOS-BUILD-04` und der aktuelle CLT-Lauf `IOS-TEST-05` sind grün;
   `IOS-DEVICE-01` ist offen. Importfehler werden weiterhin teilweise still
   verworfen.
2. **Voice-/Audio-Plattformwahrheit (umgesetzt; Chrome verifiziert, Safari offen):**
   Katalog und generierte Artefakte nennen für `videoaudio` Web-PCM-WAV plus iOS
   AAC/M4A ohne MP3/Bitrate, für `audioprocess` Web-WAV/Peak plus iOS
   AAC/M4A-Trim ohne Normalisierung/Formatwahl und für `voice` Web-Tiny plus
   Apple On-Device Speech ohne gebündeltes Base-/Whisper-Modell. Nur im **Web**
   werden **abweichende** veraltete Query-/Deep-Link-Werte sichtbar fail-safe
   ignoriert: Voice `base`, Audioverarbeitung `mp3`/`m4a` und Audioextraktion
   mit einer alten Bitrate. Semantisch identische Werte (`tiny`, `wav`) bleiben
   still. Der aktuelle Chrome-Lauf `WEB-SMOKE-04` ist grün; der
   vorherige Local-Media-Fehler `WEB-MEDIA-00` war eine korrigierte
   Harnessregression, kein Produktfehler. Nativ sind `IOS-BUILD-04` sowie der
   aktuelle CLT-Lauf `IOS-TEST-05` grün (324 Tests/63 Suites), aber kein
   App-/Gerätelauf erfolgt.
3. **Passfoto Deutschland (umgesetzt; Qualitäts- und Gerätegates offen):**
   Web-UI, Katalog/SEO, README, native UI und Intent grenzen die Regel
   ausdrücklich auf Anträge im Inland ein: seit 1. Mai 2025 digitale Aufnahme
   bei der Behörde oder durch einen registrierten inländischen
   Fotodienstleister. Der lokale JPG-/Papieroutput ist kein behördlicher
   digitaler Übermittlungsweg und behauptet weder Biometrieprüfung noch Annahme;
   mögliche Papierausnahmen bei deutschen Auslandsvertretungen bleiben
   ausdrücklich bei der zuständigen Behörde zu klären. Web-Generator/
   Buildregeln sind über `WEB-CHECK-04` geprüft, aber ein passport-spezifisches
   Chrome-/Outputfixture fehlt. Nativ sind `IOS-BUILD-04` und der aktuelle
   suiteweite CLT-Lauf `IOS-TEST-05` grün; Full Xcode und Gerät bleiben mit
   `IOS-DEVICE-01` offen.
4. **`pdfembeddedimages` (Baseline-Lücke; integriert und unter Chrome verifiziert):**
   `B0` besaß kein globales Objekt-/Bild-/Pixel-/PNG-/ZIPbudget, keine Objekt-
   oder Gesamtdeadline, dimensionierte Canvas vor universeller Größenprüfung,
   hielt alle PNGs im Speicher und erzeugte das ZIP synchron auf dem Main
   Thread. Produktfreeze `I2` setzt 250 Seiten, 250.000 Operatoren, 2.000
   Bildoperationen, 512 Objektladungen, 128 eindeutige Raster, 100 Ausgaben,
   8 MP je Bild/24 MP gesamt, 64 MiB PNG gesamt, 65 MiB ZIP und fünf Minuten
   Gesamtzeit; er prüft Dimensionen vor Canvas, nutzt den bestehenden
   asynchronen ZIP-Worker und öffnet PNG/ZIP strukturell wieder. Der PDF-Lader
   besitzt den rohen Browser-Worker vor dem PDF.js-Handshake und beendet ihn explizit
   in allen fokussiert geprüften Abbruch-, Timeout- und Teardownpfaden. Die 39
   fokussierten Tests, der Full Check `WEB-CHECK-04` und die Chrome-Läufe
   `WEB-PDFEMBED-04` sind grün. Safari und eine übertragbare Low-memory-Schwelle
   bleiben offen.
5. **Weitere Web-Envelopes:** `zipfiles` begrenzt Entpacken pro Archiv statt
   batchweit; `tableconvert` hat keine deterministischen Workbook-/Outputcaps;
   `scan`, `pdfimages`, `pdftext`, `redact`, `pdfxlsx`, `pdfdocx`, `cv` und
   `invoice` besitzen Akkumulationslücken; QR/Passwort/Kontaktdateien haben
   ungebundene synchrone Eingaben.
6. **`canvasBlob` (umgesetzt):** Nach 30 Sekunden wird genau einmal lokal über
   `toDataURL` recovered; scheitert auch dieser Pfad, rejectet das Promise
   deterministisch. Timer werden in Erfolgs- und Fehlerpfaden bereinigt, ein
   später `toBlob`-Callback bleibt wirkungslos. `WEB-CANVAS-01` und der Full
   Check `WEB-CHECK-04` sind grün; `WEB-SMOKE-04` verifiziert den normalen
   emittierten PNG-Produktionspfad samt erneutem Decode und Output-Hash. Ein
   echter Safari-Hang-/Recovery-Lauf bleibt offen.
7. **Accessibility/Visual:** 19/60 Web-Werkzeuge haben sichtbaren Cancel;
   automatisierte Route-für-Route-WCAG-/Keyboard-/Zoom-/Contrast-/Screenreader-
   Prüfungen fehlen. Der aktuelle native CLT-Lauf bestand 324 Tests in 63
   Suites; der vorherige registrierte Lauf mit 317 Tests ist als
   `IOS-TEST-01` historisch erhalten. Es gibt weiterhin nur vier UI-Tests und
   keinen `performAccessibilityAudit`-, Screenshot/Golden- oder
   Instruments/MetricKit-Nachweis.
8. **Browser-/Gerätematrix:** Baseline-Smokes existieren für OCR, Voice, acht
   Medienwerkzeuge, Sign und Redact. Für den Produktfreeze `I2` sind OCR,
   Voice, der PNG-Konverter, alle acht
   lokalen Medienrouten, PDF-Signatur und PDF-Redaction mit `WEB-SMOKE-04` sowie
   die PDF-Bildextraktion mit `WEB-PDFEMBED-04` unter Chrome als PASS registriert. Der vorangegangene
   Local-Media-Fehler `WEB-MEDIA-00` war eine diagnostizierte und behobene
   Harnessregression. Safari/WebKit fehlt. Full Xcode, Simulator und reale
   iPhone-/iPad-QA sind auf diesem Host nicht verfügbar.
9. **Background-Korpus:** Ein versioniertes Manifest des vom Auftrag genannten
   27-Fall-Alpha-Korpus ist im getrackten Repository nicht auffindbar. Ohne
   Fixture-Hashes, Rechtebasis, Ground Truth, Kategorien und Schwellen ist das
   Gate nicht reproduzierbar; Web bleibt korrekt aus.

## Priorisiertes Verbesserungsbacklog

Die Triagezahl ist ausschließlich eine Reihenfolge, kein Qualitätswert:

`Wirkung (1–5) × Lückenschwere (1–5) × Machbarkeit (1–5) × Lizenzklarheit`

Lizenzklarheit ist 5 bei keiner neuen Runtime bzw. vollständig geprüftem
permissivem Bestand, 3 bei offenem permissivem Transitiv-Audit und 1 bei
verbotenem/ungeklärtem Kandidaten. Gleiche Werte werden nach kleinerem
Security-/Regressionsradius sortiert.

Abgeschlossene Wahrheitskorrekturen bleiben als Audit-Changelog in der
Priorisierung stehen; sie sind keine zukünftigen Backlogaufgaben. Offen sind bei
ihnen ausschließlich die ausdrücklich genannten Qualitäts-, Browser- oder
Gerätegates.

| Rang | Verbesserung | W×L×M×Lizenz | Abhängigkeiten / Oracle | Aktueller Auditstatus |
| ---: | --- | ---: | --- | --- |
| 1 | **Abgeschlossen:** Deutschland-Hinweis für `passport` in Web, Katalog und iOS | 5×5×5×5 = 625 | Bundesportal/BSI; Copy-/Generator-/iOS-Audit | umgesetzt; Web `WEB-CHECK-04` PASS, aber kein passport-spezifisches Chrome-/Outputfixture; native `IOS-BUILD-04` und `IOS-TEST-05` PASS, `IOS-DEVICE-01` offen |
| 2 | **Umgesetzt; Voice/Local-Media-Chrome und CLT verifiziert, Device offen:** Signatur-, Voice- und Audio-Plattformcopy an echte Implementierung angleichen | 5×5×5×5 = 625 | Sourcevertrag, Generatorcheck, Swift Tests/Audit; keine neue Funktion behaupten | umgesetzt; aktueller Web-Produktionssmoke `WEB-SMOKE-04` PASS; nativer CLT-Lauf 324 Tests/63 Suites PASS, Full-Xcode-/Gerätegate offen |
| 3 | **Abgeschlossen:** `canvasBlob` nach 30 s garantiert settle/reject | 4×5×5×5 = 500 | deterministischer Fake-Canvas-Test; Full Check; PNG-Produktionsbundle-Smoke | umgesetzt; `WEB-CANVAS-01`, `WEB-CHECK-04` und `WEB-SMOKE-04` PASS; echter Safari-Timeoutpfad offen |
| 4 | **Umgesetzt; Chrome verifiziert, Safari/RAM-Schwelle offen:** `pdfembeddedimages` Web fail-closed härten | 5×5×3×5 = 375 | echte/adversariale PDFs; Objekt-/Pixel-/Bytebudgets; async ZIP; PNG/ZIP reopen; RAM; Chrome/Safari | `I2` umgesetzt; 39 fokussierte Tests, `WEB-CHECK-04` und Chrome Standard/5×Stress `WEB-PDFEMBED-04` PASS; Safari und übertragbare RAM-Schwelle offen |
| 5 | `zipfiles` globales Batchbudget, Responseprüfung, Output-Reopen und Cancel | 5×5×3×5 = 375 | Multi-Archiv n−1/n/n+1, CRC/truncation/names, System-unzip | geprüft · Lücke |
| 6 | Native Statusquelle explizit und Soon-Screens ehrlich machen | 4×4×4×5 = 320 | Schema-/Generator-/Router-Gate, 61-ID-Test | geprüft · Lücke |
| 7 | `tableconvert` Workbook-/Text-/Outputcaps und sichtbarer Cancel | 4×5×3×5 = 300 | Produktwerte; adversariale CSV/JSON/XLSX; Reopen | geprüft · Lücke |
| 8 | gemeinsame Outputverifikatoren und Akkumulationsbudgets toolweise | 5×4×2×5 = 200 | echte PDF/Bild/Office-Fixtures; unabhängige Parser/Renderer | geprüft · Lücke |
| 9 | 60-Routen-Accessibility-/Request-/Chrome+Safari-Matrix | 4×5×2×5 = 200 | Browserfarm/echtes Safari, axe+Keyboard+Zoom+Contrast+Screenreader | geprüft · Lücke |
| 10 | Background-Evaluationsprogramm, nicht ausgeliefert | 5×5×1×1 = 25 | versionierter 27-Fall-Korpus, Rechte/Ground Truth, Qualitäts-/RAM-/Lizenzgates | geprüft · verworfen (Web bleibt off) |

## Erster Implementierungsblock

Der erste Block wird in kleine, getrennt prüfbare Commits aufgeteilt:

1. Auditmatrix, Quellenregister und dieses Backlog.
2. Produktwahrheitskorrekturen für Deutschland-Passfoto und native
   Signatur/Voice/Audio-Verträge — umgesetzt; Voice und Local Media sind im
   aktuellen Chrome-Produktionsbundle geprüft, die native Geräteverifikation
   bleibt gemäß Register offen.
3. Garantiertes `canvasBlob`-Settling mit deterministischem Regressionstest —
   umgesetzt; Full Check und normaler Chrome-PNG-Produktionspfad grün, echter
   Safari-Timeoutpfad offen.
4. Isolierte `pdfembeddedimages`-Härtung ohne neue Dependency: dokumentweite
   Limits, Timeout/Abort, Pre-Canvas-Dimensionsprüfung, asynchrones bestehendes
   ZIP-Worker-Reuse, Outputprüfung und Produktionsbundle-Smoke — in `I2`
   integriert und durch 39 fokussierte Tests, `WEB-CHECK-04` sowie
   `WEB-PDFEMBED-04` unter Chrome verifiziert; Safari und ein portables
   Low-memory-Gate bleiben offen.

Nach jeder Codeänderung gelten mindestens Katalog-/Generator-Sync, Typecheck,
fokussierte Tests, Full Check, Security/License/Runtime-Audits, der passende
Produktionsbundle-Smoke und unabhängiger Review. Ein fehlgeschlagener Block wird
nicht integriert; sein Status wird als `verworfen` oder `blockiert` mit Artefakt
festgehalten.

## Aktuelle Blocker und Restrisiken

- Full Xcode/Simulator fehlen (`xcode-select` zeigt nur Command Line Tools),
  daher keine iOS-SDK-, UI-, VoiceOver-, Screenshot- oder Device-Verifikation.
- Der 27-Fall-Background-Korpus ist nicht als getracktes, reproduzierbares
  Manifest vorhanden.
- Konkurrenzfunktionen sind in diesem Deliverable dokumentiert, aber noch nicht
  mit identischen Inputs real ausgeführt. Daher gibt es keine pauschale
  „besser als“-Aussage.
- Safari/WebKit-Produktionssmokes und reale Low-memory-Messungen fehlen.
- Ein Browser kann Speicher nicht vollständig portabel messen; Peak-RAM wird
  deshalb nur mit dokumentiertem Browser/OS/Hardware und reproduzierbarer
  Fixturegröße berichtet.
- PDF.js-, Canvas-, Media- und Apple-Framework-Verhalten bleibt
  versions-/geräteabhängig; Capability-Gates ersetzen keine Qualitätsmatrix.
