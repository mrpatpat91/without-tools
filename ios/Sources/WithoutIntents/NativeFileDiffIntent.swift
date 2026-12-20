import AppIntents
import Foundation
import UniformTypeIdentifiers
import WithoutCore

@available(iOS 18.0, macOS 15.0, *)
public enum FileDiffReportStyleIntentValue: String, AppEnum {
    case inline
    case split

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "File comparison report style")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .inline: "Inline",
        .split: "Split",
    ]

    fileprivate var coreValue: NativeFileDiffReportStyle {
        self == .inline ? .inline : .split
    }
}

/// A typed shortcut for the native subset: UTF-8 text and searchable PDF
/// content. DOCX and binary files are rejected by the core service even if a
/// caller supplies a broadly typed Files item.
@available(iOS 18.0, macOS 15.0, *)
public struct CompareFileTextLocallyIntent: AppIntent {
    public static let title: LocalizedStringResource = "Compare file text locally"
    public static let description = IntentDescription(
        "Compare readable UTF-8 text or searchable PDF text in two local files and return a bounded TXT report. DOCX, binary data, layout, and formatting are excluded."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Version A", supportedContentTypes: [.text, .pdf])
    public var versionA: IntentFile

    @Parameter(title: "Version B", supportedContentTypes: [.text, .pdf])
    public var versionB: IntentFile

    @Parameter(title: "Report style", default: .inline)
    public var reportStyle: FileDiffReportStyleIntentValue

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        var result: NativeFileDiffResult?
        var handedOff = false
        defer { if !handedOff { result?.remove() } }
        do {
            try Task.checkCancellation()
            let language: NativeFileDiffLanguage = Locale.current.language.languageCode?.identifier
                .lowercased()
                .hasPrefix("de") == true ? .de : .en
            result = try await versionA.withFile(
                contentType: versionA.type ?? .data,
                allowOpenInPlace: true
            ) { leftURL, _ in
                try await versionB.withFile(
                    contentType: versionB.type ?? .data,
                    allowOpenInPlace: true
                ) { rightURL, _ in
                    try await NativeFileDiffService.compare(
                        [leftURL, rightURL],
                        style: reportStyle.coreValue,
                        language: language
                    )
                }
            }
            try Task.checkCancellation()
            guard let result else { throw NativeFileDiffIntentError.processingFailed }
            var output = IntentFile(
                fileURL: result.reportURL,
                filename: "without-file-text-comparison.txt",
                type: .plainText
            )
            output.removedOnCompletion = true
            handedOff = true
            let dialog: IntentDialog = result.reportWasTruncated
                ? "The local comparison report is ready and marked as truncated at the 4 MB limit."
                : "The local comparison report is ready."
            return .result(value: output, dialog: dialog)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw NativeFileDiffIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum NativeFileDiffIntentError: Error, CustomLocalizedStringResourceConvertible, Equatable {
    case invalidInput
    case unsupportedFiles
    case processingFailed

    static func map(_ error: Error) -> NativeFileDiffIntentError {
        guard let native = error as? NativeFileDiffError else { return .processingFailed }
        return switch native {
        case .invalidInputCount:
            .invalidInput
        case .unsupportedFormat, .unsupportedTextEncoding, .invalidPDF, .encryptedPDF, .emptyPDF,
             .noSearchableText, .pageLimitExceeded:
            .unsupportedFiles
        case .inputTooLarge, .totalInputTooLarge, .textInputTooLarge, .unreadable, .inputChanged,
             .textLimitExceeded, .comparisonTooLarge, .outputFailed:
            .processingFailed
        }
    }

    public var localizedStringResource: LocalizedStringResource {
        switch self {
        case .invalidInput:
            "Choose exactly two supported files."
        case .unsupportedFiles:
            "Use UTF-8 text or a searchable, unprotected PDF. DOCX, binary files, and image-only PDFs are not supported."
        case .processingFailed:
            "The local file comparison could not be completed within its safety limits."
        }
    }
}
