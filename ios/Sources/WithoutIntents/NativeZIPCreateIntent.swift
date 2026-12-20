import AppIntents
import Foundation
import UniformTypeIdentifiers
import WithoutCore

/// A typed, authenticated creation-only shortcut. It deliberately accepts
/// Files items as data because a ZIP can contain many ordinary file types; the
/// core still accepts regular local files only and never extracts an archive.
@available(iOS 18.0, macOS 15.0, *)
public struct CreateZIPLocallyIntent: AppIntent {
    public static let title: LocalizedStringResource = "Create ZIP locally"
    public static let description = IntentDescription(
        "Bundle 1 to 20 local regular files into a ZIP with safe flat names. Entries are stored uncompressed. This action does not extract, inspect, or compress ZIP archives."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Files", supportedContentTypes: [.data])
    public var files: [IntentFile]

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        var result: NativeZIPCreateResult?
        var handedOff = false
        defer { if !handedOff { result?.remove() } }
        do {
            try Task.checkCancellation()
            result = try await archive(files, at: 0, urls: [])
            try Task.checkCancellation()
            guard let result else { throw NativeZIPCreateIntentError.processingFailed }
            var output = IntentFile(fileURL: result.url, filename: result.filename, type: .zip)
            output.removedOnCompletion = true
            handedOff = true
            return .result(
                value: output,
                dialog: "The local ZIP is ready. It contains uncompressed file entries and was not extracted or inspected."
            )
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw NativeZIPCreateIntentError.map(error)
        }
    }

    private func archive(_ files: [IntentFile], at index: Int, urls: [URL]) async throws -> NativeZIPCreateResult {
        try Task.checkCancellation()
        guard index < files.count else {
            return try await NativeZIPCreateService.createArchive(from: urls)
        }
        let input = files[index]
        return try await input.withFile(
            contentType: input.type ?? .data,
            allowOpenInPlace: true
        ) { url, _ in
            try await archive(files, at: index + 1, urls: urls + [url])
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum NativeZIPCreateIntentError: Error, CustomLocalizedStringResourceConvertible, Equatable {
    case invalidInput
    case resourceLimit
    case processingFailed

    static func map(_ error: Error) -> NativeZIPCreateIntentError {
        guard let native = error as? NativeZIPCreateError else { return .processingFailed }
        return switch native {
        case .noFiles, .tooManyFiles, .duplicateInput, .invalidInputName, .duplicateNormalizedName,
             .unreadableInput, .symbolicLinkInput:
            .invalidInput
        case .inputTooLarge, .totalInputTooLarge, .outputTooLarge:
            .resourceLimit
        case .inputChanged, .outputFailed:
            .processingFailed
        }
    }

    public var localizedStringResource: LocalizedStringResource {
        switch self {
        case .invalidInput:
            "Choose 1 to 20 readable regular files with distinct safe names. Folders and symbolic links are not supported."
        case .resourceLimit:
            "The selected files or ZIP exceed this local action's safety limits."
        case .processingFailed:
            "The local ZIP could not be created. Choose the files again and retry."
        }
    }
}
