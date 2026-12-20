import AppIntents
import Foundation
import UniformTypeIdentifiers
import WithoutCore

/// Builds a local PDF/A-2b candidate. The result is deliberately not presented as
/// validated compliance: an external validator is still required before archival use.
@available(iOS 18.0, macOS 15.0, *)
public struct PreparePDFACandidateIntent: AppIntent {
    public static let title: LocalizedStringResource = "Prepare PDF/A-2b candidate"
    public static let description = IntentDescription(
        "Rebuild one local PDF as opaque sRGB raster pages with PDF/A-2b candidate markers. This is prepared, not validated; use an external validator before archival acceptance. Searchable text, vectors, links, forms, annotations, signatures, layers, attachments, tags, transparency, and source metadata are removed. Printable annotations are omitted, not flattened."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "PDF", supportedContentTypes: [.pdf])
    public var pdf: IntentFile

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        var result: NativePDFAPreparationResult?
        var handedOff = false
        defer {
            if !handedOff, let result {
                NativePDFAPreparationService.removeOutput(containing: result.artifact.url)
            }
        }
        do {
            try Task.checkCancellation()
            result = try await pdf.withFile(
                contentType: .pdf,
                allowOpenInPlace: true
            ) { inputURL, _ in
                try await NativePDFAPreparationService.prepare(inputURL)
            }
            try Task.checkCancellation()
            guard let result else { throw PDFAPreparationIntentError.processingFailed }
            var output = IntentFile(fileURL: result.artifact.url, filename: result.artifact.filename, type: .pdf)
            output.removedOnCompletion = true
            handedOff = true
            return .result(
                value: output,
                dialog: "The PDF/A-2b candidate is prepared, not validated. Run an external PDF/A validator before archival acceptance; the result contains opaque raster pages rather than the original PDF semantics."
            )
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw PDFAPreparationIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum PDFAPreparationIntentError: Error, CustomLocalizedStringResourceConvertible, Equatable {
    case invalidInput
    case protectedPDF
    case inputTooLarge
    case resourceLimit
    case processingFailed

    static func map(_ error: Error) -> PDFAPreparationIntentError {
        guard let native = error as? NativePDFAPreparationError else { return .processingFailed }
        return switch native {
        case .unreadableInput, .emptyPDF, .invalidPageDimensions: .invalidInput
        case .encryptedPDF: .protectedPDF
        case .inputTooLarge: .inputTooLarge
        case .pageLimitExceeded, .pagePixelLimitExceeded, .totalPixelLimitExceeded, .outputTooLarge: .resourceLimit
        case .processingFailed: .processingFailed
        }
    }

    public var localizedStringResource: LocalizedStringResource {
        switch self {
        case .invalidInput:
            "Choose a readable local PDF with valid page dimensions."
        case .protectedPDF:
            "Password-protected PDFs are not supported by this local operation."
        case .inputTooLarge:
            "The PDF exceeds this tool's local 150 MB safety limit."
        case .resourceLimit:
            "The PDF exceeds this tool's local page, pixel, or output safety limit."
        case .processingFailed:
            "The local PDF/A candidate could not be prepared."
        }
    }
}
