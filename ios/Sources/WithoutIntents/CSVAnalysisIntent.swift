import AppIntents
import Foundation
import UniformTypeIdentifiers
import WithoutCore

@available(iOS 18.0, macOS 15.0, *)
public enum CSVDelimiterIntentValue: String, AppEnum {
    case automatic
    case comma
    case semicolon
    case tab
    case pipe

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "CSV delimiter")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .automatic: "Detect automatically",
        .comma: "Comma",
        .semicolon: "Semicolon",
        .tab: "Tab",
        .pipe: "Pipe",
    ]

    fileprivate var coreValue: NativeCSVDelimiter {
        NativeCSVDelimiter(rawValue: rawValue) ?? .automatic
    }
}

/// Produces a bounded plain-text report only. Filtering remains a visible UI
/// action because it requires choosing an exact header from the user's file.
@available(iOS 18.0, macOS 15.0, *)
public struct AnalyzeCSVLocallyIntent: AppIntent {
    public static let title: LocalizedStringResource = "Analyse CSV locally"
    public static let description = IntentDescription(
        "Read one UTF-8 CSV with a header row locally and return a bounded summary report. This does not open XLSX files, run SQL, or upload data."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "CSV file", supportedContentTypes: [.commaSeparatedText])
    public var file: IntentFile

    @Parameter(title: "Delimiter", default: .automatic)
    public var delimiter: CSVDelimiterIntentValue

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        var analysis: NativeCSVAnalysis?
        var handedOff = false
        defer {
            if !handedOff, let analysis { NativeCSVService.removeOutput(containing: analysis) }
        }
        do {
            try Task.checkCancellation()
            analysis = try await file.withFile(
                contentType: file.type ?? .commaSeparatedText,
                allowOpenInPlace: true
            ) { url, _ in
                try await NativeCSVService.analyze(
                    at: url,
                    request: NativeCSVAnalysisRequest(delimiter: delimiter.coreValue)
                )
            }
            try Task.checkCancellation()
            guard let analysis else { throw NativeCSVIntentError.processingFailed }
            var output = IntentFile(
                fileURL: analysis.reportURL,
                filename: "without-csv-analysis.txt",
                type: .plainText
            )
            output.removedOnCompletion = true
            handedOff = true
            return .result(
                value: output,
                dialog: "The local CSV analysis report is ready."
            )
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw NativeCSVIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum NativeCSVIntentError: Error, CustomLocalizedStringResourceConvertible, Equatable {
    case invalidInput
    case inputTooLarge
    case unsupportedCSV
    case processingFailed

    static func map(_ error: Error) -> NativeCSVIntentError {
        switch error {
        case NativeCSVError.inputTooLarge:
            .inputTooLarge
        case NativeCSVError.unsupportedEncoding,
             NativeCSVError.malformedUTF8,
             NativeCSVError.malformedCSV,
             NativeCSVError.recordTooLarge,
             NativeCSVError.cellTooLarge,
             NativeCSVError.tooManyRows,
             NativeCSVError.tooManyColumns,
             NativeCSVError.missingHeader,
             NativeCSVError.headerTooLong,
             NativeCSVError.duplicateHeader,
             NativeCSVError.inconsistentColumns:
            .unsupportedCSV
        case NativeCSVError.unknownFilterColumn, NativeCSVError.invalidFilter:
            .invalidInput
        default:
            .processingFailed
        }
    }

    public var localizedStringResource: LocalizedStringResource {
        switch self {
        case .invalidInput:
            "Enter valid CSV analysis options."
        case .inputTooLarge:
            "The CSV exceeds this tool's local safety limit."
        case .unsupportedCSV:
            "Use a well-formed UTF-8 CSV with one non-empty, unique header row."
        case .processingFailed:
            "The local CSV analysis could not be completed."
        }
    }
}
