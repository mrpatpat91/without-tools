import AppIntents
import Foundation
import UniformTypeIdentifiers
import WithoutCore

/// Positions for the deliberately limited visible-name PDF operation.
@available(iOS 18.0, macOS 15.0, *)
public enum PDFVisibleSignaturePositionIntentValue: String, AppEnum {
    case bottomRight
    case bottomLeft
    case bottomCenter

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Visible name mark position")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .bottomRight: "Bottom right",
        .bottomLeft: "Bottom left",
        .bottomCenter: "Bottom centre",
    ]

    fileprivate var coreValue: NativePDFSignaturePosition {
        switch self {
        case .bottomRight: .bottomRight
        case .bottomLeft: .bottomLeft
        case .bottomCenter: .bottomCenter
        }
    }
}

/// Creates a visible vector-text name mark. It deliberately does not claim to create a
/// certificate-backed, cryptographic, timestamped, or legally valid digital signature.
@available(iOS 18.0, macOS 15.0, *)
public struct AddPDFVisibleSignatureIntent: AppIntent {
    public static let title: LocalizedStringResource = "Add visible name mark to PDF"
    public static let description = IntentDescription(
        "Place a static visible name or initials mark on one local PDF page. This is not a cryptographic or certificate-backed digital signature, and PDF software can edit or remove it. Existing digital-signature fields and validation are not preserved; a printable appearance may remain flattened."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "PDF", supportedContentTypes: [.pdf])
    public var pdf: IntentFile

    @Parameter(title: "Name or initials")
    public var text: String

    @Parameter(title: "Page", default: 1, inclusiveRange: (lowerBound: 1, upperBound: 10_000))
    public var pageNumber: Int

    @Parameter(title: "Position", default: .bottomRight)
    public var position: PDFVisibleSignaturePositionIntentValue

    @Parameter(title: "Width percent", default: 20, inclusiveRange: (lowerBound: 1, upperBound: 40))
    public var sizePercent: Int

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        var artifact: NativePDFArtifact?
        var handedOff = false
        defer {
            if !handedOff, let artifact { NativePDFProcessor.removeOutput(containing: artifact.url) }
        }
        do {
            try Task.checkCancellation()
            artifact = try await pdf.withFile(
                contentType: .pdf,
                allowOpenInPlace: true
            ) { inputURL, _ in
                try await NativePDFProcessor.addVisibleSignature(
                    inputURL,
                    options: NativePDFSignatureOptions(
                        text: text,
                        pageNumber: pageNumber,
                        position: position.coreValue,
                        sizePercent: sizePercent
                    )
                )
            }
            try Task.checkCancellation()
            guard let artifact else { throw PDFVisibleSignatureIntentError.processingFailed }
            var output = IntentFile(fileURL: artifact.url, filename: artifact.filename, type: .pdf)
            output.removedOnCompletion = true
            handedOff = true
            return .result(value: output, dialog: "The visible name mark PDF is ready. It is not a digital certificate signature. Existing digital-signature fields and validation were not preserved; a printable appearance may remain flattened.")
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw PDFVisibleSignatureIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
enum PDFVisibleSignatureIntentError: Error, CustomLocalizedStringResourceConvertible, Equatable {
    case invalidInput
    case inputTooLarge
    case resourceLimit
    case protectedPDF
    case processingFailed

    static func map(_ error: Error) -> PDFVisibleSignatureIntentError {
        switch error {
        case NativePDFProcessingError.invalidPDF,
             NativePDFProcessingError.emptyPDF,
             NativePDFProcessingError.invalidSignature:
            .invalidInput
        case NativePDFProcessingError.inputTooLarge:
            .inputTooLarge
        case NativePDFProcessingError.totalInputTooLarge,
             NativePDFProcessingError.pageLimitExceeded,
             NativePDFProcessingError.outputTooLarge:
            .resourceLimit
        case NativePDFProcessingError.encryptedPDF:
            .protectedPDF
        default:
            .processingFailed
        }
    }

    var localizedStringResource: LocalizedStringResource {
        switch self {
        case .invalidInput:
            "Choose a readable local PDF, a valid page, and a visible name or initials."
        case .inputTooLarge:
            "The PDF exceeds this tool's local 150 MB safety limit."
        case .resourceLimit:
            "The requested PDF operation exceeds this tool's local safety limit."
        case .protectedPDF:
            "Password-protected PDFs are not supported by this operation."
        case .processingFailed:
            "The local visible-name PDF operation could not be completed."
        }
    }
}
