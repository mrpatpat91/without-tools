import AppIntents
import Foundation
import UniformTypeIdentifiers
import WithoutCore

@available(iOS 18.0, macOS 15.0, *)
public struct ConvertPDFToDOCXIntent: AppIntent {
    public static let title: LocalizedStringResource = "Convert PDF text to DOCX"
    public static let description = IntentDescription(
        "Transfer extractable PDF text and page breaks into a simple local DOCX. Layout, images and fonts are not rebuilt."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "PDF", supportedContentTypes: [.pdf])
    public var file: IntentFile

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        try await PDFOfficeIntentSupport.perform(file: file, format: .docx)
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct ConvertPDFToXLSXIntent: AppIntent {
    public static let title: LocalizedStringResource = "Convert PDF tables to XLSX"
    public static let description = IntentDescription(
        "Transfer extractable text and simple position-based rows into one local XLSX worksheet per PDF page. Complex layouts are simplified."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "PDF", supportedContentTypes: [.pdf])
    public var file: IntentFile

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        try await PDFOfficeIntentSupport.perform(file: file, format: .xlsx)
    }
}

@available(iOS 18.0, macOS 15.0, *)
private enum PDFOfficeIntentSupport {
    static let docxType = UTType(filenameExtension: "docx")
        ?? UTType(importedAs: "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
    static let xlsxType = UTType(filenameExtension: "xlsx")
        ?? UTType(importedAs: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")

    static func perform(
        file: IntentFile,
        format: NativeOfficeExportFormat
    ) async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        var artifact: NativeOfficeExportArtifact?
        var handedOff = false
        defer {
            if !handedOff, let artifact { NativeOfficeExportService.removeOutput(containing: artifact.url) }
        }
        do {
            try Task.checkCancellation()
            artifact = try await file.withFile(
                contentType: file.type ?? .pdf,
                allowOpenInPlace: true
            ) { fileURL, _ in
                let languageCode = Locale.current.language.languageCode?.identifier ?? "en"
                return try await NativeOfficeExportService.convert(
                    fileURL,
                    to: format,
                    languageCode: languageCode
                )
            }
            try Task.checkCancellation()
            guard let artifact else { throw PDFOfficeIntentError.processingFailed }
            var output = IntentFile(
                fileURL: artifact.url,
                filename: outputFilename(source: file.filename, format: format),
                type: format == .docx ? docxType : xlsxType
            )
            output.removedOnCompletion = true
            handedOff = true
            let dialog: IntentDialog = format == .docx
                ? "The simple text DOCX is ready."
                : "The simple table XLSX is ready."
            return .result(value: output, dialog: dialog)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw PDFOfficeIntentError.map(error)
        }
    }

    private static func outputFilename(source: String, format: NativeOfficeExportFormat) -> String {
        let sourceStem = (source as NSString).deletingPathExtension
        let safeStem = String(TemporaryFiles.safeFilename(sourceStem).prefix(60))
        return format == .docx ? "\(safeStem).docx" : "\(safeStem)-tables.xlsx"
    }
}

@available(iOS 18.0, macOS 15.0, *)
enum PDFOfficeIntentError: Error, Equatable, LocalizedError {
    case invalidInput
    case inputTooLarge
    case protectedPDF
    case noSearchableText
    case resourceLimit
    case processingFailed

    static func map(_ error: Error) -> PDFOfficeIntentError {
        switch error {
        case NativeOfficeExportError.invalidPDF,
             NativeOfficeExportError.emptyPDF:
            .invalidInput
        case NativeOfficeExportError.inputTooLarge:
            .inputTooLarge
        case NativeOfficeExportError.encryptedPDF:
            .protectedPDF
        case NativeOfficeExportError.noSearchableText:
            .noSearchableText
        case NativeOfficeExportError.pageLimitExceeded,
             NativeOfficeExportError.textLimitExceeded,
             NativeOfficeExportError.lineLimitExceeded,
             NativeOfficeExportError.rowLimitExceeded,
             NativeOfficeExportError.columnLimitExceeded,
             NativeOfficeExportError.cellLimitExceeded,
             NativeOfficeExportError.cellTextLimitExceeded,
             NativeOfficeExportError.expandedOutputTooLarge,
             NativeOfficeExportError.outputTooLarge:
            .resourceLimit
        default:
            .processingFailed
        }
    }

    var errorDescription: String? {
        switch self {
        case .invalidInput:
            String(localized: "Choose one readable local PDF file.")
        case .inputTooLarge:
            String(localized: "The PDF exceeds this tool's local 150 MB safety limit.")
        case .protectedPDF:
            String(localized: "Password-protected PDFs are not supported by this operation.")
        case .noSearchableText:
            String(localized: "No searchable text was found. Image-only pages need OCR first.")
        case .resourceLimit:
            String(localized: "The PDF exceeds this tool's local page, text, worksheet or output safety limit.")
        case .processingFailed:
            String(localized: "The local Office export could not be completed.")
        }
    }
}
