import AppIntents
import Foundation
import UniformTypeIdentifiers
import WithoutCore

/// Typed local CSV concatenation.  Files are kept open only for the explicit
/// intent action; parsing still sniffs UTF-8 CSV content rather than trusting
/// a filename or declared type.
@available(iOS 18.0, macOS 15.0, *)
public struct MergeCSVTablesLocallyIntent: AppIntent {
    public static let title: LocalizedStringResource = "Merge 2 to 20 CSV tables locally"
    public static let description = IntentDescription(
        "Append 2 to 20 local UTF-8 CSV files in selection order when every file has exactly the same unique ordered header. No XLSX, column alignment, schema coercion, deduplication, or uploads."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "CSV files", supportedContentTypes: [.commaSeparatedText])
    public var files: [IntentFile]

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        var result: NativeTableMergeResult?
        var handedOff = false
        defer { if !handedOff { result?.remove() } }
        do {
            try Task.checkCancellation()
            result = try await merge(files, at: 0, urls: [])
            try Task.checkCancellation()
            guard let result else { throw NativeTableMergeIntentError.processingFailed }
            var output = IntentFile(fileURL: result.url, filename: result.filename, type: .commaSeparatedText)
            output.removedOnCompletion = true
            handedOff = true
            return .result(value: output, dialog: "The local merged CSV is ready. It preserves selection order and has one shared header row.")
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw NativeTableMergeIntentError.map(error)
        }
    }

    private func merge(_ files: [IntentFile], at index: Int, urls: [URL]) async throws -> NativeTableMergeResult {
        try Task.checkCancellation()
        guard index < files.count else { return try await NativeTableMergeService.merge(urls) }
        let input = files[index]
        return try await input.withFile(contentType: .commaSeparatedText, allowOpenInPlace: true) { url, _ in
            try await merge(files, at: index + 1, urls: urls + [url])
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum NativeTableMergeIntentError: Error, CustomLocalizedStringResourceConvertible, Equatable {
    case invalidInput
    case unsupportedTable
    case resourceLimit
    case processingFailed

    static func map(_ error: Error) -> NativeTableMergeIntentError {
        guard let native = error as? NativeTableMergeError else { return .processingFailed }
        return switch native {
        case .noFiles, .tooManyFiles, .duplicateInput, .unreadableInput, .symbolicLinkInput:
            .invalidInput
        case .unsupportedEncoding, .malformedCSV, .missingHeader, .duplicateHeader, .incompatibleHeaders, .headerTooLong:
            .unsupportedTable
        case .inputTooLarge, .totalInputTooLarge, .tooManyRows, .tooManyColumns, .tooManyCells,
             .cellTooLarge, .recordTooLarge, .outputTooLarge:
            .resourceLimit
        case .inputChanged, .outputFailed:
            .processingFailed
        }
    }

    public var localizedStringResource: LocalizedStringResource {
        switch self {
        case .invalidInput: "Choose 2 to 20 readable local CSV files, with no duplicate files or symbolic links."
        case .unsupportedTable: "Use UTF-8 CSV files with unique headers that are exactly the same and in the same order. XLSX is not supported."
        case .resourceLimit: "The CSV files exceed this local action's row, cell, byte, or output safety limits."
        case .processingFailed: "The local CSV merge could not be completed. Choose the files again and retry."
        }
    }
}
