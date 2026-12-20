import AppIntents
import Foundation
import UniformTypeIdentifiers
import WithoutCore

@available(iOS 18.0, macOS 15.0, *)
public enum PDFTextIntentLanguage: String, AppEnum {
    case german
    case english

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Page-label language")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .german: "German",
        .english: "English",
    ]

    fileprivate var coreValue: NativePDFTextLanguage {
        self == .german ? .de : .en
    }
}

@available(iOS 18.0, macOS 15.0, *)
public enum PDFSplitIntentMode: String, AppEnum {
    case everyPage
    case ranges

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Split mode")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .everyPage: "Every page",
        .ranges: "Page ranges",
    ]
}

@available(iOS 18.0, macOS 15.0, *)
public enum PDFImageIntentFormat: String, AppEnum {
    case jpg
    case png

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Image format")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .jpg: "JPG",
        .png: "PNG",
    ]

    fileprivate var coreValue: NativePDFImageFormat { self == .png ? .png : .jpg }
    fileprivate var contentType: UTType { self == .png ? .png : .jpeg }
}

@available(iOS 18.0, macOS 15.0, *)
public enum PDFImageIntentDPI: String, AppEnum {
    case dpi96
    case dpi150
    case dpi300

    public static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Resolution")
    public static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .dpi96: "96 dpi",
        .dpi150: "150 dpi",
        .dpi300: "300 dpi",
    ]

    fileprivate var value: Int {
        switch self {
        case .dpi96: 96
        case .dpi150: 150
        case .dpi300: 300
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct ConvertImagesToPDFIntent: AppIntent {
    public static let title: LocalizedStringResource = "Convert images to PDF"
    public static let description = IntentDescription(
        "Combine 1 to 20 images in selection order into one local A4 PDF, with one image per page."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Images", supportedContentTypes: [.image])
    public var images: [IntentFile]

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        var staging: PDFBasicIntentInputSession?
        var artifact: NativePDFArtifact?
        var handedOff = false
        defer {
            staging?.remove()
            if !handedOff, let artifact { ImageToPDFService.removeOutput(containing: artifact.url) }
        }
        do {
            try Task.checkCancellation()
            staging = try await PDFBasicIntentInputSession.stage(
                images,
                minimumCount: ImageToPDFLimits.minimumFileCount,
                maximumCount: ImageToPDFLimits.maximumFileCount,
                maximumPerFileBytes: ImageToPDFLimits.maximumInputBytes,
                maximumTotalBytes: ImageToPDFLimits.maximumTotalInputBytes,
                contentType: .image,
                filenameExtension: "image"
            )
            guard let staging else { throw PDFBasicIntentError.processingFailed }
            artifact = try await ImageToPDFService.createPDF(from: staging.urls)
            try Task.checkCancellation()
            guard let artifact else { throw PDFBasicIntentError.processingFailed }
            let output = PDFBasicIntentSupport.outputFile(for: artifact, type: .pdf)
            handedOff = true
            return .result(value: output, dialog: "The A4 PDF is ready.")
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw PDFBasicIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct MergePDFsIntent: AppIntent {
    public static let title: LocalizedStringResource = "Merge PDFs"
    public static let description = IntentDescription(
        "Merge 2 to 20 unprotected PDF files locally in selection order."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "PDF files", supportedContentTypes: [.pdf])
    public var files: [IntentFile]

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        var staging: PDFBasicIntentInputSession?
        var artifact: NativePDFArtifact?
        var handedOff = false
        defer {
            staging?.remove()
            if !handedOff, let artifact { NativePDFProcessor.removeOutput(containing: artifact.url) }
        }
        do {
            try Task.checkCancellation()
            staging = try await PDFBasicIntentInputSession.stage(
                files,
                minimumCount: 2,
                maximumCount: NativePDFLimits.maximumMergeFiles,
                maximumPerFileBytes: NativePDFLimits.maximumInputBytes,
                maximumTotalBytes: NativePDFLimits.maximumMergeTotalBytes,
                contentType: .pdf,
                filenameExtension: "pdf"
            )
            guard let staging else { throw PDFBasicIntentError.processingFailed }
            artifact = try await NativePDFProcessor.merge(staging.urls)
            try Task.checkCancellation()
            guard let artifact else { throw PDFBasicIntentError.processingFailed }
            let output = PDFBasicIntentSupport.outputFile(for: artifact, type: .pdf)
            handedOff = true
            return .result(value: output, dialog: "The merged PDF is ready.")
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw PDFBasicIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct SplitPDFIntent: AppIntent {
    public static let title: LocalizedStringResource = "Split PDF"
    public static let description = IntentDescription(
        "Split one local PDF into one file per page or one file per entered range."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "PDF", supportedContentTypes: [.pdf])
    public var file: IntentFile

    @Parameter(title: "Split mode", default: .everyPage)
    public var mode: PDFSplitIntentMode

    @Parameter(title: "Page ranges")
    public var ranges: String?

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<[IntentFile]> & ProvidesDialog {
        var artifacts: [NativePDFArtifact] = []
        var handedOff = false
        defer {
            if !handedOff, let first = artifacts.first {
                NativePDFProcessor.removeOutput(containing: first.url)
            }
        }
        do {
            try Task.checkCancellation()
            let coreMode: NativePDFSplitMode = mode == .everyPage
                ? .eachPage
                : .ranges(ranges ?? "")
            artifacts = try await file.withFile(
                contentType: file.type ?? .pdf,
                allowOpenInPlace: true
            ) { fileURL, _ in
                try await NativePDFProcessor.split(fileURL, mode: coreMode)
            }
            try Task.checkCancellation()
            let outputs = artifacts.map { PDFBasicIntentSupport.outputFile(for: $0, type: .pdf) }
            handedOff = true
            return .result(value: outputs, dialog: "The separate PDF files are ready.")
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw PDFBasicIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct ExtractPDFPagesIntent: AppIntent {
    public static let title: LocalizedStringResource = "Extract PDF pages"
    public static let description = IntentDescription(
        "Copy selected pages or ranges into one new local PDF without rasterising them."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "PDF", supportedContentTypes: [.pdf])
    public var file: IntentFile

    @Parameter(title: "Pages or ranges")
    public var pages: String

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        var artifact: NativePDFArtifact?
        var handedOff = false
        defer {
            if !handedOff, let artifact { NativePDFProcessor.removeOutput(containing: artifact.url) }
        }
        do {
            try Task.checkCancellation()
            artifact = try await file.withFile(
                contentType: file.type ?? .pdf,
                allowOpenInPlace: true
            ) { fileURL, _ in
                try await NativePDFProcessor.extractPages(fileURL, ranges: pages)
            }
            try Task.checkCancellation()
            guard let artifact else { throw PDFBasicIntentError.processingFailed }
            let output = PDFBasicIntentSupport.outputFile(for: artifact, type: .pdf)
            handedOff = true
            return .result(value: output, dialog: "The extracted PDF is ready.")
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw PDFBasicIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct RenderPDFPagesIntent: AppIntent {
    public static let title: LocalizedStringResource = "Render PDF pages as images"
    public static let description = IntentDescription(
        "Render every page of one local PDF as a separate JPG or PNG at a bounded resolution."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "PDF", supportedContentTypes: [.pdf])
    public var file: IntentFile

    @Parameter(title: "Image format", default: .jpg)
    public var format: PDFImageIntentFormat

    @Parameter(title: "Resolution", default: .dpi150)
    public var resolution: PDFImageIntentDPI

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<[IntentFile]> & ProvidesDialog {
        var pages: [NativePDFRenderedPage] = []
        var handedOff = false
        defer {
            if !handedOff, let first = pages.first {
                NativePDFProcessor.removeOutput(containing: first.artifact.url)
            }
        }
        do {
            try Task.checkCancellation()
            pages = try await file.withFile(
                contentType: file.type ?? .pdf,
                allowOpenInPlace: true
            ) { fileURL, _ in
                try await NativePDFProcessor.renderPages(
                    fileURL,
                    format: format.coreValue,
                    dpi: resolution.value
                )
            }
            try Task.checkCancellation()
            let outputs = pages.map {
                PDFBasicIntentSupport.outputFile(for: $0.artifact, type: format.contentType)
            }
            handedOff = true
            return .result(value: outputs, dialog: "The rendered page images are ready.")
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw PDFBasicIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
public struct ExtractPDFTextIntent: AppIntent {
    public static let title: LocalizedStringResource = "Extract searchable PDF text"
    public static let description = IntentDescription(
        "Extract an existing searchable text layer page by page into a local UTF-8 text file. Image-only scans need OCR."
    )
    public static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "PDF", supportedContentTypes: [.pdf])
    public var file: IntentFile

    @Parameter(title: "Page-label language", default: .english)
    public var language: PDFTextIntentLanguage

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<IntentFile> & ProvidesDialog {
        var extraction: NativePDFTextExtraction?
        var handedOff = false
        defer {
            if !handedOff, let extraction {
                NativePDFProcessor.removeOutput(containing: extraction.textArtifact.url)
            }
        }
        do {
            try Task.checkCancellation()
            extraction = try await file.withFile(
                contentType: file.type ?? .pdf,
                allowOpenInPlace: true
            ) { fileURL, _ in
                try await NativePDFProcessor.extractSearchableText(fileURL, language: language.coreValue)
            }
            try Task.checkCancellation()
            guard let extraction else { throw PDFBasicIntentError.processingFailed }
            let output = PDFBasicIntentSupport.outputFile(for: extraction.textArtifact, type: .plainText)
            let dialog: IntentDialog = extraction.hasSearchableText
                ? "The searchable text file is ready."
                : "No searchable text layer was found; use OCR for image-only scans."
            handedOff = true
            return .result(value: output, dialog: dialog)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw PDFBasicIntentError.map(error)
        }
    }
}

@available(iOS 18.0, macOS 15.0, *)
private enum PDFBasicIntentSupport {
    static func outputFile(for artifact: NativePDFArtifact, type: UTType) -> IntentFile {
        var output = IntentFile(
            fileURL: artifact.url,
            filename: artifact.filename,
            type: type
        )
        output.removedOnCompletion = true
        return output
    }
}

@available(iOS 18.0, macOS 15.0, *)
private final class PDFBasicIntentInputSession {
    let urls: [URL]
    private let directory: URL

    private init(urls: [URL], directory: URL) {
        self.urls = urls
        self.directory = directory
    }

    static func stage(
        _ files: [IntentFile],
        minimumCount: Int,
        maximumCount: Int,
        maximumPerFileBytes: UInt64,
        maximumTotalBytes: UInt64,
        contentType: UTType,
        filenameExtension: String
    ) async throws -> PDFBasicIntentInputSession {
        guard files.count >= minimumCount, files.count <= maximumCount else {
            throw PDFBasicIntentStagingError.invalidInputCount(minimum: minimumCount, maximum: maximumCount)
        }
        let root = TemporaryFiles.inputStagingDirectory()
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let directory = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var stagedURLs: [URL] = []
        stagedURLs.reserveCapacity(files.count)
        var totalBytes: UInt64 = 0
        do {
            for (index, file) in files.enumerated() {
                try Task.checkCancellation()
                guard totalBytes <= maximumTotalBytes else {
                    throw PDFBasicIntentStagingError.totalInputTooLarge(maximumBytes: maximumTotalBytes)
                }
                let destination = directory
                    .appendingPathComponent("input-\(index + 1)")
                    .appendingPathExtension(filenameExtension)
                let remaining = maximumTotalBytes - totalBytes
                let copiedBytes = try await file.withFile(
                    contentType: file.type ?? contentType,
                    allowOpenInPlace: true
                ) { providerURL, _ in
                    try copyInsideProviderAccess(
                        providerURL,
                        to: destination,
                        maximumPerFileBytes: maximumPerFileBytes,
                        maximumTotalRemainingBytes: remaining,
                        maximumTotalBytes: maximumTotalBytes
                    )
                }
                totalBytes += copiedBytes
                stagedURLs.append(destination)
            }
            return PDFBasicIntentInputSession(urls: stagedURLs, directory: directory)
        } catch {
            try? FileManager.default.removeItem(at: directory)
            throw error
        }
    }

    func remove() {
        try? FileManager.default.removeItem(at: directory)
    }

    private static func copyInsideProviderAccess(
        _ sourceURL: URL,
        to destinationURL: URL,
        maximumPerFileBytes: UInt64,
        maximumTotalRemainingBytes: UInt64,
        maximumTotalBytes: UInt64
    ) throws -> UInt64 {
        let input: FileHandle
        do {
            input = try FileHandle(forReadingFrom: sourceURL)
        } catch {
            throw PDFBasicIntentStagingError.unreadableInput
        }
        defer { try? input.close() }
        var attributes = [FileAttributeKey: Any]()
        #if os(iOS)
        attributes[.protectionKey] = FileProtectionType.complete
        #endif
        guard FileManager.default.createFile(
            atPath: destinationURL.path,
            contents: nil,
            attributes: attributes
        ) else {
            throw PDFBasicIntentStagingError.stagingFailed
        }
        do {
            let output = try FileHandle(forWritingTo: destinationURL)
            defer { try? output.close() }
            var copied: UInt64 = 0
            while let chunk = try input.read(upToCount: 1_048_576), !chunk.isEmpty {
                try Task.checkCancellation()
                let count = UInt64(chunk.count)
                guard copied <= maximumPerFileBytes,
                      count <= maximumPerFileBytes - copied else {
                    throw PDFBasicIntentStagingError.inputTooLarge(maximumBytes: maximumPerFileBytes)
                }
                guard copied <= maximumTotalRemainingBytes,
                      count <= maximumTotalRemainingBytes - copied else {
                    throw PDFBasicIntentStagingError.totalInputTooLarge(maximumBytes: maximumTotalBytes)
                }
                copied += count
                try output.write(contentsOf: chunk)
            }
            try output.synchronize()
            guard copied > 0 else { throw PDFBasicIntentStagingError.unreadableInput }
            return copied
        } catch {
            try? FileManager.default.removeItem(at: destinationURL)
            throw error
        }
    }
}

private enum PDFBasicIntentStagingError: Error {
    case invalidInputCount(minimum: Int, maximum: Int)
    case inputTooLarge(maximumBytes: UInt64)
    case totalInputTooLarge(maximumBytes: UInt64)
    case unreadableInput
    case stagingFailed
}

@available(iOS 18.0, macOS 15.0, *)
private enum PDFBasicIntentError: Error, LocalizedError {
    case invalidInput
    case inputTooLarge
    case resourceLimit
    case protectedPDF
    case processingFailed

    static func map(_ error: Error) -> PDFBasicIntentError {
        switch error {
        case PDFBasicIntentStagingError.invalidInputCount,
             PDFBasicIntentStagingError.unreadableInput,
             ImageToPDFError.invalidInputCount,
             ImageToPDFError.unreadableInput,
             ImageToPDFError.unsupportedImage,
             NativePDFProcessingError.invalidInputCount,
             NativePDFProcessingError.invalidPDF,
             NativePDFProcessingError.emptyPDF,
             NativePDFProcessingError.invalidPageRange,
             NativePDFProcessingError.pageRangeOutOfBounds:
            .invalidInput
        case PDFBasicIntentStagingError.inputTooLarge,
             ImageToPDFError.inputTooLarge,
             NativePDFProcessingError.inputTooLarge:
            .inputTooLarge
        case PDFBasicIntentStagingError.totalInputTooLarge,
             ImageToPDFError.totalInputTooLarge,
             ImageToPDFError.sourcePixelLimitExceeded,
             ImageToPDFError.outputTooLarge,
             NativePDFProcessingError.totalInputTooLarge,
             NativePDFProcessingError.pageLimitExceeded,
             NativePDFProcessingError.tooManyOutputs,
             NativePDFProcessingError.textLimitExceeded,
             NativePDFProcessingError.outputTooLarge:
            .resourceLimit
        case NativePDFProcessingError.encryptedPDF:
            .protectedPDF
        default:
            .processingFailed
        }
    }

    var errorDescription: String? {
        switch self {
        case .invalidInput:
            String(localized: "Choose supported local files and valid page ranges.")
        case .inputTooLarge:
            String(localized: "An input exceeds this tool's local per-file safety limit.")
        case .resourceLimit:
            String(localized: "The requested operation exceeds this tool's local safety limit.")
        case .protectedPDF:
            String(localized: "Password-protected PDFs are not supported by this operation.")
        case .processingFailed:
            String(localized: "The local PDF operation could not be completed.")
        }
    }
}
