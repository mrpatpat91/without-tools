import AppIntents
import Foundation
import UniformTypeIdentifiers
import WithoutCore

@available(iOS 18.0, macOS 15.0, *)
public enum NativeTableConvertFormatIntentValue: String, AppEnum {
    case csv
    case json

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Table output format")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .csv: "CSV",
        .json: "JSON",
    ]

    fileprivate var coreValue: NativeTableConvertFormat { self == .csv ? .csv : .json }
}

/// Converts the deliberately small native table subset. This shortcut does
/// not accept XLSX, worksheets, nested JSON, or an unattended action.
@available(iOS 18.0, macOS 15.0, *)
public struct ConvertFlatTableLocallyIntent: AppIntent {
    public static let title: LocalizedStringResource = "Convert flat CSV or JSON locally"
    public static let description = IntentDescription(
        "Convert one UTF-8 CSV with a header row or one JSON array of flat objects locally. XLSX, nested JSON, formulas, and uploads are excluded."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "CSV or JSON file", supportedContentTypes: [.commaSeparatedText, .json])
    public var file: IntentFile

    @Parameter(title: "Output format", default: .json)
    public var outputFormat: NativeTableConvertFormatIntentValue

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        var result: NativeTableConvertResult?
        var handedOff = false
        defer { if !handedOff { result?.remove() } }
        do {
            try Task.checkCancellation()
            result = try await file.withFile(
                contentType: file.type ?? .data,
                allowOpenInPlace: true
            ) { url, _ in
                try await NativeTableConvertService.convert(at: url, outputFormat: outputFormat.coreValue)
            }
            try Task.checkCancellation()
            guard let result else { throw NativeTableConvertIntentError.processingFailed }
            let type: UTType = result.outputFormat == .csv ? .commaSeparatedText : .json
            let filename = result.outputFormat == .csv ? "without-table-convert.csv" : "without-table-convert.json"
            var output = IntentFile(fileURL: result.url, filename: filename, type: type)
            output.removedOnCompletion = true
            handedOff = true
            return .result(value: output, dialog: "The local table conversion is ready.")
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw NativeTableConvertIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum NativeTableConvertIntentError: Error, CustomLocalizedStringResourceConvertible, Equatable {
    case invalidInput
    case unsupportedTable
    case processingFailed

    static func map(_ error: Error) -> NativeTableConvertIntentError {
        guard let native = error as? NativeTableConvertError else { return .processingFailed }
        switch native {
        case .unsupportedEncoding, .malformedCSV, .malformedJSON, .unsupportedJSONShape,
             .missingHeader, .duplicateHeader, .headerTooLong, .cellTooLarge, .recordTooLarge:
            return .unsupportedTable
        case .sameFormat:
            return .invalidInput
        case .inputTooLarge, .outputTooLarge, .tooManyRows, .tooManyColumns, .tooManyCells, .unreadable,
             .inputChanged, .outputFailed:
            return .processingFailed
        }
    }

    public var localizedStringResource: LocalizedStringResource {
        switch self {
        case .invalidInput: "Choose one local CSV or JSON file and a supported output format."
        case .unsupportedTable: "Use UTF-8 CSV with a unique header row or a JSON array of equally shaped flat objects. XLSX and nested JSON are not supported."
        case .processingFailed: "The local table conversion could not be completed within its safety limits."
        }
    }
}
