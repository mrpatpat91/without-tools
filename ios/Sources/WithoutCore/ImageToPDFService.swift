import CoreGraphics
import Darwin
import Foundation
import ImageIO

public enum ImageToPDFLimits {
    public static let minimumFileCount = 1
    public static let maximumFileCount = 20
    public static let maximumInputBytes: UInt64 = 50 * 1_048_576
    public static let maximumTotalInputBytes: UInt64 = 150 * 1_048_576
    public static let maximumDecodedEdge = 2_200
    public static let maximumOutputBytes: UInt64 = 256 * 1_048_576
    public static let minimumProportionalOutputBudget: UInt64 = 16 * 1_048_576
    public static let outputExpansionMultiplier: UInt64 = 2
    public static let estimatedPageOverheadBytes: UInt64 = 64 * 1_024
    public static let a4WidthPoints: CGFloat = 595.28
    public static let a4HeightPoints: CGFloat = 841.89
    public static let pageMarginPoints: CGFloat = 36
}

public enum ImageToPDFError: Error, LocalizedError, Equatable, Sendable {
    case invalidInputCount(minimum: Int, maximum: Int)
    case inputTooLarge(maximumBytes: UInt64)
    case totalInputTooLarge(maximumBytes: UInt64)
    case unreadableInput
    case unsupportedImage
    case sourcePixelLimitExceeded(maximumPixels: Int)
    case outputTooLarge(maximumBytes: UInt64)
    case outputFailed

    public var errorDescription: String? {
        switch self {
        case let .invalidInputCount(minimum, maximum):
            "Choose between \(minimum) and \(maximum) images."
        case let .inputTooLarge(maximumBytes):
            "An image exceeds the local \(maximumBytes / 1_048_576) MB safety limit."
        case let .totalInputTooLarge(maximumBytes):
            "The selected images exceed the combined \(maximumBytes / 1_048_576) MB safety limit."
        case .unreadableInput:
            "An image could not be read."
        case .unsupportedImage:
            "A selected file is not a supported image on this device."
        case let .sourcePixelLimitExceeded(maximumPixels):
            "An image exceeds the local \(maximumPixels / 1_000_000) megapixel source limit."
        case let .outputTooLarge(maximumBytes):
            "The PDF exceeds the local \(maximumBytes / 1_048_576) MB output limit."
        case .outputFailed:
            "The local PDF could not be created."
        }
    }
}

public enum ImageToPDFService {
    /// Creates an A4 portrait PDF with one centred image per page. Selection order is
    /// preserved. ImageIO deliberately decodes only frame zero for animated inputs.
    public static func createPDF(from inputURLs: [URL]) async throws -> NativePDFArtifact {
        try await runDetached {
            try createPDFSynchronously(from: inputURLs)
        }
    }

    public static func removeOutput(containing url: URL) {
        TemporaryFiles.remove(url)
    }

    static func proportionalOutputBudget(totalInputBytes: UInt64, pageCount: Int) throws -> UInt64 {
        guard pageCount >= 1 else {
            throw ImageToPDFError.invalidInputCount(
                minimum: ImageToPDFLimits.minimumFileCount,
                maximum: ImageToPDFLimits.maximumFileCount
            )
        }
        let expanded = totalInputBytes.multipliedReportingOverflow(
            by: ImageToPDFLimits.outputExpansionMultiplier
        )
        let overhead = UInt64(pageCount).multipliedReportingOverflow(
            by: ImageToPDFLimits.estimatedPageOverheadBytes
        )
        guard !expanded.overflow, !overhead.overflow else {
            throw ImageToPDFError.outputTooLarge(maximumBytes: ImageToPDFLimits.maximumOutputBytes)
        }
        let estimate = expanded.partialValue.addingReportingOverflow(overhead.partialValue)
        guard !estimate.overflow else {
            throw ImageToPDFError.outputTooLarge(maximumBytes: ImageToPDFLimits.maximumOutputBytes)
        }
        return min(
            ImageToPDFLimits.maximumOutputBytes,
            max(ImageToPDFLimits.minimumProportionalOutputBudget, estimate.partialValue)
        )
    }

    private static func runDetached<T: Sendable>(
        _ operation: @escaping @Sendable () throws -> T
    ) async throws -> T {
        let worker = Task.detached(priority: .userInitiated) {
            try operation()
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    private static func createPDFSynchronously(from inputURLs: [URL]) throws -> NativePDFArtifact {
        guard inputURLs.count >= ImageToPDFLimits.minimumFileCount,
              inputURLs.count <= ImageToPDFLimits.maximumFileCount else {
            throw ImageToPDFError.invalidInputCount(
                minimum: ImageToPDFLimits.minimumFileCount,
                maximum: ImageToPDFLimits.maximumFileCount
            )
        }

        let staged = try ImageToPDFInputSession(
            inputURLs: inputURLs,
            maximumPerFileBytes: ImageToPDFLimits.maximumInputBytes,
            maximumTotalBytes: ImageToPDFLimits.maximumTotalInputBytes
        )
        defer { staged.remove() }
        let outputBudget = try proportionalOutputBudget(
            totalInputBytes: staged.totalBytes,
            pageCount: staged.urls.count
        )

        let root = TemporaryFiles.directory()
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let outputDirectory = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let partialURL = outputDirectory.appendingPathComponent("partial.pdf", isDirectory: false)
        let finalURL = outputDirectory.appendingPathComponent("images.pdf", isDirectory: false)
        do {
            try FileManager.default.createDirectory(at: outputDirectory, withIntermediateDirectories: true)
            #if os(iOS)
            guard FileManager.default.createFile(
                atPath: partialURL.path,
                contents: nil,
                attributes: [.protectionKey: FileProtectionType.complete]
            ) else {
                throw ImageToPDFError.outputFailed
            }
            #endif
            guard let consumer = CGDataConsumer(url: partialURL as CFURL),
                  let context = CGContext(consumer: consumer, mediaBox: nil, nil) else {
                throw ImageToPDFError.outputFailed
            }

            let pageBounds = CGRect(
                x: 0,
                y: 0,
                width: ImageToPDFLimits.a4WidthPoints,
                height: ImageToPDFLimits.a4HeightPoints
            )
            var contextWasClosed = false
            do {
                for stagedURL in staged.urls {
                    try Task.checkCancellation()
                    let data: Data
                    do {
                        data = try Data(contentsOf: stagedURL, options: [.mappedIfSafe])
                    } catch {
                        throw ImageToPDFError.unreadableInput
                    }
                    let decoded = try decodedFirstFrame(from: data)
                    let drawingBounds = fittedBounds(
                        imageWidth: decoded.width,
                        imageHeight: decoded.height,
                        pageBounds: pageBounds
                    )
                    context.beginPDFPage([
                        kCGPDFContextMediaBox as String: rectangleData(pageBounds),
                        kCGPDFContextCropBox as String: rectangleData(pageBounds),
                    ] as CFDictionary)
                    context.setFillColor(CGColor(gray: 1, alpha: 1))
                    context.fill(pageBounds)
                    context.interpolationQuality = .high
                    context.draw(decoded, in: drawingBounds)
                    context.endPDFPage()
                }
                context.closePDF()
                contextWasClosed = true
            } catch {
                if !contextWasClosed { context.closePDF() }
                throw error
            }

            try Task.checkCancellation()
            let attributes = try FileManager.default.attributesOfItem(atPath: partialURL.path)
            guard let rawSize = attributes[.size] as? NSNumber else {
                throw ImageToPDFError.outputFailed
            }
            let byteCount = rawSize.uint64Value
            guard byteCount > 0 else { throw ImageToPDFError.outputFailed }
            guard byteCount <= outputBudget else {
                throw ImageToPDFError.outputTooLarge(maximumBytes: outputBudget)
            }
            try FileManager.default.moveItem(at: partialURL, to: finalURL)
            #if os(iOS)
            try FileManager.default.setAttributes(
                [.protectionKey: FileProtectionType.complete],
                ofItemAtPath: finalURL.path
            )
            #endif
            return NativePDFArtifact(
                url: finalURL,
                filename: "images.pdf",
                contentType: "application/pdf",
                byteCount: byteCount,
                pageCount: staged.urls.count
            )
        } catch {
            try? FileManager.default.removeItem(at: outputDirectory)
            throw error
        }
    }

    private static func decodedFirstFrame(from data: Data) throws -> CGImage {
        guard let source = CGImageSourceCreateWithData(
            data as CFData,
            [kCGImageSourceShouldCache: false] as CFDictionary
        ), CGImageSourceGetCount(source) >= 1 else {
            throw ImageToPDFError.unsupportedImage
        }
        do {
            _ = try NativeImageProcessingSupport.sourceInfo(for: source)
        } catch let error as NativeImageProcessingError {
            switch error {
            case let .sourcePixelLimitExceeded(maximumPixels):
                throw ImageToPDFError.sourcePixelLimitExceeded(maximumPixels: maximumPixels)
            default:
                throw ImageToPDFError.unsupportedImage
            }
        }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: ImageToPDFLimits.maximumDecodedEdge,
            kCGImageSourceShouldCacheImmediately: true,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              image.width > 0, image.height > 0 else {
            throw ImageToPDFError.unsupportedImage
        }
        try Task.checkCancellation()
        return image
    }

    private static func fittedBounds(
        imageWidth: Int,
        imageHeight: Int,
        pageBounds: CGRect
    ) -> CGRect {
        let availableWidth = pageBounds.width - ImageToPDFLimits.pageMarginPoints * 2
        let availableHeight = pageBounds.height - ImageToPDFLimits.pageMarginPoints * 2
        let scale = min(
            availableWidth / CGFloat(imageWidth),
            availableHeight / CGFloat(imageHeight)
        )
        let width = CGFloat(imageWidth) * scale
        let height = CGFloat(imageHeight) * scale
        return CGRect(
            x: pageBounds.midX - width / 2,
            y: pageBounds.midY - height / 2,
            width: width,
            height: height
        )
    }

    private static func rectangleData(_ rectangle: CGRect) -> Data {
        var values = [
            rectangle.minX,
            rectangle.minY,
            rectangle.maxX,
            rectangle.maxY,
        ]
        return Data(bytes: &values, count: MemoryLayout<CGFloat>.size * values.count)
    }
}

final class ImageToPDFInputSession {
    let urls: [URL]
    let totalBytes: UInt64
    private let directory: URL

    init(
        inputURLs: [URL],
        maximumPerFileBytes: UInt64,
        maximumTotalBytes: UInt64,
        fileManager: FileManager = .default,
        stagingRoot: URL? = nil,
        copyObserver: ((URL, UInt64) throws -> Void)? = nil
    ) throws {
        let root = stagingRoot ?? TemporaryFiles.inputStagingDirectory(fileManager: fileManager)
        try fileManager.createDirectory(at: root, withIntermediateDirectories: true)
        directory = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            var directoryAttributes = [FileAttributeKey: Any]()
            #if os(iOS)
            directoryAttributes[.protectionKey] = FileProtectionType.complete
            #endif
            try fileManager.createDirectory(
                at: directory,
                withIntermediateDirectories: true,
                attributes: directoryAttributes
            )
            var copiedURLs: [URL] = []
            copiedURLs.reserveCapacity(inputURLs.count)
            var combined: UInt64 = 0
            for (index, sourceURL) in inputURLs.enumerated() {
                try Task.checkCancellation()
                let destination = directory.appendingPathComponent("image-\(index + 1).input")
                let copied = try Self.copySecurely(
                    sourceURL,
                    to: destination,
                    maximumPerFileBytes: maximumPerFileBytes,
                    maximumTotalRemainingBytes: maximumTotalBytes - combined,
                    maximumTotalBytes: maximumTotalBytes,
                    fileManager: fileManager,
                    copyObserver: copyObserver
                )
                combined += copied
                copiedURLs.append(destination)
            }
            urls = copiedURLs
            totalBytes = combined
        } catch {
            try? fileManager.removeItem(at: directory)
            throw error
        }
    }

    func remove(fileManager: FileManager = .default) {
        try? fileManager.removeItem(at: directory)
    }

    private static func copySecurely(
        _ sourceURL: URL,
        to destinationURL: URL,
        maximumPerFileBytes: UInt64,
        maximumTotalRemainingBytes: UInt64,
        maximumTotalBytes: UInt64,
        fileManager: FileManager,
        copyObserver: ((URL, UInt64) throws -> Void)?
    ) throws -> UInt64 {
        try SecurityScopedFileAccess.withAccess(to: sourceURL) {
            // Never trust a provider pathname after preflight. O_NOFOLLOW
            // rejects a symbolic-link leaf; all reads and both snapshots use
            // the same descriptor so path rebinding cannot change the input.
            let descriptor = Darwin.open(sourceURL.path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW)
            guard descriptor >= 0 else { throw ImageToPDFError.unreadableInput }
            let input = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
            defer { try? input.close() }
            let before = try descriptorSnapshot(descriptor)
            guard before.byteCount > 0 else { throw ImageToPDFError.unsupportedImage }
            guard before.byteCount <= maximumPerFileBytes else {
                throw ImageToPDFError.inputTooLarge(maximumBytes: maximumPerFileBytes)
            }
            guard before.byteCount <= maximumTotalRemainingBytes else {
                throw ImageToPDFError.totalInputTooLarge(maximumBytes: maximumTotalBytes)
            }
            var attributes = [FileAttributeKey: Any]()
            #if os(iOS)
            attributes[.protectionKey] = FileProtectionType.complete
            #endif
            guard fileManager.createFile(atPath: destinationURL.path, contents: nil, attributes: attributes) else {
                throw ImageToPDFError.outputFailed
            }
            let output = try FileHandle(forWritingTo: destinationURL)
            defer { try? output.close() }
            var copied: UInt64 = 0
            do {
                while let chunk = try input.read(upToCount: 1_048_576), !chunk.isEmpty {
                    try Task.checkCancellation()
                    let count = UInt64(chunk.count)
                    guard copied <= before.byteCount,
                          count <= before.byteCount - copied else {
                        throw ImageToPDFError.unreadableInput
                    }
                    copied += count
                    try output.write(contentsOf: chunk)
                    try copyObserver?(sourceURL, copied)
                }
                try output.synchronize()
                let after = try descriptorSnapshot(descriptor)
                guard copied == before.byteCount, after == before else {
                    throw ImageToPDFError.unreadableInput
                }
                return copied
            } catch let error as ImageToPDFError {
                throw error
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                throw ImageToPDFError.unreadableInput
            }
        }
    }

    private struct FileSnapshot: Equatable {
        let device: UInt64
        let inode: UInt64
        let byteCount: UInt64
        let modificationSeconds: Int64
        let modificationNanoseconds: Int64
        let changeSeconds: Int64
        let changeNanoseconds: Int64
    }

    private static func descriptorSnapshot(_ descriptor: Int32) throws -> FileSnapshot {
        var information = Darwin.stat()
        guard Darwin.fstat(descriptor, &information) == 0,
              (information.st_mode & S_IFMT) == S_IFREG,
              information.st_size >= 0 else {
            throw ImageToPDFError.unreadableInput
        }
        return FileSnapshot(
            device: UInt64(UInt32(bitPattern: information.st_dev)),
            inode: UInt64(information.st_ino),
            byteCount: UInt64(information.st_size),
            modificationSeconds: Int64(information.st_mtimespec.tv_sec),
            modificationNanoseconds: Int64(information.st_mtimespec.tv_nsec),
            changeSeconds: Int64(information.st_ctimespec.tv_sec),
            changeNanoseconds: Int64(information.st_ctimespec.tv_nsec)
        )
    }
}
