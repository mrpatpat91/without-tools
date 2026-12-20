import AppIntents
import Foundation
import UniformTypeIdentifiers
import WithoutCore

@available(iOS 18.0, macOS 15.0, *)
public enum PDFRasterResolutionIntentValue: String, AppEnum {
    case screen96
    case standard150

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Raster PDF resolution")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .screen96: "96 dpi",
        .standard150: "150 dpi",
    ]

    fileprivate var coreValue: NativePDFRasterResolution {
        switch self {
        case .screen96: .screen
        case .standard150: .standard
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum PDFRasterJPEGQualityIntentValue: String, AppEnum {
    case low
    case balanced
    case high

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Raster PDF JPEG quality")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .low: "Low quality",
        .balanced: "Balanced",
        .high: "High quality",
    ]

    fileprivate var coreValue: NativePDFRasterJPEGQuality {
        switch self {
        case .low: .low
        case .balanced: .balanced
        case .high: .high
        }
    }
}

/// Creates a deliberately lossy raster PDF locally. Unlike semantic PDF compression,
/// this returns opaque sRGB JPEG page images and does not retain text, links, forms,
/// annotations, signatures, metadata, accessibility tags, or print fidelity.
@available(iOS 18.0, macOS 15.0, *)
public struct CreateLossyRasterPDFIntent: AppIntent {
    public static let title: LocalizedStringResource = "Create lossy raster PDF"
    public static let description = IntentDescription(
        "Render each local PDF page to an opaque JPEG page in a new PDF. This is lossy, removes PDF semantics, has no target size, and can produce a larger file."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "PDF", supportedContentTypes: [.pdf])
    public var pdf: IntentFile

    @Parameter(title: "Resolution", default: .standard150)
    public var resolution: PDFRasterResolutionIntentValue

    @Parameter(title: "JPEG quality", default: .balanced)
    public var quality: PDFRasterJPEGQualityIntentValue

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        var result: NativePDFRasterCompressionResult?
        var handedOff = false
        defer {
            if !handedOff, let result {
                NativePDFRasterCompressionService.removeOutput(containing: result.artifact.url)
            }
        }
        do {
            try Task.checkCancellation()
            result = try await pdf.withFile(
                contentType: pdf.type ?? .pdf,
                allowOpenInPlace: true
            ) { inputURL, _ in
                try await NativePDFRasterCompressionService.compress(
                    inputURL,
                    options: NativePDFRasterCompressionOptions(
                        resolution: resolution.coreValue,
                        quality: quality.coreValue
                    )
                )
            }
            try Task.checkCancellation()
            guard let result else { throw PDFRasterCompressionIntentError.processingFailed }
            var output = IntentFile(fileURL: result.artifact.url, filename: result.artifact.filename, type: .pdf)
            output.removedOnCompletion = true
            handedOff = true
            let dialog: IntentDialog = result.resolutionWasLimited
                ? "The lossy raster PDF is ready. Large pages were reduced within the local pixel limit; file size was not targeted."
                : "The lossy raster PDF is ready. It contains opaque JPEG pages rather than the original PDF semantics, and may be larger."
            return .result(value: output, dialog: dialog)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw PDFRasterCompressionIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum PDFRasterCompressionIntentError: Error, CustomLocalizedStringResourceConvertible, Equatable {
    case invalidInput
    case protectedPDF
    case inputTooLarge
    case resourceLimit
    case processingFailed

    static func map(_ error: Error) -> PDFRasterCompressionIntentError {
        guard let raster = error as? NativePDFRasterCompressionError else { return .processingFailed }
        return switch raster {
        case .unreadableInput, .emptyPDF, .invalidPageDimensions: .invalidInput
        case .encryptedPDF: .protectedPDF
        case .inputTooLarge: .inputTooLarge
        case .pageLimitExceeded, .pagePixelLimitExceeded, .totalPixelLimitExceeded, .outputTooLarge: .resourceLimit
        case .processingFailed: .processingFailed
        }
    }

    public var localizedStringResource: LocalizedStringResource {
        switch self {
        case .invalidInput: "Choose a readable local PDF with valid page dimensions."
        case .protectedPDF: "Password-protected PDFs are not supported by this local operation."
        case .inputTooLarge: "The PDF exceeds this tool's local 150 MB safety limit."
        case .resourceLimit: "The PDF exceeds this tool's local page, pixel, or output safety limit."
        case .processingFailed: "The local raster PDF could not be created."
        }
    }
}
