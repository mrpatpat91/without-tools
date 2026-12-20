import Foundation
import Observation
import WithoutCore

enum AppLanguage: String, CaseIterable, Identifiable {
    case system
    case de
    case en

    var id: String { rawValue }

    var locale: Locale {
        switch self {
        case .system: .current
        case .de: Locale(identifier: "de")
        case .en: Locale(identifier: "en")
        }
    }

    var displayName: String {
        switch self {
        case .system: "System"
        case .de: "Deutsch"
        case .en: "English"
        }
    }
}

@MainActor
@Observable
final class AppModel {
    private static let languageDefaultsKey = "appLanguage"

    var selectedToolID: ToolID?
    private(set) var launchParameters: [ToolID: [String: String]] = [:]
    var language: AppLanguage {
        didSet {
            UserDefaults.standard.set(language.rawValue, forKey: Self.languageDefaultsKey)
        }
    }

    init() {
        let stored = UserDefaults.standard.string(forKey: Self.languageDefaultsKey)
        language = AppLanguage(rawValue: stored ?? "") ?? .system
    }

    var languageCode: String? {
        language.locale.language.languageCode?.identifier
    }

    var isGerman: Bool {
        languageCode?.lowercased().hasPrefix("de") == true
    }

    func text(de: String, en: String) -> String {
        isGerman ? de : en
    }

    func errorText(for error: Error) -> String {
        switch error {
        case ImageShrinkError.invalidTarget:
            text(de: "Gib eine positive Zielgröße in KB ein.", en: "Enter a positive target size in KB.")
        case let ImageShrinkError.targetTooLarge(maximumKilobytes):
            text(
                de: "Die Zielgröße darf höchstens \(maximumKilobytes) KB betragen.",
                en: "The target size must not exceed \(maximumKilobytes) KB."
            )
        case let ImageShrinkError.inputTooLarge(maximumBytes):
            sizeLimitText(kindDE: "Das Bild", kindEN: "The image", maximumBytes: maximumBytes)
        case let ImageShrinkError.sourceDimensionsExceeded(maximumPixels, maximumEdge):
            text(
                de: "Das Quellbild darf höchstens \(maximumPixels / 1_000_000) Megapixel und \(maximumEdge) px pro Kante haben.",
                en: "The source image must not exceed \(maximumPixels / 1_000_000) megapixels or \(maximumEdge) px per edge."
            )
        case ImageShrinkError.unsupportedImage:
            text(de: "Die gewählte Datei ist kein unterstütztes Bild.", en: "The selected file is not a supported image.")
        case ImageShrinkError.encodingFailed:
            text(de: "Das JPG konnte nicht erstellt werden.", en: "The JPG result could not be created.")
        case ImageShrinkError.allocationFailed:
            text(de: "Das Bild ist für den verfügbaren Gerätespeicher zu groß.", en: "The image is too large for the available device memory.")
        case let SHA256ServiceError.fileTooLarge(maximumBytes):
            sizeLimitText(kindDE: "Die Datei", kindEN: "The file", maximumBytes: maximumBytes)
        case SHA256ServiceError.invalidExpectedHash:
            text(
                de: "Der erwartete SHA-256 muss genau 64 hexadezimale Zeichen enthalten.",
                en: "The expected SHA-256 value must contain exactly 64 hexadecimal characters."
            )
        case PasswordGeneratorError.noCharacterGroups:
            text(de: "Wähle mindestens eine Zeichengruppe.", en: "Select at least one character group.")
        case let PasswordGeneratorError.tooShort(minimum):
            text(
                de: "Für diese Auswahl sind mindestens \(minimum) Zeichen nötig.",
                en: "The password needs at least \(minimum) characters for the selected groups."
            )
        case let PasswordGeneratorError.tooLong(maximum):
            text(
                de: "Diese Version unterstützt höchstens \(maximum) Zeichen.",
                en: "This version supports passwords up to \(maximum) characters."
            )
        case PasswordGeneratorError.entropyFailure:
            text(de: "Die sichere Zufallserzeugung ist fehlgeschlagen.", en: "Secure random generation failed.")
        case QRCodeError.emptyPayload:
            text(de: "Gib Inhalt für den QR-Code ein.", en: "Enter content for the QR code.")
        case let QRCodeError.payloadTooLong(maximumBytes):
            text(
                de: "Der QR-Inhalt überschreitet das lokale Limit von \(maximumBytes) Byte.",
                en: "The QR payload exceeds the local \(maximumBytes)-byte limit."
            )
        case QRCodeError.invalidWiFiName:
            text(de: "Gib einen WLAN-Namen ein.", en: "Enter a Wi-Fi network name.")
        case QRCodeError.generationFailed:
            text(de: "Der QR-Code konnte nicht erstellt werden.", en: "The QR code could not be generated.")
        case UnitTimeError.nonFiniteValue:
            text(de: "Gib eine endliche Zahl ein.", en: "Enter a finite number.")
        case UnitTimeError.incompatibleUnits:
            text(de: "Wähle zwei Einheiten derselben Kategorie.", en: "Choose two units from the same category.")
        case UnitTimeError.unknownTimeZone:
            text(de: "Wähle gültige Zeitzonen.", en: "Choose valid time zones.")
        case UnitTimeError.invalidLocalTime:
            text(
                de: "Diese lokale Uhrzeit existiert in der gewählten Ausgangszeitzone nicht.",
                en: "This local time does not exist in the selected source time zone."
            )
        case ContactFileError.missingTitle:
            text(de: "Gib einen Veranstaltungstitel ein.", en: "Enter an event title.")
        case ContactFileError.invalidDateRange:
            text(de: "Das Ende muss nach dem Beginn liegen.", en: "The event must end after it starts.")
        case ContactFileError.invalidTimeZone:
            text(de: "Wähle eine gültige Zeitzone.", en: "Choose a valid time zone.")
        case ContactFileError.missingContactName:
            text(de: "Gib mindestens einen Namen oder eine Organisation ein.", en: "Enter at least a name or organization.")
        case ContactFileError.fieldTooLong:
            text(de: "Ein Feld überschreitet das lokale Zeichenlimit.", en: "A field exceeds the local character limit.")
        case NativeOCRError.invalidLimits:
            text(de: "Die lokalen OCR-Sicherheitsgrenzen sind ungültig.", en: "The local OCR safety limits are invalid.")
        case NativeOCRError.noLanguagesSelected:
            text(de: "Wähle Deutsch, Englisch oder beides.", en: "Choose German, English, or both.")
        case let NativeOCRError.unsupportedLanguages(languages):
            text(
                de: "Dieses Gerät unterstützt die gewählte OCR-Sprache nicht: \(languages.map(\.rawValue).joined(separator: ", ")).",
                en: "This device does not support the requested OCR language: \(languages.map(\.rawValue).joined(separator: ", "))."
            )
        case let NativeOCRError.inputTooLarge(maximumBytes):
            sizeLimitText(kindDE: "Die Datei", kindEN: "The file", maximumBytes: maximumBytes)
        case NativeOCRError.unreadableInput:
            text(de: "Die gewählte Datei konnte nicht gelesen werden.", en: "The selected file could not be read.")
        case NativeOCRError.unsupportedImage:
            text(de: "Die gewählte Datei ist kein unterstütztes Bild.", en: "The selected file is not a supported image.")
        case let NativeOCRError.sourcePixelLimitExceeded(maximumPixels, maximumEdge):
            text(
                de: "Das Quellbild darf höchstens \(maximumPixels / 1_000_000) Megapixel und \(maximumEdge) px pro Kante haben.",
                en: "The source image must not exceed \(maximumPixels / 1_000_000) megapixels or \(maximumEdge) px per edge."
            )
        case NativeOCRError.invalidPDF:
            text(de: "Die gewählte Datei ist kein lesbares PDF.", en: "The selected file is not a readable PDF.")
        case NativeOCRError.passwordProtectedPDF:
            text(de: "Entsperre das PDF vor der Texterkennung.", en: "Unlock the PDF before text recognition.")
        case NativeOCRError.emptyPDF:
            text(de: "Das PDF enthält keine Seiten.", en: "The PDF contains no pages.")
        case let NativeOCRError.tooManyPages(maximumPages):
            text(
                de: "Die OCR unterstützt lokal höchstens \(maximumPages) Seiten.",
                en: "Local OCR supports up to \(maximumPages) pages."
            )
        case let NativeOCRError.unavailablePDFPage(pageNumber):
            text(de: "Seite \(pageNumber) konnte nicht geöffnet werden.", en: "Page \(pageNumber) could not be opened.")
        case let NativeOCRError.pageRenderFailed(pageNumber):
            text(de: "Seite \(pageNumber) konnte nicht sicher gerendert werden.", en: "Page \(pageNumber) could not be rendered safely.")
        case let NativeOCRError.outputTooLarge(maximumUTF8Bytes):
            text(
                de: "Der erkannte Text überschreitet das lokale Limit von \(maximumUTF8Bytes) Byte.",
                en: "The recognized text exceeds the local \(maximumUTF8Bytes)-byte limit."
            )
        case NativeOCRError.recognitionFailed:
            text(de: "Die Texterkennung ist auf diesem Gerät fehlgeschlagen.", en: "Text recognition failed on this device.")
        case NativeBackgroundRemovalError.invalidLimits:
            text(de: "Die lokalen Bildgrenzen sind ungültig.", en: "The local image limits are invalid.")
        case let NativeBackgroundRemovalError.inputTooLarge(maximumBytes):
            sizeLimitText(kindDE: "Das Bild", kindEN: "The image", maximumBytes: maximumBytes)
        case NativeBackgroundRemovalError.unreadableInput:
            text(de: "Das gewählte Bild konnte nicht gelesen werden.", en: "The selected image could not be read.")
        case NativeBackgroundRemovalError.unsupportedImage:
            text(de: "Die gewählte Datei ist kein unterstütztes Bild.", en: "The selected file is not a supported image.")
        case let NativeBackgroundRemovalError.pixelLimitExceeded(maximumPixels, maximumEdge):
            text(
                de: "Das Quellbild darf höchstens \(maximumPixels / 1_000_000) Megapixel und \(maximumEdge) px pro Kante haben.",
                en: "The source image must not exceed \(maximumPixels / 1_000_000) megapixels or \(maximumEdge) px per edge."
            )
        case NativeBackgroundRemovalError.noForegroundFound:
            text(de: "Es wurde kein trennbares Vordergrundobjekt gefunden.", en: "No separable foreground object was found.")
        case NativeBackgroundRemovalError.processingFailed:
            text(de: "Die Vordergrundmaske konnte nicht erstellt werden.", en: "The foreground mask could not be generated.")
        case NativeBackgroundRemovalError.encodingFailed:
            text(de: "Das transparente PNG konnte nicht erstellt werden.", en: "The transparent PNG could not be created.")
        case let NativeBackgroundRemovalError.outputTooLarge(maximumBytes):
            sizeLimitText(kindDE: "Das PNG", kindEN: "The PNG", maximumBytes: UInt64(maximumBytes))
        case let NativeImageProcessingError.inputTooLarge(maximumBytes):
            sizeLimitText(kindDE: "Das Bild", kindEN: "The image", maximumBytes: maximumBytes)
        case let NativeImageProcessingError.totalInputTooLarge(maximumBytes):
            sizeLimitText(kindDE: "Die Bildauswahl", kindEN: "The image selection", maximumBytes: maximumBytes)
        case let NativeImageProcessingError.totalOutputTooLarge(maximumBytes):
            sizeLimitText(kindDE: "Die Ergebnisse", kindEN: "The results", maximumBytes: maximumBytes)
        case NativeImageProcessingError.unreadableInput:
            text(de: "Das gewählte Bild konnte nicht gelesen werden.", en: "The selected image could not be read.")
        case NativeImageProcessingError.unsupportedImage:
            text(
                de: "Das Bildformat wird auf diesem Gerät nicht unterstützt.",
                en: "The image format is not supported on this device."
            )
        case NativeImageProcessingError.invalidDimensions:
            text(de: "Das Bild hat ungültige Abmessungen.", en: "The image has invalid dimensions.")
        case let NativeImageProcessingError.sourcePixelLimitExceeded(maximumPixels):
            text(
                de: "Das Bild überschreitet das lokale Dekodierlimit von \(maximumPixels / 1_000_000) Megapixeln.",
                en: "The image exceeds the local \(maximumPixels / 1_000_000)-megapixel decode limit."
            )
        case let NativeImageProcessingError.outputPixelLimitExceeded(maximumPixels, maximumEdge):
            text(
                de: "Das Ergebnis darf höchstens \(maximumPixels / 1_000_000) Megapixel und \(maximumEdge) px pro Kante haben.",
                en: "The result must not exceed \(maximumPixels / 1_000_000) megapixels or \(maximumEdge) px per edge."
            )
        case let NativeImageProcessingError.tooFewImages(minimum):
            text(de: "Wähle mindestens \(minimum) Bilder.", en: "Choose at least \(minimum) images.")
        case let NativeImageProcessingError.tooManyImages(maximum):
            text(de: "Wähle höchstens \(maximum) Bilder.", en: "Choose no more than \(maximum) images.")
        case NativeImageProcessingError.invalidOptions:
            text(de: "Prüfe die gewählten Bildoptionen.", en: "Check the selected image options.")
        case NativeImageProcessingError.emptyText:
            text(de: "Gib einen Wasserzeichentext ein.", en: "Enter watermark text.")
        case let NativeImageProcessingError.textTooLong(maximumCharacters):
            text(
                de: "Der Wasserzeichentext darf höchstens \(maximumCharacters) Zeichen enthalten.",
                en: "Watermark text must not exceed \(maximumCharacters) characters."
            )
        case NativeImageProcessingError.encodingFailed:
            text(de: "Das Bildergebnis konnte nicht erstellt werden.", en: "The image result could not be created.")
        case NativeImageProcessingError.allocationFailed:
            text(
                de: "Das Bild ist zu groß für den verfügbaren Gerätespeicher.",
                en: "The image is too large for the available device memory."
            )
        case let ImageToPDFError.invalidInputCount(minimum, maximum):
            text(
                de: "Wähle zwischen \(minimum) und \(maximum) Bildern.",
                en: "Choose between \(minimum) and \(maximum) images."
            )
        case let ImageToPDFError.inputTooLarge(maximumBytes):
            sizeLimitText(kindDE: "Ein Bild", kindEN: "An image", maximumBytes: maximumBytes)
        case let ImageToPDFError.totalInputTooLarge(maximumBytes):
            sizeLimitText(kindDE: "Die Bildauswahl", kindEN: "The image selection", maximumBytes: maximumBytes)
        case ImageToPDFError.unreadableInput:
            text(de: "Ein gewähltes Bild konnte nicht gelesen werden.", en: "A selected image could not be read.")
        case ImageToPDFError.unsupportedImage:
            text(
                de: "Eine gewählte Datei ist auf diesem Gerät kein unterstütztes Bild.",
                en: "A selected file is not a supported image on this device."
            )
        case let ImageToPDFError.sourcePixelLimitExceeded(maximumPixels):
            text(
                de: "Ein Bild überschreitet das lokale Quelllimit von \(maximumPixels / 1_000_000) Megapixeln.",
                en: "An image exceeds the local \(maximumPixels / 1_000_000)-megapixel source limit."
            )
        case let ImageToPDFError.outputTooLarge(maximumBytes):
            sizeLimitText(kindDE: "Das PDF", kindEN: "The PDF", maximumBytes: maximumBytes)
        case ImageToPDFError.outputFailed:
            text(de: "Das lokale PDF konnte nicht erstellt werden.", en: "The local PDF could not be created.")
        case let NativePDFProcessingError.invalidInputCount(minimum, maximum):
            text(
                de: "Wähle zwischen \(minimum) und \(maximum) PDF-Dateien.",
                en: "Choose between \(minimum) and \(maximum) PDF files."
            )
        case let NativePDFProcessingError.inputTooLarge(maximumBytes):
            sizeLimitText(kindDE: "Ein PDF", kindEN: "A PDF", maximumBytes: maximumBytes)
        case let NativePDFProcessingError.totalInputTooLarge(maximumBytes):
            sizeLimitText(kindDE: "Die PDF-Auswahl", kindEN: "The PDF selection", maximumBytes: maximumBytes)
        case NativePDFProcessingError.invalidPDF:
            text(de: "Die gewählte Datei ist kein lesbares PDF.", en: "The selected file is not a readable PDF.")
        case NativePDFProcessingError.encryptedPDF:
            text(
                de: "Passwortgeschützte PDFs werden von diesem Vorgang nicht unterstützt.",
                en: "Password-protected PDFs are not supported by this operation."
            )
        case NativePDFProcessingError.emptyPDF:
            text(de: "Das PDF enthält keine Seiten.", en: "The PDF contains no pages.")
        case let NativePDFProcessingError.pageLimitExceeded(maximumPages):
            text(
                de: "Das PDF überschreitet das lokale Limit von \(maximumPages) Seiten.",
                en: "The PDF exceeds the local \(maximumPages)-page limit."
            )
        case NativePDFProcessingError.invalidPageRange:
            text(
                de: "Verwende Seitenzahlen und vorwärts laufende Bereiche wie 1-3, 5.",
                en: "Use page numbers and forward ranges such as 1-3, 5."
            )
        case let NativePDFProcessingError.pageRangeOutOfBounds(pageCount):
            text(de: "Wähle Seiten zwischen 1 und \(pageCount).", en: "Choose pages between 1 and \(pageCount).")
        case let NativePDFProcessingError.tooManyOutputs(maximum):
            text(
                de: "Der Vorgang würde mehr als \(maximum) Dateien erzeugen.",
                en: "The operation would create more than \(maximum) files."
            )
        case NativePDFProcessingError.invalidPagePlan:
            text(de: "Die Seitenreihenfolge oder Drehung ist ungültig.", en: "The page order or rotation is invalid.")
        case let NativePDFProcessingError.unsupportedDPI(allowed):
            text(
                de: "Wähle eine dieser Auflösungen: \(allowed.sorted().map(String.init).joined(separator: ", ")) dpi.",
                en: "Choose one of these resolutions: \(allowed.sorted().map(String.init).joined(separator: ", ")) dpi."
            )
        case NativePDFProcessingError.invalidPageDimensions:
            text(de: "Eine PDF-Seite hat ungültige Abmessungen.", en: "A PDF page has invalid dimensions.")
        case NativePDFProcessingError.rasterAllocationFailed:
            text(
                de: "Ein Seitenbild konnte innerhalb des lokalen Speicherlimits nicht erstellt werden.",
                en: "A page image could not be created within the local memory limit."
            )
        case NativePDFProcessingError.imageEncodingFailed:
            text(de: "Ein Seitenbild konnte nicht kodiert werden.", en: "A page image could not be encoded.")
        case let NativePDFProcessingError.textLimitExceeded(maximumCharacters):
            text(
                de: "Der auslesbare Text überschreitet das lokale Limit von \(maximumCharacters) Zeichen.",
                en: "The searchable text exceeds the local \(maximumCharacters)-character limit."
            )
        case NativePDFProcessingError.invalidWatermark:
            text(de: "Prüfe Wasserzeichentext und Deckkraft.", en: "Check the watermark text and opacity.")
        case NativePDFProcessingError.invalidPageNumberOptions:
            text(de: "Prüfe die Einstellungen der Seitennummern.", en: "Check the page-number settings.")
        case NativePDFProcessingError.invalidMetadata:
            text(de: "Die Metadatenfelder überschreiten die lokalen Grenzen.", en: "The metadata fields exceed the local limits.")
        case let NativePDFProcessingError.outputTooLarge(maximumBytes):
            sizeLimitText(kindDE: "Das Ergebnis", kindEN: "The result", maximumBytes: maximumBytes)
        case NativePDFProcessingError.outputFailed:
            text(de: "Das lokale PDF-Ergebnis konnte nicht erstellt werden.", en: "The local PDF result could not be created.")
        case NativePDFPagePlanError.empty:
            text(de: "Behalte mindestens eine Seite im Ausgabeplan.", en: "Keep at least one page in the output plan.")
        case let NativePDFPagePlanError.tooLong(maximumCharacters):
            text(
                de: "Der Seitenplan überschreitet das lokale Limit von \(maximumCharacters) Zeichen.",
                en: "The page plan exceeds the local \(maximumCharacters)-character limit."
            )
        case let NativePDFPagePlanError.tooManyPages(maximum):
            text(
                de: "Der Seitenplan enthält mehr als \(maximum) Seiten.",
                en: "The page plan contains more than \(maximum) pages."
            )
        case let NativePDFPagePlanError.invalidToken(token):
            text(de: "Der Seitenplaneintrag „\(token)“ ist ungültig.", en: "The page-plan entry ‘\(token)’ is invalid.")
        case let NativePDFPagePlanError.duplicatePage(page):
            text(de: "Seite \(page) kommt im Seitenplan mehrfach vor.", en: "Page \(page) appears more than once in the page plan.")
        case let NativePDFPagePlanError.pageOutOfBounds(pageCount):
            text(de: "Wähle Seiten zwischen 1 und \(pageCount).", en: "Choose pages between 1 and \(pageCount).")
        case let NativePDFTextComparisonError.tooManyTokens(maximumPerDocument):
            text(
                de: "Der auslesbare Text überschreitet das lokale Vergleichslimit von \(maximumPerDocument) Textelementen pro PDF.",
                en: "The readable text exceeds the local comparison limit of \(maximumPerDocument) tokens per PDF."
            )
        default:
            error.localizedDescription
        }
    }

    private func sizeLimitText(kindDE: String, kindEN: String, maximumBytes: UInt64) -> String {
        let megabytes = maximumBytes / 1_048_576
        return text(
            de: "\(kindDE) überschreitet das lokale Sicherheitslimit von \(megabytes) MB.",
            en: "\(kindEN) exceeds the local \(megabytes) MB safety limit."
        )
    }

    func handle(url: URL) {
        guard let request = ToolDeepLink.parse(url) else { return }
        launchParameters[request.toolID] = request.parameters
        selectedToolID = request.toolID
    }
}

enum AppLinks {
    static let privacyDE = URL(string: "https://without.tools/datenschutz/")!
    static let privacyEN = URL(string: "https://without.tools/en/privacy/")!
    static let imprintDE = URL(string: "https://without.tools/impressum/")!
    static let imprintEN = URL(string: "https://without.tools/en/imprint/")!
    static let contact = URL(string: "mailto:hello@without.tools")!
    static let reportAd = URL(string: "mailto:hello@without.tools?subject=WITHOUT.%20Ad%20report")!
}
