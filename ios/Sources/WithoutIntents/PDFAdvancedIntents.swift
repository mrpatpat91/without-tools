import AppIntents
import Foundation
import UniformTypeIdentifiers
import WithoutCore

@available(iOS 18.0, macOS 15.0, *)
public enum PDFComparisonReportStyleIntentValue: String, AppEnum {
    case inline
    case split

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "PDF comparison report style")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .inline: "Inline",
        .split: "Split",
    ]

    fileprivate var coreValue: NativePDFComparisonReportStyle {
        switch self {
        case .inline: .inline
        case .split: .split
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum PDFWatermarkPositionIntentValue: String, AppEnum {
    case diagonal
    case bottomRight

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "PDF watermark position")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .diagonal: "Diagonal centre",
        .bottomRight: "Bottom right",
    ]

    fileprivate var coreValue: NativePDFWatermarkPosition {
        switch self {
        case .diagonal: .diagonal
        case .bottomRight: .bottomRight
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum PDFPageNumberPositionIntentValue: String, AppEnum {
    case bottomCenter
    case bottomRight

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "PDF page-number position")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .bottomCenter: "Bottom centre",
        .bottomRight: "Bottom right",
    ]

    fileprivate var coreValue: NativePDFPageNumberPosition {
        switch self {
        case .bottomCenter: .bottomCenter
        case .bottomRight: .bottomRight
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum PDFPageNumberStyleIntentValue: String, AppEnum {
    case plain
    case pageOfTotal

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "PDF page-number style")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .plain: "Number only",
        .pageOfTotal: "Page X of N",
    ]

    fileprivate var coreValue: NativePDFPageNumberStyle {
        switch self {
        case .plain: .plain
        case .pageOfTotal: .pageOfTotal
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum PDFTextLanguageIntentValue: String, AppEnum {
    case german
    case english

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "PDF text language")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .german: "German",
        .english: "English",
    ]

    fileprivate var coreValue: NativePDFTextLanguage {
        switch self {
        case .german: .de
        case .english: .en
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct ComparePDFTextIntent: AppIntent {
    public static let title: LocalizedStringResource = "Compare PDF text"
    public static let description = IntentDescription(
        "Compare readable text in two PDFs locally and return a bounded TXT report. Layout, formatting, and images are excluded."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Version A", supportedContentTypes: [.pdf])
    public var versionA: IntentFile

    @Parameter(title: "Version B", supportedContentTypes: [.pdf])
    public var versionB: IntentFile

    @Parameter(title: "Report style", default: .inline)
    public var reportStyle: PDFComparisonReportStyleIntentValue

    @Parameter(title: "Report language", default: .english)
    public var reportLanguage: PDFTextLanguageIntentValue

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        do {
            try Task.checkCancellation()
            let comparison = try await versionA.withFile(
                contentType: versionA.type ?? .pdf,
                allowOpenInPlace: true
            ) { versionAURL, _ in
                try await versionB.withFile(
                    contentType: versionB.type ?? .pdf,
                    allowOpenInPlace: true
                ) { versionBURL, _ in
                    try await NativePDFProcessor.compareSearchableText(versionAURL, versionBURL)
                }
            }
            try Task.checkCancellation()
            let report = try await NativePDFComparisonReportBuilder.make(
                from: comparison,
                style: reportStyle.coreValue,
                language: reportLanguage.coreValue
            )
            try Task.checkCancellation()
            let output = try PDFAdvancedIntentSupport.outputFile(
                data: Data(report.text.utf8),
                filename: "without-pdf-text-comparison.txt",
                type: .plainText
            )
            let dialog: IntentDialog = report.wasTruncated
                ? "The comparison report is ready and was marked as truncated at the local 4 MB limit."
                : "The PDF text comparison report is ready."
            return .result(value: output, dialog: dialog)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw PDFAdvancedIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct OrganizePDFPagesIntent: AppIntent {
    public static let title: LocalizedStringResource = "Organize PDF pages"
    public static let description = IntentDescription(
        "Reorder, rotate, or delete PDF pages locally with a page plan such as 3r90, 1, 2r270. Omitted pages are deleted."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "PDF", supportedContentTypes: [.pdf])
    public var pdf: IntentFile

    @Parameter(title: "Page plan")
    public var pagePlan: String

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        do {
            try Task.checkCancellation()
            let edits = try NativePDFPagePlanParser.parse(pagePlan)
            let artifact = try await pdf.withFile(
                contentType: pdf.type ?? .pdf,
                allowOpenInPlace: true
            ) { inputURL, _ in
                try await NativePDFProcessor.editPages(inputURL, plan: edits)
            }
            var removeOnFailure = true
            defer {
                if removeOnFailure { NativePDFProcessor.removeOutput(containing: artifact.url) }
            }
            try Task.checkCancellation()
            let output = try PDFAdvancedIntentSupport.outputFile(for: artifact)
            removeOnFailure = false
            return .result(value: output, dialog: "The organized PDF is ready.")
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw PDFAdvancedIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct AddPDFWatermarkIntent: AppIntent {
    public static let title: LocalizedStringResource = "Add PDF watermark"
    public static let description = IntentDescription(
        "Add a visible text watermark to every PDF page locally. Printable annotations and forms may be flattened; non-printing interactive elements are omitted."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "PDF", supportedContentTypes: [.pdf])
    public var pdf: IntentFile

    @Parameter(title: "Watermark text")
    public var text: String

    @Parameter(title: "Position", default: .diagonal)
    public var position: PDFWatermarkPositionIntentValue

    @Parameter(
        title: "Opacity percent",
        default: 25,
        inclusiveRange: (lowerBound: 0, upperBound: 100)
    )
    public var opacityPercent: Int

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        do {
            try Task.checkCancellation()
            let artifact = try await pdf.withFile(
                contentType: pdf.type ?? .pdf,
                allowOpenInPlace: true
            ) { inputURL, _ in
                try await NativePDFProcessor.addWatermark(
                    inputURL,
                    options: NativePDFWatermarkOptions(
                        text: text,
                        position: position.coreValue,
                        opacityPercent: opacityPercent
                    )
                )
            }
            var removeOnFailure = true
            defer {
                if removeOnFailure { NativePDFProcessor.removeOutput(containing: artifact.url) }
            }
            try Task.checkCancellation()
            let output = try PDFAdvancedIntentSupport.outputFile(for: artifact)
            removeOnFailure = false
            return .result(value: output, dialog: "The watermarked PDF is ready.")
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw PDFAdvancedIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct AddPDFPageNumbersIntent: AppIntent {
    public static let title: LocalizedStringResource = "Add PDF page numbers"
    public static let description = IntentDescription(
        "Add static page numbers to every PDF page locally. Printable annotations and forms may be flattened; non-printing interactive elements are omitted."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "PDF", supportedContentTypes: [.pdf])
    public var pdf: IntentFile

    @Parameter(title: "Position", default: .bottomCenter)
    public var position: PDFPageNumberPositionIntentValue

    @Parameter(title: "Starting number", default: 1)
    public var startingNumber: Int

    @Parameter(title: "Style", default: .plain)
    public var style: PDFPageNumberStyleIntentValue

    @Parameter(title: "Label language", default: .english)
    public var labelLanguage: PDFTextLanguageIntentValue

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        do {
            try Task.checkCancellation()
            let artifact = try await pdf.withFile(
                contentType: pdf.type ?? .pdf,
                allowOpenInPlace: true
            ) { inputURL, _ in
                try await NativePDFProcessor.addPageNumbers(
                    inputURL,
                    options: NativePDFPageNumberOptions(
                        position: position.coreValue,
                        startNumber: startingNumber,
                        style: style.coreValue,
                        language: labelLanguage.coreValue
                    )
                )
            }
            var removeOnFailure = true
            defer {
                if removeOnFailure { NativePDFProcessor.removeOutput(containing: artifact.url) }
            }
            try Task.checkCancellation()
            let output = try PDFAdvancedIntentSupport.outputFile(for: artifact)
            removeOnFailure = false
            return .result(value: output, dialog: "The numbered PDF is ready.")
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw PDFAdvancedIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct EditPDFDocumentInformationIntent: AppIntent {
    public static let title: LocalizedStringResource = "Edit PDF document information"
    public static let description = IntentDescription(
        "Edit or clear the PDF document-information dictionary locally. This does not remove XMP, attachments, hidden content, or forensic traces."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "PDF", supportedContentTypes: [.pdf])
    public var pdf: IntentFile

    @Parameter(title: "Remove document information", default: false)
    public var removeDocumentInformation: Bool

    @Parameter(title: "Title")
    public var documentTitle: String?

    @Parameter(title: "Author")
    public var author: String?

    @Parameter(title: "Subject")
    public var subject: String?

    @Parameter(title: "Keywords")
    public var keywords: [String]?

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        do {
            try Task.checkCancellation()
            let artifact = try await pdf.withFile(
                contentType: pdf.type ?? .pdf,
                allowOpenInPlace: true
            ) { inputURL, _ in
                let update: NativePDFMetadataUpdate
                if removeDocumentInformation {
                    update = .removeDocumentInformation
                } else {
                    let existing = try await NativePDFProcessor.readMetadata(inputURL)
                    try Task.checkCancellation()
                    update = .replace(NativePDFMetadataFields(
                        title: documentTitle ?? existing.title,
                        author: author ?? existing.author,
                        subject: subject ?? existing.subject,
                        keywords: keywords ?? existing.keywords
                    ))
                }
                return try await NativePDFProcessor.editMetadata(inputURL, update: update)
            }
            var removeOnFailure = true
            defer {
                if removeOnFailure { NativePDFProcessor.removeOutput(containing: artifact.url) }
            }
            try Task.checkCancellation()
            let output = try PDFAdvancedIntentSupport.outputFile(for: artifact)
            let dialog: IntentDialog = removeDocumentInformation
                ? "The PDF document-information dictionary was cleared. XMP, attachments, hidden content, and forensic traces were not inspected."
                : "The PDF document information was updated."
            removeOnFailure = false
            return .result(value: output, dialog: dialog)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw PDFAdvancedIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
private enum PDFAdvancedIntentSupport {
    static func outputFile(for artifact: NativePDFArtifact) throws -> IntentFile {
        do {
            try Task.checkCancellation()
            var output = IntentFile(fileURL: artifact.url, filename: artifact.filename, type: .pdf)
            output.removedOnCompletion = true
            return output
        } catch {
            NativePDFProcessor.removeOutput(containing: artifact.url)
            throw error
        }
    }

    static func outputFile(data: Data, filename: String, type: UTType) throws -> IntentFile {
        let url = try TemporaryFiles.write(data, filename: filename)
        do {
            try Task.checkCancellation()
            var output = IntentFile(fileURL: url, filename: filename, type: type)
            output.removedOnCompletion = true
            return output
        } catch {
            TemporaryFiles.remove(url)
            throw error
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
private enum PDFAdvancedIntentError: Error, LocalizedError {
    case invalidInput
    case invalidOptions
    case inputTooLarge
    case resourceLimit
    case processingFailed

    static func map(_ error: Error) -> PDFAdvancedIntentError {
        switch error {
        case NativePDFProcessingError.inputTooLarge,
             NativePDFProcessingError.totalInputTooLarge,
             BoundedFileError.inputTooLarge:
            .inputTooLarge
        case NativePDFProcessingError.invalidWatermark,
             NativePDFProcessingError.invalidPageNumberOptions,
             NativePDFProcessingError.invalidMetadata,
             NativePDFProcessingError.invalidPagePlan,
             NativePDFPagePlanError.empty,
             NativePDFPagePlanError.tooLong,
             NativePDFPagePlanError.tooManyPages,
             NativePDFPagePlanError.invalidToken,
             NativePDFPagePlanError.duplicatePage,
             NativePDFPagePlanError.pageOutOfBounds:
            .invalidOptions
        case NativePDFProcessingError.pageLimitExceeded,
             NativePDFProcessingError.textLimitExceeded,
             NativePDFProcessingError.outputTooLarge,
             NativePDFProcessingError.rasterAllocationFailed,
             NativePDFTextComparisonError.tooManyTokens:
            .resourceLimit
        case NativePDFProcessingError.invalidPDF,
             NativePDFProcessingError.encryptedPDF,
             NativePDFProcessingError.emptyPDF,
             NativePDFProcessingError.invalidInputCount,
             BoundedFileError.unreadable:
            .invalidInput
        default:
            .processingFailed
        }
    }

    var errorDescription: String? {
        switch self {
        case .invalidInput:
            String(localized: "Choose readable, unlocked PDF files for this local operation.")
        case .invalidOptions:
            String(localized: "Check the requested PDF options and try again.")
        case .inputTooLarge:
            String(localized: "The selected PDF data exceeds this tool's local safety limit.")
        case .resourceLimit:
            String(localized: "The requested PDF operation exceeds this tool's local text, page, memory, or output limit.")
        case .processingFailed:
            String(localized: "The local PDF operation could not be completed.")
        }
    }
}
