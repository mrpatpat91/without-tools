# Content Security Policy

Stand: 13. August 2026.

Die Produktion und der Vite-Entwicklungs- sowie Preview-Server verwenden dieselbe Richtlinie. Der Serverheader ist maßgeblich; der Build verlangt keine zusätzliche Direktive.

```text
default-src 'self';
script-src 'self' 'wasm-unsafe-eval';
connect-src 'self';
img-src 'self' data: blob:;
media-src 'self' blob:;
style-src 'self';
font-src 'self';
worker-src 'self' blob:;
frame-ancestors 'none';
base-uri 'self';
form-action 'self';
object-src 'none';
upgrade-insecure-requests
```

Das ist die verbindliche Standardrichtlinie ohne Werbenetzwerk. Nur ein bewusst mit nicht leerer `VITE_EA_PUBLISHER` gebautes und zuvor rechtlich freigegebenes Release ergänzt `https://media.ethicalads.io` in `script-src`/`img-src` sowie `https://server.ethicalads.io` in `connect-src`. Die beiden Origins dürfen nie vorsorglich im Produktionsheader stehen.

Empfohlene ergänzende Header, die die CSP nicht erweitern:

```text
Referrer-Policy: no-referrer
X-Content-Type-Options: nosniff
```

## Begründung der Direktiven

| Direktive | Benötigt für |
| --- | --- |
| `default-src 'self'` | Geschlossene Basis für selbst gehostete App- und Laufzeitdateien. |
| `script-src 'self' 'wasm-unsafe-eval' …` | Eigene ESM-Bundles und Single-Thread-WASM. Nur ein freigegebener Werbebuild ergänzt den EthicalAds-Client. `unsafe-inline` und `unsafe-eval` werden nicht benötigt. |
| `connect-src 'self' …` | Eigene Assets und lokale Laufzeitdateien. Nur ein freigegebener Werbebuild ergänzt den EthicalAds-Entscheidungsabruf. |
| `img-src 'self' data: blob: …` | Eigene Bilder und lokale Datei-/Canvas-Vorschauen. Nur ein freigegebener Werbebuild ergänzt EthicalAds-Anzeigenbilder. |
| `media-src 'self' blob:` | Eigene Medien sowie lokale Datei- und Ergebnis-Blobs für Audio-/Video-Werkzeuge. |
| `style-src 'self'` | Ausschließlich externe, selbst gehostete Stylesheets. Dynamische Maße werden über mit `style.setProperty` gesetzte, vorab definierte CSS-Variablen übergeben. |
| `font-src 'self'` | Lokale Schriften; keine Font-CDNs. |
| `worker-src 'self' blob:` | Selbst gehostete Modul-Worker und von geprüften Bibliotheken erzeugte Blob-Worker. |
| `frame-ancestors 'none'` | Verhindert Einbettung der Anwendung in fremde Frames. |
| `base-uri 'self'` | Verhindert eine fremde Basis-URL. |
| `form-action 'self'` | Beschränkt Formulare auf den eigenen Origin. Die Werkzeuge übertragen keine Nutzdateien. |
| `object-src 'none'` | Keine Plugins oder eingebetteten Fremdobjekte. |
| `upgrade-insecure-requests` | Unsichere Unterressourcen werden in der Produktion auf HTTPS gehoben. |

Im Standardbuild sind für Scripts und Verbindungen ausschließlich Same-Origin-Ziele erlaubt; Produktionsseiten laden keine Nutzungsanalyse und senden keine Ergebnis-Events. Ohne Publisher-ID wird kein Werbenetzwerk kontaktiert; nach einem Ergebnis bleibt die lokale House-Ad sichtbar. Ein später freigegebener EthicalAds-Build darf ausschließlich die oben genannten beiden zusätzlichen Origins verwenden und lädt sie erst nach einem Ergebnis.

## Keine Cross-Origin-Isolation

WITHOUT. setzt weder COOP noch COEP und verwendet kein `SharedArrayBuffer`. Alle ausgelieferten WASM-Laufzeiten müssen deshalb als geprüfte Single-Thread-Builds vorliegen; dadurch bleibt die Website zugleich mit einem später ausdrücklich freigegebenen kontextbezogenen Werbeclient kompatibel. Leistungsverbesserungen dürfen WebCodecs oder WebGPU verwenden, aber keine pthread-Runtime voraussetzen.

Aktiv ausgeliefert wird ein nachweislich lokaler Single-Thread-Pfad:

- AMD SESR verwendet nach dem ausdrücklichen Start die gepinnte Apache-2.0-Modell-Datei mit dem selbst gebauten unthreaded ONNX-Runtime-JSEP-WASM auf dem CPU-Provider. Der frühere Real-ESRGAN-Checkpoint wird nicht ausgeliefert.

Folgende untersuchte Laufzeiten bleiben zurückgestellt und werden weder in einen produktiven Route-Chunk aufgenommen noch als Runtime-Asset ausgeliefert:

- DuckDB-WASM: die untersuchten Worker-Bundles verwenden dynamische Auswertung. CSV-Analyse verwendet stattdessen einen begrenzten First-Party-UTF-8-Parser ohne SQL oder WASM; Tabellen-Zusammenführen verwendet ebenfalls keinen DuckDB-Worker;
- OpenCV.js: das untersuchte Bundle enthält dynamische Codeerzeugung;
- heic2any: die untersuchte Fallback-Runtime enthält dynamische Codeerzeugung. Native Browser-Dekodierung kann davon unabhängig genutzt werden.

Ein zurückgestelltes Werkzeug darf als statische „Bald“-Seite sichtbar bleiben. Es darf die betreffende Runtime jedoch nicht importieren, herunterladen, cachen oder ausführen. Die Policy wird für keines dieser Werkzeuge aufgeweicht.

## DOM- und Build-Regeln

- Nutzdaten, Dateinamen und Query-Parameter gelangen ausschließlich über `textContent`, sichere Attribute oder vorab validierte Werte in die Oberfläche.
- Ausführbarer Inline-Code, Inline-Event-Handler, dynamische Codeauswertung und `document.write` sind verboten.
- Kernstyles liegen in externen CSS-Dateien. Dynamische Werte dürfen nur validiert über deklarierte CSS-Variablen gesetzt werden.
- JSON-LD-Blöcke mit `type="application/ld+json"` sind nicht ausführbare strukturierte Daten. Der Release-Test prüft trotzdem, dass der Browser unter dem Produktionsheader keinen CSP-Verstoß meldet.
- PDF.js 5.4.149 enthält upstream eine Laufzeitprobe und einen optionalen PostScript-JIT mit `new Function`. `npm run patch:csp` prüft zuerst die exakten Upstream-SHA-256-Werte, entfernt ausschließlich diese beiden Pfade und prüft anschließend die festgeschriebenen Patch-Hashes. PDF.js läuft mit `isEvalSupported: false`; der Interpreter-Fallback bleibt erhalten. Eine zusätzliche CSP-Direktive wird nicht benötigt.
- SheetJS 0.20.3 enthält in seinem optionalen DOM-Tabellenimport einen Markup-Zugriff und übernimmt Links aus importiertem HTML. WITHOUT. nutzt diesen Pfad nicht: Der reproduzierbare Patch liest dort nur Klartext und lässt eingebettete Links weg. XLSX-/CSV-/JSON-Lesen und -Schreiben bleiben unverändert.
- Die frühere IMG.LY- und FFmpeg-Webintegration sowie der alte `/vendor/whisper/`-Pfad sind retired und werden im aktuellen Build weder gepatcht noch ausgeliefert. Die produktive lokale Spracherkennung verwendet stattdessen ausschließlich die gepinnte permissive Single-Thread-Tiny-Laufzeit unter dem versionierten `/vendor/local-speech/`-Pfad.
- Tesseract.js 6.0.1 wird mit exakten Vorher-/Nachher-Hashes auf einen direkten Same-Origin-Worker und den Single-Thread-LSTM-Kern begrenzt. Der Patch entfernt ausschließlich alte dynamische Global-Scope-Fallbacks, SharedArrayBuffer-Kompatibilitätszweige und CDN-Vorgaben; im WASM wird zusätzlich nur ein gleichlanger diagnostischer `TODO`-Marker zu `NOTE` neutralisiert. Der Build scannt Worker und Core erneut auf dynamische Function-Konstruktoren, SharedArrayBuffer, Atomics und pthread. `cacheMethod: 'none'` verhindert einen unkontrollierten Tesseract-IndexedDB-Pfad; Offline-Nutzung läuft über den geprüften App-/HTTP-Cache. Die unveränderte CSP genügt.
- `npm run audit:security` scannt First-Party-Quellen und den fertigen `dist/`-Build nach den verbotenen Sinks und nach ausführbaren Inline-Blöcken.

## Dokumentierte Audit-Ausnahmen

- `reference/lokal-toolbox.html` ist eine nicht gebaute, unveränderte historische Referenz. Sie kann alte Inline-Muster enthalten und wird nicht ausgeliefert.
- `scripts/audit-security.mjs` nimmt sich selbst vom Scan aus. Seine Prüfsignaturen werden absichtlich aus Teilstrings zusammengesetzt, damit eine einfache Repository-Suche keine irreführenden Eigenfunde erzeugt.
- `node_modules/` wird nicht als First-Party-Quelle gescannt. Alles, was Vite daraus tatsächlich in die Website übernimmt, wird nach dem Build im `dist/`-Scan geprüft.

Weitere Ausnahmen sind nicht freigegeben. Benötigt eine neue Bibliothek eine zusätzliche CSP-Direktive, muss sie zunächst hier mit technischer Begründung dokumentiert und bewusst freigegeben werden; die Richtlinie darf nicht stillschweigend erweitert werden.
