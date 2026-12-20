import Foundation

public struct LocalizedText: Sendable, Hashable, Codable {
    public let de: String
    public let en: String

    public init(de: String, en: String) {
        self.de = de
        self.en = en
    }

    public func value(languageCode: String?) -> String {
        languageCode?.lowercased().hasPrefix("de") == true ? de : en
    }
}

public enum ToolCategory: String, CaseIterable, Sendable, Hashable, Codable {
    case images
    case pdf
    case videoAudio = "video_audio"
    case dataOffice = "data_office"
    case everydayTech = "everyday_tech"

    public var name: LocalizedText {
        switch self {
        case .images: LocalizedText(de: "Bilder", en: "Images")
        case .pdf: LocalizedText(de: "PDF", en: "PDF")
        case .videoAudio: LocalizedText(de: "Video & Audio", en: "Video & audio")
        case .dataOffice: LocalizedText(de: "Daten & Büro", en: "Data & office")
        case .everydayTech: LocalizedText(de: "Alltag & Technik", en: "Everyday & tech")
        }
    }
}

public enum WebToolStatus: String, Sendable, Hashable, Codable {
    case unavailable
    case ready
    case soon
}

public enum ToolParameterKind: String, Sendable, Hashable, Codable {
    case boolean
    case enumeration = "enum"
    case integer
    case number
    case string
}

public struct ToolParameterDefinition: Sendable, Hashable, Codable {
    public let name: String
    public let kind: ToolParameterKind
    public let values: [String]
    public let minimum: Double?
    public let maximum: Double?
    public let maximumLength: Int?
    public let pattern: String?
    public let controlID: String?

    public init(
        name: String,
        kind: ToolParameterKind,
        values: [String] = [],
        minimum: Double? = nil,
        maximum: Double? = nil,
        maximumLength: Int? = nil,
        pattern: String? = nil,
        controlID: String? = nil
    ) {
        self.name = name
        self.kind = kind
        self.values = values
        self.minimum = minimum
        self.maximum = maximum
        self.maximumLength = maximumLength
        self.pattern = pattern
        self.controlID = controlID
    }

    public func accepts(_ rawValue: String) -> Bool {
        if let maximumLength, rawValue.count > maximumLength { return false }
        switch kind {
        case .boolean:
            guard ["true", "false", "1", "0"].contains(rawValue.lowercased()) else { return false }
        case .enumeration:
            guard values.contains(rawValue) else { return false }
        case .integer:
            guard let value = Int64(rawValue) else { return false }
            if let minimum, Double(value) < minimum { return false }
            if let maximum, Double(value) > maximum { return false }
        case .number:
            guard let value = Double(rawValue), value.isFinite else { return false }
            if let minimum, value < minimum { return false }
            if let maximum, value > maximum { return false }
        case .string:
            break
        }
        if let pattern {
            guard let expression = try? NSRegularExpression(pattern: pattern),
                  expression.firstMatch(
                    in: rawValue,
                    range: NSRange(rawValue.startIndex..., in: rawValue)
                  )?.range == NSRange(rawValue.startIndex..., in: rawValue) else {
                return false
            }
        }
        return true
    }
}

public struct ToolInputLimits: Sendable, Hashable, Codable {
    /// Nil only for the canonical one-file streamed input form, which has no
    /// product raw-byte cap. Numeric limits remain required for every other tool.
    public let maximumInputBytes: Int64?
    public let maximumFiles: Int
    public let maximumTotalBytes: Int64?

    public init(maximumInputBytes: Int64?, maximumFiles: Int, maximumTotalBytes: Int64?) {
        self.maximumInputBytes = maximumInputBytes
        self.maximumFiles = maximumFiles
        self.maximumTotalBytes = maximumTotalBytes
    }
}

public struct ToolCatalogEntry: Identifiable, Sendable, Hashable, Codable {
    public let id: ToolID
    public let category: ToolCategory
    public let name: LocalizedText
    public let route: LocalizedText
    public let description: LocalizedText
    public let synonymsDE: [String]
    public let synonymsEN: [String]
    public let acceptedTypes: [String]
    public let producedTypes: [String]
    public let parameters: [ToolParameterDefinition]
    public let isLocalProcessing: Bool
    public let webStatus: WebToolStatus
    public let sublabel: LocalizedText?
    public let note: LocalizedText
    public let inputLimits: ToolInputLimits?

    public init(
        id: ToolID,
        category: ToolCategory,
        name: LocalizedText,
        route: LocalizedText,
        description: LocalizedText,
        synonymsDE: [String],
        synonymsEN: [String],
        acceptedTypes: [String],
        producedTypes: [String],
        parameters: [ToolParameterDefinition],
        isLocalProcessing: Bool,
        webStatus: WebToolStatus,
        sublabel: LocalizedText?,
        note: LocalizedText,
        inputLimits: ToolInputLimits?
    ) {
        self.id = id
        self.category = category
        self.name = name
        self.route = route
        self.description = description
        self.synonymsDE = synonymsDE
        self.synonymsEN = synonymsEN
        self.acceptedTypes = acceptedTypes
        self.producedTypes = producedTypes
        self.parameters = parameters
        self.isLocalProcessing = isLocalProcessing
        self.webStatus = webStatus
        self.sublabel = sublabel
        self.note = note
        self.inputLimits = inputLimits
    }

    public func searchText(languageCode: String?) -> String {
        let german = languageCode?.lowercased().hasPrefix("de") == true
        let synonyms = german ? synonymsDE : synonymsEN
        return ([name.value(languageCode: languageCode), description.value(languageCode: languageCode)] + synonyms)
            .joined(separator: " ")
    }
}

public enum NativeToolAvailability: Sendable, Hashable {
    case ready
    case soon
}

public enum NativeCapabilityRegistry {
    public static let readyToolIDs: Set<ToolID> = [
        .convert,
        .imageedit,
        .imageresize,
        .shrink,
        .ki,
        .background,
        .ocr,
        .wm,
        .social,
        .imagecollage,
        .imagecolors,
        .exif,
        .exifview,
        .img2pdf,
        .scan,
        .merge,
        .pdfsplit,
        .pdfextract,
        .pdfimages,
        .pdftext,
        .pdfcompare,
        .form,
        .pdfpages,
        .pdfwatermark,
        .pdfnumbers,
        .pdfmetadata,
        .pdfcompress,
        .invoice,
        .passport,
        .cv,
        .pdfxlsx,
        .pdfdocx,
        .pdfembeddedimages,
        .videotrim,
        .videogif,
        .videomute,
        .videosocial,
        .videocompress,
        .videoconvert,
        .videoaudio,
        .favicon,
        .qr,
        .password,
        .hash,
        .unittime,
        .devicecheck,
        .contactfiles,
        .zipfiles,
        .audioprocess,
        .voice,
        .csv,
        .tableconvert,
        .tablemerge,
        .diff,
        .idcopy,
        .redact,
        .sign,
        .pdfa,
    ]

    public static func availability(for id: ToolID) -> NativeToolAvailability {
        readyToolIDs.contains(id) ? .ready : .soon
    }

    /// The canonical catalog is shared by web and iOS. Native screens,
    /// catalog rows and Spotlight must not repeat web-only runtimes, formats or
    /// blockers when the reviewed Apple implementation has a narrower contract.
    public static func displayName(for entry: ToolCatalogEntry) -> LocalizedText {
        switch entry.id {
        case .tableconvert:
            LocalizedText(de: "CSV ↔ JSON", en: "CSV ↔ JSON")
        case .tablemerge:
            LocalizedText(de: "CSV-Tabellen zusammenführen", en: "Merge CSV tables")
        case .diff:
            LocalizedText(de: "Datei-Textvergleich", en: "File text comparison")
        case .idcopy:
            LocalizedText(de: "Ausweiskopie als A4-PDF", en: "ID copy as A4 PDF")
        case .scan:
            LocalizedText(de: "Dokumente scannen", en: "Scan documents")
        case .devicecheck:
            LocalizedText(de: "Geräte-Test", en: "Device test")
        case .screenrecord:
            LocalizedText(de: "Bildschirmaufnahme (in Prüfung)", en: "Screen recording (under review)")
        case .upscale:
            LocalizedText(de: "Bild hochskalieren (in Prüfung)", en: "Upscale image (under review)")
        case .pdfpassword:
            LocalizedText(de: "PDF-Passwort (in Prüfung)", en: "PDF password (under review)")
        case .voice:
            LocalizedText(de: "Sprachmemo lokal transkribieren", en: "Transcribe voice memo locally")
        case .form:
            LocalizedText(de: "PDF-Formular statisch ausfüllen", en: "Fill PDF form as static PDF")
        case .pdfcompress:
            LocalizedText(de: "Raster-PDF erstellen", en: "Create raster PDF")
        case .redact:
            LocalizedText(de: "PDF dauerhaft schwärzen", en: "Permanently redact PDF")
        case .zipfiles:
            LocalizedText(de: "ZIP-Datei erstellen", en: "Create ZIP archive")
        case .sign:
            LocalizedText(de: "PDF sichtbar unterschreiben", en: "Add visible signature to PDF")
        case .pdfa:
            LocalizedText(de: "PDF/A-2b-Kandidaten vorbereiten", en: "Prepare PDF/A-2b candidate")
        case .pdfembeddedimages:
            LocalizedText(de: "Kompatible Bilder aus PDF", en: "Compatible images from PDF")
        default:
            entry.name
        }
    }

    public static func displayDescription(for entry: ToolCatalogEntry) -> LocalizedText {
        switch entry.id {
        case .convert:
            LocalizedText(
                de: "Bis zu 20 von Apple lesbare Bilder lokal als JPG oder PNG und nur bei vorhandenem Systemencoder als WebP oder AVIF neu kodieren. Animationen verwenden das erste Bild; Metadaten und eingebettete Profile werden nicht übernommen.",
                en: "Locally re-encode up to 20 Apple-readable images as JPG or PNG, and as WebP or AVIF only when a system encoder is available. Animations use the first frame; metadata and embedded profiles are not preserved."
            )
        case .background:
            LocalizedText(
                de: "Erkennbare Vordergrundobjekte vollständig lokal mit Apple Vision trennen und als transparentes PNG speichern.",
                en: "Separate recognizable foreground objects entirely locally with Apple Vision and save a transparent PNG."
            )
        case .videocompress:
            LocalizedText(
                de: "Ein von Apple lesbares Video lokal mit Apples kleinster H.264/AAC-Voreinstellung und einer klar geprüften Zielobergrenze als MP4 exportieren. HDR, Dolby Vision, Alpha, 10 Bit und variable Bildzeiten bleiben nicht erhalten.",
                en: "Export an Apple-readable video locally as MP4 with Apple's smallest H.264/AAC preset and a clearly verified target ceiling. HDR, Dolby Vision, alpha, 10-bit depth, and variable frame timing are not preserved."
            )
        case .videoconvert:
            LocalizedText(
                de: "Ein von Apple lesbares Video lokal als H.264/AAC in MP4 oder MOV neu kodieren; dieser AVFoundation-Exportpfad bietet kein WebM an. HDR, Dolby Vision, Alpha, 10 Bit und variable Bildzeiten bleiben nicht erhalten.",
                en: "Re-encode an Apple-readable video locally as H.264/AAC in MP4 or MOV; this AVFoundation export path does not offer WebM. HDR, Dolby Vision, alpha, 10-bit depth, and variable frame timing are not preserved."
            )
        case .videoaudio:
            LocalizedText(
                de: "Die erste von Apple lesbare Tonspur eines Videos lokal als AAC in einer M4A-Datei neu kodieren. Die Eingabespur muss zwischen 8 und 192 kHz sowie 1 bis 8 Kanäle haben.",
                en: "Re-encode the first Apple-readable audio track of a video locally as AAC in an M4A file. The input track must have a sample rate from 8 to 192 kHz and 1 to 8 channels."
            )
        case .videotrim:
            LocalizedText(
                de: "Einen gewählten Bereich aus der ersten von Apple lesbaren Bildspur und optional der ersten überlappenden Tonspur lokal als H.264/AAC-MP4 neu kodieren. Untertitel, Kapitel und Quellmetadaten entfallen; die Ausgabe ist auf zwei Stunden begrenzt.",
                en: "Locally re-encode a selected range from the first Apple-readable video track and optional first overlapping audio track as H.264/AAC MP4. Subtitles, chapters, and source metadata are removed; output is limited to two hours."
            )
        case .videogif:
            LocalizedText(
                de: "Aus einem gewählten Bereich der ersten von Apple lesbaren Bildspur lokal ein ausgerichtetes animiertes GIF ohne Ton erstellen. Höchstens 12 Sekunden, 15 FPS, 720 × 1280 Pixel, 180 Frames und 50 MiB Ausgabe.",
                en: "Create an orientation-aware animated GIF locally from a selected range of the first Apple-readable video track. No audio; limited to 12 seconds, 15 FPS, 720 × 1280 pixels, 180 frames, and 50 MiB output."
            )
        case .videomute:
            LocalizedText(
                de: "Die erste von Apples lokaler AVFoundation lesbare Bildspur behalten und alle Tonspuren, Untertitel, Kapitel und Quellmetadaten entfernen. Ausgabe als MP4: Die Bildspur wird ohne Neucodierung durchgereicht, wenn der geprüfte Export möglich ist, andernfalls als H.264-MP4 neu kodiert.",
                en: "Keep the first video track readable by Apple's local AVFoundation and remove all audio tracks, subtitles, chapters, and source metadata. Output is MP4: the video track is passed through without re-encoding when the validated export is available; otherwise it is re-encoded as H.264 MP4."
            )
        case .videosocial:
            LocalizedText(
                de: "Die erste von Apple lesbare Bildspur und optional die erste überlappende Tonspur lokal als exaktes 1080 × 1920- oder 1080 × 1080-H.264/AAC-MP4 ausgeben, mittig beschnitten oder mit schwarzen Rändern. Untertitel, Kapitel und Quellmetadaten entfallen; höchstens 30 Minuten.",
                en: "Output the first Apple-readable video track and optional first overlapping audio track locally as an exact 1080 × 1920 or 1080 × 1080 H.264/AAC MP4, centre-cropped or with black borders. Subtitles, chapters, and source metadata are removed; limited to 30 minutes."
            )
        case .csv:
            LocalizedText(
                de: "Eine UTF-8-CSV mit Kopfzeile lokal zusammenfassen, begrenzt voranzeigen und optional nach Text filtern; kein XLSX, SQL oder Pivot.",
                en: "Summarize a UTF-8 CSV with a header locally, show a bounded preview, and optionally filter by text; no XLSX, SQL, or pivot."
            )
        case .audioprocess:
            LocalizedText(
                de: "Die erste von Apple lesbare Tonspur optional lokal zuschneiden und als AAC in einer M4A-Datei neu kodieren.",
                en: "Optionally trim the first Apple-readable audio track locally and re-encode it as AAC in an M4A file."
            )
        case .voice:
            LocalizedText(
                de: "Eine von Apple lesbare Audiodatei bis 1 GiB und fünf Minuten nach sichtbarer Freigabe ausschließlich mit der auf diesem Gerät verfügbaren Apple-On-Device-Erkennung in einer ausdrücklich gewählten Sprache als TXT speichern. Die geschützte lokale Vorbereitung liest höchstens 1 MiB gleichzeitig. Keine automatische Spracherkennung und kein Netzwerk-Ausweichweg.",
                en: "Save one Apple-readable audio file up to 1 GiB and five minutes as TXT after explicit permission, using only Apple on-device recognition available on this device for an explicitly chosen language. Protected local staging reads at most 1 MiB at a time. No automatic language detection and no network fallback."
            )
        case .ocr:
            LocalizedText(
                de: "Ein Bild oder eine ungeschützte PDF bis 150 MiB und 50 Seiten lokal, seitenweise mit Apple Vision auf Deutsch und/oder Englisch erkennen und als TXT bis 4.000.000 UTF-8-Byte speichern. PDF-Seiten werden mit 180 dpi bis 4.096 px/12 MP gerendert.",
                en: "Recognize one image or unlocked PDF up to 150 MiB and 50 pages locally, page by page with Apple Vision in German and/or English, then save TXT up to 4,000,000 UTF-8 bytes. PDF pages render at 180 dpi up to 4,096 px/12 MP."
            )
        case .hash:
            LocalizedText(
                de: "Den SHA-256 einer Datei lokal in 1-MiB-Abschnitten berechnen und optional konstantzeitnah mit einem erwarteten 64-stelligen Hexwert vergleichen. Es gibt keine Produkt-Rohbytengrenze; der UInt64-Bytezähler, der gewählte Dateianbieter und verfügbare Geräteressourcen bleiben praktische Grenzen.",
                en: "Calculate a file's SHA-256 locally in 1 MiB chunks and optionally compare it in near-constant time with an expected 64-digit hexadecimal value. There is no product raw-byte cap; the UInt64 byte counter, selected Files provider, and available device resources remain practical bounds."
            )
        case .unittime:
            LocalizedText(
                de: "Endliche Werte zwischen kompatiblen gängigen Einheiten in zehn Kategorien mit Apple Foundation umrechnen oder ein lokales Datum mit Uhrzeit zwischen den von Foundation bereitgestellten Zeitzonen umrechnen. Lokale Zeiten, die wegen einer Sommerzeitumstellung nicht existieren, werden abgelehnt.",
                en: "Convert finite values between compatible common units in ten categories with Apple Foundation, or convert a local date and time between time zones provided by Foundation. Nonexistent local daylight-saving times are rejected."
            )
        case .tableconvert:
            LocalizedText(
                de: "Eine UTF-8-CSV mit eindeutiger Kopfzeile lokal in ein JSON-Array flacher Objekte umwandeln oder diese JSON-Teilmenge als CSV speichern; kein XLSX.",
                en: "Convert a UTF-8 CSV with a unique header locally to a JSON array of flat objects, or save that JSON subset as CSV; no XLSX."
            )
        case .tablemerge:
            LocalizedText(
                de: "2 bis 20 UTF-8-CSV-Dateien mit exakt derselben eindeutigen Kopfzeile lokal in der angezeigten Reihenfolge aneinanderhängen; kein XLSX, Spalten-Mapping oder Deduplizieren.",
                en: "Append 2 to 20 UTF-8 CSV files with exactly the same unique header locally in the shown order; no XLSX, column mapping, or deduplication."
            )
        case .diff:
            LocalizedText(
                de: "Auslesbaren Text aus zwei UTF-8-Textdateien oder durchsuchbaren PDFs lokal auf Wortebene vergleichen und als begrenzten TXT-Bericht speichern; kein DOCX, UTF-16, Binär- oder Layoutvergleich.",
                en: "Compare readable text from two UTF-8 text files or searchable PDFs locally at word level and save a bounded TXT report; no DOCX, UTF-16, binary, or layout comparison."
            )
        case .idcopy:
            LocalizedText(
                de: "Ein oder zwei von Apple lesbare Rasterbilder lokal neu rendern und in nominellen ID-1-Rahmen auf einer A4-PDF anordnen; kein Zuschneiden, Schwärzen oder JPG-Export.",
                en: "Redraw one or two Apple-readable raster images locally and place them in nominal ID-1 frames on an A4 PDF; no cropping, redaction, or JPG export."
            )
        case .scan:
            LocalizedText(
                de: "Bis zu 20 erfasste oder ausgewählte Bilder lokal als A4-PDF mit Dokument-, Graustufen- oder Originaldarstellung speichern. Die iOS-Dokumentkamera kann einen Systemzuschnitt liefern; die App führt keine eigene Perspektivkorrektur oder OCR aus.",
                en: "Save up to 20 captured or selected images locally as an A4 PDF with document, greyscale, or original appearance. The iOS document camera may provide a system crop; the app performs no perspective correction or OCR of its own."
            )
        case .devicecheck:
            LocalizedText(
                de: "Kameravorschau, momentanen Mikrofonpegel und Tastatureingaben getrennt auf diesem iPhone oder iPad prüfen. Jede Hardwareprüfung beginnt erst nach einer sichtbaren Bestätigung; die App nimmt nichts auf, speichert keine Eingaben und erzeugt keine Datei.",
                en: "Check the camera preview, momentary microphone level, and keyboard input separately on this iPhone or iPad. Each hardware check begins only after a visible confirmation; the app records nothing, stores no input, and creates no file."
            )
        case .screenrecord:
            LocalizedText(
                de: "Noch nicht nativ verfügbar. ReplayKit kann nur WITHOUT. selbst aufnehmen, nicht andere Apps, iPad-Fenster oder Browser-Tabs. Die Streaming-API liefert Samplepuffer; ein sicherer AVAssetWriter-Pfad mit fortlaufender Größenbegrenzung, Abbruch-, Unterbrechungs- und Zeitstempelbehandlung ist jedoch noch nicht implementiert oder auf iPhone und iPad geprüft.",
                en: "Not yet available natively. ReplayKit can record only WITHOUT. itself, not other apps, iPad windows, or browser tabs. Its streaming API supplies sample buffers, but a safe AVAssetWriter path with continuous size bounds, cancellation, interruption, and timestamp handling has not yet been implemented or verified on iPhone and iPad."
            )
        case .upscale:
            LocalizedText(
                de: "Noch nicht nativ verfügbar. Der Webpfad mit AMD SESR ist keine native Apple-Runtime; ein permissiv belegter Core-ML-Pfad muss erst Qualitäts-, Speicher-, Geräte-, Lizenz- und Supply-Chain-Gates bestehen.",
                en: "Not yet available natively. The AMD SESR web path is not a native Apple runtime; a permissively proven Core ML path must first pass quality, memory, device, license, and supply-chain gates."
            )
        case .pdfpassword:
            LocalizedText(
                de: "Noch nicht nativ verfügbar. Die qpdf-WASM-Weblaufzeit wird nicht in die App übernommen; ein nativer, lizenzkonformer Pfad muss Verschlüsselungs-, Kompatibilitäts-, Speicher-, Abbruch- und Sicherheitsgates bestehen.",
                en: "Not yet available natively. The qpdf WebAssembly web runtime is not bundled into the app; a native license-compliant path must pass encryption, compatibility, memory, cancellation, and security gates."
            )
        case .form:
            LocalizedText(
                de: "Normale einzeilige Textfelder und einzelne Checkboxen lokal ausfüllen und jede Seite als neue statische sRGB-Bild-PDF speichern. Formularfelder, Skripte, Signaturen, Links, Anhänge, Metadaten, Suchtext, Vektoren und die genaue Feldgestaltung bleiben nicht erhalten.",
                en: "Fill ordinary single-line text fields and independent checkboxes locally, then save every page as a new static sRGB image PDF. Form fields, scripts, signatures, links, attachments, metadata, searchable text, vectors, and exact field styling are not preserved."
            )
        case .pdfcompress:
            LocalizedText(
                de: "Jede Seite einer ungeschützten PDF lokal als deckendes sRGB-JPEG neu rendern. Durchsuchbarer Text und andere PDF-Strukturen bleiben nicht erhalten; es gibt keine Zielgröße und die Ausgabe kann größer sein.",
                en: "Locally redraw every page of an unprotected PDF as an opaque sRGB JPEG. Searchable text and other PDF structures are not preserved; there is no target size and the output can be larger."
            )
        case .redact:
            LocalizedText(
                de: "Eine ungeschützte PDF lokal als deckende, verlustfrei eingebettete sRGB-Rasterseiten neu aufbauen und ausgewählte Bereiche schwarz überschreiben; kein Bildimport und keine durchsuchbaren oder interaktiven PDF-Strukturen.",
                en: "Locally rebuild an unprotected PDF as opaque, losslessly embedded sRGB raster pages and overwrite selected areas in black; no image import and no searchable or interactive PDF structures."
            )
        case .zipfiles:
            LocalizedText(
                de: "Eine bis 20 reguläre Dateien lokal mit unveränderten, unkomprimierten Bytes und sicheren flachen Namen in ein ZIP schreiben; kein Entpacken, Prüfen, Komprimieren oder Erhalt von Ordnern.",
                en: "Write 1 to 20 regular files locally into a ZIP with unchanged, uncompressed bytes and safe flat names; no extraction, inspection, compression, or folder preservation."
            )
        case .sign:
            LocalizedText(
                de: "Eine Unterschrift zeichnen oder als PNG, JPEG oder WebP importieren, als frisches sRGB-PNG ohne Quellmetadaten oder eingebettete Profile vorbereiten und mit optionalem Datum/Ort frei auf einer PDF-Seite platzieren. Bildhintergrund oder Transparenz bleiben erhalten; geteilt wird nur die fertige PDF. Der separate App Intent bleibt auf getippte Namen begrenzt. Die sichtbare Markierung bietet weder kryptografische Integrität noch Identitätsnachweis und ist keine zertifikatsbasierte, qualifizierte oder rechtsgültig geprüfte digitale Signatur; PDF-Software kann sie bearbeiten oder entfernen.",
                en: "Draw a signature or import PNG, JPEG, or WebP, prepare it as a fresh sRGB PNG without source metadata or embedded profiles, and freely place it on one PDF page with optional date/location. The image background or transparency is preserved; only the finished PDF is shared. The separate App Intent remains limited to a typed name. The visible mark provides neither cryptographic integrity nor identity proof and is not a certificate-backed, qualified, or legally validated digital signature; PDF software can edit or remove it."
            )
        case .pdfa:
            LocalizedText(
                de: "Eine ungeschützte PDF lokal als deckende sRGB-Rasterseiten neu aufbauen und Quartz-PDF/A-2b-Kennzeichnung samt eingebettetem sRGB-Profil verlangen. Nur vorbereitet, nicht validiert; vor der Archivannahme ist eine externe PDF/A-Prüfung erforderlich.",
                en: "Locally rebuild an unprotected PDF as opaque sRGB raster pages and require Quartz PDF/A-2b identification plus an embedded sRGB profile. Prepared, not validated; external PDF/A validation is required before archival acceptance."
            )
        case .pdfembeddedimages:
            LocalizedText(
                de: "Nur echte, eigenständige 8-Bit DeviceRGB- oder DeviceGray-JPEG-Bildobjekte ohne Masken oder PDF-Dekodiertransforms lokal als PNG speichern. Keine gerenderten Seiten; Flate/JPX/CCITT, CMYK/ICC/Indexed, Masken und nicht eindeutig darstellbare Bilder werden übersprungen.",
                en: "Save only real standalone 8-bit DeviceRGB or DeviceGray JPEG image objects without masks or PDF decode transforms as local PNGs. No rendered pages; Flate/JPX/CCITT, CMYK/ICC/Indexed, masks, and images that cannot be represented unambiguously are skipped."
            )
        default:
            entry.description
        }
    }

    public static func displaySublabel(for entry: ToolCatalogEntry) -> LocalizedText? {
        switch entry.id {
        case .background:
            LocalizedText(de: "Apple Vision · transparentes PNG", en: "Apple Vision · transparent PNG")
        case .videocompress:
            LocalizedText(de: "Zielobergrenze · H.264/AAC-MP4", en: "target ceiling · H.264/AAC MP4")
        case .videoconvert:
            LocalizedText(de: "MP4 · MOV · H.264/AAC", en: "MP4 · MOV · H.264/AAC")
        case .videoaudio:
            LocalizedText(de: "erste Tonspur als AAC-M4A", en: "first track as AAC M4A")
        case .videotrim:
            LocalizedText(de: "Zeitbereich · H.264/AAC-MP4", en: "time range · H.264/AAC MP4")
        case .videogif:
            LocalizedText(de: "bis 12 s · bis 15 FPS · ohne Ton", en: "up to 12 s · up to 15 FPS · no audio")
        case .videomute:
            LocalizedText(de: "MP4 · ohne Ton · Durchreichen oder H.264", en: "MP4 · no audio · passthrough or H.264")
        case .videosocial:
            LocalizedText(de: "9:16 · 1:1 · H.264/AAC-MP4", en: "9:16 · 1:1 · H.264/AAC MP4")
        case .csv:
            LocalizedText(de: "zusammenfassen · nach Text filtern", en: "summarize · text filter")
        case .audioprocess:
            LocalizedText(de: "zuschneiden · AAC-M4A", en: "trim · AAC M4A")
        case .voice:
            LocalizedText(de: "Apple On-Device · Sprache wählen · TXT", en: "Apple on-device · choose language · TXT")
        case .convert:
            LocalizedText(de: "JPG/PNG · WebP/AVIF falls verfügbar", en: "JPG/PNG · WebP/AVIF when available")
        case .ocr:
            LocalizedText(de: "Apple Vision · 50 Seiten · TXT", en: "Apple Vision · 50 pages · TXT")
        case .hash:
            LocalizedText(de: "SHA-256 · 1-MiB-Streaming", en: "SHA-256 · 1 MiB streaming")
        case .unittime:
            LocalizedText(de: "Foundation · Systemzeitzonen", en: "Foundation · system time zones")
        case .tableconvert:
            LocalizedText(de: "CSV ↔ flaches JSON", en: "CSV ↔ flat JSON")
        case .tablemerge:
            LocalizedText(de: "2–20 CSVs · nur anhängen", en: "2–20 CSVs · append only")
        case .diff:
            LocalizedText(de: "UTF-8-Text · durchsuchbare PDF", en: "UTF-8 text · searchable PDF")
        case .idcopy:
            LocalizedText(de: "A4-PDF · nominelles ID-1-Format", en: "A4 PDF · nominal ID-1 size")
        case .scan:
            LocalizedText(de: "Kamera oder Dateien · A4-PDF", en: "camera or Files · A4 PDF")
        case .devicecheck:
            LocalizedText(de: "Live-Vorschau · Pegel · Tastatur", en: "live preview · level · keyboard")
        case .screenrecord:
            LocalizedText(de: "nur WITHOUT. möglich · Prüfung ausstehend", en: "WITHOUT. only possible · review pending")
        case .upscale:
            LocalizedText(de: "kein nativer Prozessor · Prüfung ausstehend", en: "no native processor · review pending")
        case .pdfpassword:
            LocalizedText(de: "kein nativer Prozessor · Prüfung ausstehend", en: "no native processor · review pending")
        case .form:
            LocalizedText(de: "Textfelder + Checkboxen · statische PDF", en: "text fields + checkboxes · static PDF")
        case .pdfcompress:
            LocalizedText(de: "verlustbehaftet · 96/150 dpi · keine Zielgröße", en: "lossy · 96/150 dpi · no target size")
        case .redact:
            LocalizedText(de: "nur PDF · irreversibel · 150 dpi", en: "PDF only · irreversible · 150 dpi")
        case .zipfiles:
            LocalizedText(de: "1–20 Dateien · STORE · nur erstellen", en: "1–20 files · STORE · create only")
        case .sign:
            LocalizedText(de: "zeichnen/importieren · Datum/Ort · finale PDF", en: "draw/import · date/location · finished PDF")
        case .pdfa:
            LocalizedText(de: "Kandidat · vorbereitet, nicht validiert", en: "candidate · prepared, not validated")
        case .pdfembeddedimages:
            LocalizedText(de: "JPEG-XObjects → einzelne PNGs", en: "JPEG XObjects → individual PNGs")
        default:
            entry.sublabel
        }
    }

    public static func searchTerms(for entry: ToolCatalogEntry, languageCode: String?) -> [String] {
        let german = languageCode?.lowercased().hasPrefix("de") == true
        switch entry.id {
        case .videoconvert:
            return german
                ? ["MOV in MP4", "MP4 in MOV", "Videoformat ändern", "iPhone Video", "H.264 AAC"]
                : ["MOV to MP4", "MP4 to MOV", "change video format", "iPhone video", "H.264 AAC"]
        case .videoaudio:
            return german
                ? ["Tonspur extrahieren", "MOV Ton speichern", "Audio aus MP4", "Video zu M4A", "AAC"]
                : ["extract audio track", "save MOV audio", "audio from MP4", "video to M4A", "AAC"]
        case .csv:
            return german
                ? ["CSV prüfen", "CSV zusammenfassen", "Spaltenstatistik", "CSV filtern", "UTF-8"]
                : ["inspect CSV", "summarize CSV", "column statistics", "filter CSV", "UTF-8"]
        case .audioprocess:
            return german
                ? ["Audio zuschneiden", "M4A schneiden", "Audio in AAC", "Ton kürzen"]
                : ["trim audio", "trim M4A", "audio to AAC", "shorten audio"]
        case .voice:
            return german
                ? ["Sprachmemo lokal transkribieren", "Audio zu Text", "Apple Spracherkennung", "TXT aus Audio", "kein Upload"]
                : ["transcribe voice memo locally", "audio to text", "Apple speech recognition", "TXT from audio", "no upload"]
        case .tableconvert:
            return german
                ? ["CSV in JSON", "JSON in CSV", "flache Objekte", "UTF-8 Tabelle"]
                : ["CSV to JSON", "JSON to CSV", "flat objects", "UTF-8 table"]
        case .tablemerge:
            return german
                ? ["CSV-Dateien anhängen", "Tabellen stapeln", "gleiche Spalten", "UTF-8 CSV"]
                : ["append CSV files", "stack tables", "same columns", "UTF-8 CSV"]
        case .diff:
            return german
                ? ["Textdateien vergleichen", "PDF-Text vergleichen", "Versionen", "Wortunterschiede"]
                : ["compare text files", "compare PDF text", "versions", "word differences"]
        case .idcopy:
            return german
                ? ["Ausweiskopie A4", "Vorderseite Rückseite", "ID-1 Kartenformat", "Dokumentkopie PDF"]
                : ["ID copy A4", "front and back", "ID-1 card size", "document copy PDF"]
        case .scan:
            return german
                ? ["Dokument scannen", "Foto zu PDF", "Scan PDF", "mehrseitiges PDF", "Schwarzweiß PDF"]
                : ["scan document", "photo to PDF", "scan PDF", "multi-page PDF", "black and white PDF"]
        case .devicecheck:
            return german
                ? ["Mikrofon testen", "Kamera testen", "Webcam testen", "Tastatur testen", "Kamera geht nicht"]
                : ["test microphone", "test camera", "test webcam", "test keyboard", "camera not working"]
        case .screenrecord:
            return german
                ? ["WITHOUT aufnehmen", "App aufnehmen", "Bildschirmaufnahme App", "ReplayKit", "keine anderen Apps"]
                : ["record WITHOUT", "record app", "app screen recording", "ReplayKit", "not other apps"]
        case .pdfcompress:
            return german
                ? ["PDF rasterisieren", "Scan-PDF abflachen", "JPEG-Seiten", "verlustbehaftete PDF"]
                : ["rasterize PDF", "flatten scanned PDF", "JPEG pages", "lossy PDF"]
        case .redact:
            return german
                ? ["PDF schwärzen", "PDF-Text entfernen", "Daten unkenntlich machen", "Raster-PDF"]
                : ["redact PDF", "remove PDF text", "black out PDF", "raster PDF"]
        case .zipfiles:
            return german
                ? ["ZIP erstellen", "Dateien bündeln", "unkomprimiertes ZIP", "flache Dateinamen"]
                : ["create ZIP", "bundle files", "uncompressed ZIP", "flat filenames"]
        case .sign:
            return german
                ? ["Unterschrift zeichnen", "Unterschrift Bild importieren", "Datum Ort PDF", "sichtbare PDF-Unterschrift"]
                : ["draw signature", "import signature image", "date location PDF", "visible PDF signature"]
        case .pdfa:
            return german
                ? ["PDF A", "PDF/A-2b", "Archivkandidat", "statische Rasterseiten"]
                : ["PDF A", "PDF/A-2b", "archive candidate", "static raster pages"]
        case .pdfembeddedimages:
            return german
                ? ["PDF Bilder extrahieren", "eingebettete JPEGs", "PDF Bild speichern", "keine Seitenbilder"]
                : ["extract PDF images", "embedded JPEGs", "save PDF image", "not page rendering"]
        default:
            return german ? entry.synonymsDE : entry.synonymsEN
        }
    }

    public static func searchText(for entry: ToolCatalogEntry, languageCode: String?) -> String {
        ([
            displayName(for: entry).value(languageCode: languageCode),
            displayDescription(for: entry).value(languageCode: languageCode),
        ] + searchTerms(for: entry, languageCode: languageCode)).joined(separator: " ")
    }
}
