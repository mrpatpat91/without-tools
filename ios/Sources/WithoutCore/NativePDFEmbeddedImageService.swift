import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Limits for the deliberately conservative embedded-image extractor.  This is not a
/// page renderer: it only writes a standalone PNG after Quartz has identified a real
/// `/Subtype /Image` XObject whose pixels can be represented without applying a PDF
/// mask, colour transform, predictor, or decode array ourselves.
public enum NativePDFEmbeddedImageLimits {
    public static let maximumInputBytes: UInt64 = 150 * 1_048_576
    public static let maximumPageCount = 1_000
    public static let maximumResourceReferences = 2_000
    public static let maximumFormDepth = 24
    public static let maximumImages = 100
    public static let maximumRasterEdge = 4_096
    public static let maximumPixelsPerImage = 12_000_000
    public static let maximumTotalPixels = 48_000_000
    public static let maximumEncodedImageBytes: UInt64 = 64 * 1_048_576
    public static let maximumOutputBytes: UInt64 = 256 * 1_048_576
}

public struct NativePDFEmbeddedImage: Sendable, Hashable, Identifiable {
    public let id: Int
    public let sourcePageNumber: Int
    public let width: Int
    public let height: Int
    public let artifact: NativePDFArtifact

    public init(
        id: Int,
        sourcePageNumber: Int,
        width: Int,
        height: Int,
        artifact: NativePDFArtifact
    ) {
        self.id = id
        self.sourcePageNumber = sourcePageNumber
        self.width = width
        self.height = height
        self.artifact = artifact
    }
}

public struct NativePDFEmbeddedImageResult: Sendable, Hashable {
    public let sourceByteCount: UInt64
    public let pageCount: Int
    public let images: [NativePDFEmbeddedImage]
    /// PDF image XObjects that were deliberately not exported because they require a
    /// mask, an unsupported filter/colour space, a decode transform, or cannot be
    /// decoded by ImageIO into the declared dimensions.
    public let skippedUnsupportedImageCount: Int
    public let skippedMaskedImageCount: Int
}

public enum NativePDFEmbeddedImageError: Error, LocalizedError, Equatable, Sendable {
    case unreadableInput
    case inputTooLarge(maximumBytes: UInt64)
    case encryptedPDF
    case emptyPDF
    case pageLimitExceeded(maximum: Int)
    case resourceLimitExceeded(maximum: Int)
    case formDepthExceeded(maximum: Int)
    case imageLimitExceeded(maximum: Int)
    case imageDimensionsExceeded(maximumEdge: Int, maximumPixels: Int)
    case totalPixelLimitExceeded(maximum: Int)
    case noSupportedImages
    case outputTooLarge(maximumBytes: UInt64)
    case processingFailed

    public var errorDescription: String? {
        switch self {
        case .unreadableInput: "Choose a regular, readable PDF file."
        case let .inputTooLarge(maximumBytes): "The PDF exceeds the local \(maximumBytes / 1_048_576) MB safety limit."
        case .encryptedPDF: "Password-protected PDFs are not supported."
        case .emptyPDF: "The PDF contains no pages."
        case let .pageLimitExceeded(maximum): "The PDF exceeds the local \(maximum)-page safety limit."
        case let .resourceLimitExceeded(maximum): "The PDF exceeds the local \(maximum)-resource safety limit."
        case let .formDepthExceeded(maximum): "The PDF resource nesting exceeds the local depth limit of \(maximum)."
        case let .imageLimitExceeded(maximum): "The PDF contains more than \(maximum) extractable images."
        case let .imageDimensionsExceeded(maximumEdge, maximumPixels): "An embedded image exceeds the local \(maximumEdge)-pixel edge or \(maximumPixels)-pixel safety limit."
        case let .totalPixelLimitExceeded(maximum): "The embedded images exceed the local \(maximum)-pixel safety budget."
        case .noSupportedImages: "This PDF has no standalone JPEG image XObjects that can be exported safely."
        case let .outputTooLarge(maximumBytes): "The extracted PNG files exceed the local \(maximumBytes / 1_048_576) MB output limit."
        case .processingFailed: "The local image extraction could not be completed."
        }
    }
}

/// Local-only extraction of an intentionally small PDF image subset.
///
/// Supported source objects are opaque 8-bit `/DCTDecode` JPEG XObjects explicitly
/// declared as `/DeviceRGB` or `/DeviceGray`, with no `/Decode`, `/DecodeParms`,
/// `/Mask`, `/SMask`, or `/ImageMask`.  The JPEG is decoded by ImageIO and re-encoded
/// as PNG; it is not a rendered PDF page.  Every other filter, colour space, mask and
/// transform is counted as skipped rather than flattened or guessed.  Form XObject
/// resources are traversed recursively with a cycle/depth bound.
public enum NativePDFEmbeddedImageService {
    public static func extract(_ inputURL: URL) async throws -> NativePDFEmbeddedImageResult {
        let worker = Task.detached(priority: .userInitiated) {
            try extractSynchronously(inputURL)
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    public static func removeOutput(containing url: URL) {
        TemporaryFiles.remove(url)
    }

    private static func extractSynchronously(_ inputURL: URL) throws -> NativePDFEmbeddedImageResult {
        try Task.checkCancellation()
        let staged: NativePDFInputSession
        do {
            staged = try NativePDFInputSession(
                inputURLs: [inputURL],
                maximumPerFileBytes: NativePDFEmbeddedImageLimits.maximumInputBytes,
                maximumTotalBytes: NativePDFEmbeddedImageLimits.maximumInputBytes
            )
        } catch is CancellationError {
            throw CancellationError()
        } catch NativePDFProcessingError.inputTooLarge {
            throw NativePDFEmbeddedImageError.inputTooLarge(
                maximumBytes: NativePDFEmbeddedImageLimits.maximumInputBytes
            )
        } catch {
            throw NativePDFEmbeddedImageError.unreadableInput
        }
        defer { staged.remove() }

        guard let document = CGPDFDocument(staged.urls[0] as CFURL) else {
            throw NativePDFEmbeddedImageError.unreadableInput
        }
        guard !document.isEncrypted else { throw NativePDFEmbeddedImageError.encryptedPDF }
        guard document.numberOfPages > 0 else { throw NativePDFEmbeddedImageError.emptyPDF }
        guard document.numberOfPages <= NativePDFEmbeddedImageLimits.maximumPageCount else {
            throw NativePDFEmbeddedImageError.pageLimitExceeded(
                maximum: NativePDFEmbeddedImageLimits.maximumPageCount
            )
        }

        let state = TraversalState()
        for pageNumber in 1...document.numberOfPages {
            try Task.checkCancellation()
            guard let page = document.page(at: pageNumber) else {
                throw NativePDFEmbeddedImageError.unreadableInput
            }
            if let resources = inheritedResources(for: page) {
                scanResources(resources, pageNumber: pageNumber, depth: 0, state: state)
            }
            try state.throwIfNeeded()
        }

        guard !state.candidates.isEmpty else {
            throw NativePDFEmbeddedImageError.noSupportedImages
        }

        let session: EmbeddedImageOutputSession
        do {
            session = try EmbeddedImageOutputSession()
        } catch {
            throw NativePDFEmbeddedImageError.processingFailed
        }
        do {
            var images: [NativePDFEmbeddedImage] = []
            images.reserveCapacity(state.candidates.count)
            for candidate in state.candidates {
                try Task.checkCancellation()
                let image = try decode(candidate)
                let artifact = try session.write(
                    image: image,
                    sequence: candidate.sequence,
                    width: candidate.width,
                    height: candidate.height
                )
                images.append(NativePDFEmbeddedImage(
                    id: candidate.sequence,
                    sourcePageNumber: candidate.pageNumber,
                    width: candidate.width,
                    height: candidate.height,
                    artifact: artifact
                ))
            }
            try Task.checkCancellation()
            return NativePDFEmbeddedImageResult(
                sourceByteCount: staged.totalBytes,
                pageCount: document.numberOfPages,
                images: images,
                skippedUnsupportedImageCount: state.skippedUnsupportedImageCount,
                skippedMaskedImageCount: state.skippedMaskedImageCount
            )
        } catch is CancellationError {
            session.remove()
            throw CancellationError()
        } catch let error as NativePDFEmbeddedImageError {
            session.remove()
            throw error
        } catch {
            session.remove()
            throw NativePDFEmbeddedImageError.processingFailed
        }
    }

    private static func inheritedResources(for page: CGPDFPage) -> CGPDFDictionaryRef? {
        var current: CGPDFDictionaryRef? = page.dictionary
        var seen: Set<Int> = []
        for _ in 0..<NativePDFEmbeddedImageLimits.maximumFormDepth {
            guard let dictionary = current else { return nil }
            let identifier = Int(bitPattern: dictionary.rawValue)
            guard seen.insert(identifier).inserted else { return nil }
            var resources: CGPDFDictionaryRef?
            if CGPDFDictionaryGetDictionary(dictionary, "Resources", &resources), let resources {
                return resources
            }
            var parent: CGPDFDictionaryRef?
            guard CGPDFDictionaryGetDictionary(dictionary, "Parent", &parent), let parent else {
                return nil
            }
            current = parent
        }
        return nil
    }

    private static func scanResources(
        _ resources: CGPDFDictionaryRef,
        pageNumber: Int,
        depth: Int,
        state: TraversalState
    ) {
        guard state.error == nil, !state.isCancelled else { return }
        guard depth <= NativePDFEmbeddedImageLimits.maximumFormDepth else {
            state.error = .formDepthExceeded(maximum: NativePDFEmbeddedImageLimits.maximumFormDepth)
            return
        }
        var xObjects: CGPDFDictionaryRef?
        guard CGPDFDictionaryGetDictionary(resources, "XObject", &xObjects), let xObjects else { return }
        CGPDFDictionaryApplyBlock(xObjects, { _, object, _ in
            guard state.error == nil, !state.isCancelled else { return false }
            state.resourceReferences += 1
            guard state.resourceReferences <= NativePDFEmbeddedImageLimits.maximumResourceReferences else {
                state.error = .resourceLimitExceeded(maximum: NativePDFEmbeddedImageLimits.maximumResourceReferences)
                return false
            }
            if Task.isCancelled {
                state.isCancelled = true
                return false
            }
            guard CGPDFObjectGetType(object) == .stream else {
                return true
            }
            var stream: CGPDFStreamRef?
            guard CGPDFObjectGetValue(object, .stream, &stream), let stream,
                  let dictionary = CGPDFStreamGetDictionary(stream) else {
                return true
            }
            var subtype: UnsafePointer<CChar>?
            guard CGPDFDictionaryGetName(dictionary, "Subtype", &subtype), let subtype else {
                return true
            }
            switch String(cString: subtype) {
            case "Image":
                inspectImage(stream, dictionary: dictionary, pageNumber: pageNumber, state: state)
            case "Form":
                inspectForm(stream, dictionary: dictionary, pageNumber: pageNumber, depth: depth, state: state)
            default:
                // Other XObjects (for example PostScript) are never treated as images
                // and must not inflate an image-specific skip count.
                break
            }
            return state.error == nil && !state.isCancelled
        }, nil)
    }

    private static func inspectForm(
        _ stream: CGPDFStreamRef,
        dictionary: CGPDFDictionaryRef,
        pageNumber: Int,
        depth: Int,
        state: TraversalState
    ) {
        let identifier = Int(bitPattern: stream.rawValue)
        guard state.activeFormStreams.insert(identifier).inserted else {
            // A recursive Form graph is not an image. Stop its cycle without trying
            // to execute its content stream.
            return
        }
        defer { state.activeFormStreams.remove(identifier) }
        guard depth < NativePDFEmbeddedImageLimits.maximumFormDepth else {
            state.error = .formDepthExceeded(maximum: NativePDFEmbeddedImageLimits.maximumFormDepth)
            return
        }
        var nestedResources: CGPDFDictionaryRef?
        guard CGPDFDictionaryGetDictionary(dictionary, "Resources", &nestedResources), let nestedResources else {
            return
        }
        scanResources(nestedResources, pageNumber: pageNumber, depth: depth + 1, state: state)
    }

    private static func inspectImage(
        _ stream: CGPDFStreamRef,
        dictionary: CGPDFDictionaryRef,
        pageNumber: Int,
        state: TraversalState
    ) {
        let identifier = Int(bitPattern: stream.rawValue)
        // A reused XObject is one embedded image, even if it is drawn on many pages.
        guard state.seenImageStreams.insert(identifier).inserted else { return }

        var imageMask: CGPDFBoolean = 0
        if CGPDFDictionaryGetBoolean(dictionary, "ImageMask", &imageMask), imageMask != 0 {
            state.skippedMaskedImageCount += 1
            return
        }
        if hasObject(dictionary, key: "Mask") || hasObject(dictionary, key: "SMask") || hasObject(dictionary, key: "SMaskInData") {
            state.skippedMaskedImageCount += 1
            return
        }
        // `/Decode` and `/DecodeParms` can alter samples before painting.  Exporting
        // the JPEG alone would misrepresent such an image, so reject them explicitly.
        if hasObject(dictionary, key: "Decode") || hasObject(dictionary, key: "DecodeParms") {
            state.skippedUnsupportedImageCount += 1
            return
        }

        guard let filter = name(dictionary, key: "Filter"), filter == "DCTDecode" || filter == "DCT" else {
            state.skippedUnsupportedImageCount += 1
            return
        }
        guard let colourSpace = name(dictionary, key: "ColorSpace"),
              colourSpace == "DeviceRGB" || colourSpace == "DeviceGray" else {
            state.skippedUnsupportedImageCount += 1
            return
        }
        var bits: CGPDFInteger = 0
        guard CGPDFDictionaryGetInteger(dictionary, "BitsPerComponent", &bits), bits == 8 else {
            state.skippedUnsupportedImageCount += 1
            return
        }
        var widthValue: CGPDFInteger = 0
        var heightValue: CGPDFInteger = 0
        guard CGPDFDictionaryGetInteger(dictionary, "Width", &widthValue),
              CGPDFDictionaryGetInteger(dictionary, "Height", &heightValue),
              widthValue > 0, heightValue > 0,
              widthValue <= CGPDFInteger(Int.max), heightValue <= CGPDFInteger(Int.max) else {
            state.skippedUnsupportedImageCount += 1
            return
        }
        let width = Int(widthValue)
        let height = Int(heightValue)
        let product = width.multipliedReportingOverflow(by: height)
        guard !product.overflow,
              width <= NativePDFEmbeddedImageLimits.maximumRasterEdge,
              height <= NativePDFEmbeddedImageLimits.maximumRasterEdge,
              product.partialValue <= NativePDFEmbeddedImageLimits.maximumPixelsPerImage else {
            state.error = .imageDimensionsExceeded(
                maximumEdge: NativePDFEmbeddedImageLimits.maximumRasterEdge,
                maximumPixels: NativePDFEmbeddedImageLimits.maximumPixelsPerImage
            )
            return
        }
        guard state.totalPixels <= NativePDFEmbeddedImageLimits.maximumTotalPixels,
              product.partialValue <= NativePDFEmbeddedImageLimits.maximumTotalPixels - state.totalPixels else {
            state.error = .totalPixelLimitExceeded(maximum: NativePDFEmbeddedImageLimits.maximumTotalPixels)
            return
        }
        guard state.candidates.count < NativePDFEmbeddedImageLimits.maximumImages else {
            state.error = .imageLimitExceeded(maximum: NativePDFEmbeddedImageLimits.maximumImages)
            return
        }
        state.totalPixels += product.partialValue
        state.candidates.append(ImageCandidate(
            stream: stream,
            pageNumber: pageNumber,
            sequence: state.candidates.count + 1,
            width: width,
            height: height,
            colourSpace: colourSpace
        ))
    }

    private static func decode(_ candidate: ImageCandidate) throws -> CGImage {
        try Task.checkCancellation()
        var format = CGPDFDataFormat.raw
        guard let encoded = CGPDFStreamCopyData(candidate.stream, &format) as Data?,
              format == .jpegEncoded,
              !encoded.isEmpty,
              UInt64(encoded.count) <= NativePDFEmbeddedImageLimits.maximumEncodedImageBytes else {
            throw NativePDFEmbeddedImageError.processingFailed
        }
        let sourceOptions: [CFString: Any] = [kCGImageSourceShouldCache: false]
        guard let source = CGImageSourceCreateWithData(encoded as CFData, sourceOptions as CFDictionary),
              CGImageSourceGetCount(source) == 1,
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, sourceOptions as CFDictionary) as? [CFString: Any],
              let headerWidth = properties[kCGImagePropertyPixelWidth] as? NSNumber,
              let headerHeight = properties[kCGImagePropertyPixelHeight] as? NSNumber,
              headerWidth.intValue == candidate.width,
              headerHeight.intValue == candidate.height else {
            throw NativePDFEmbeddedImageError.processingFailed
        }
        try Task.checkCancellation()
        let decodeOptions: [CFString: Any] = [kCGImageSourceShouldCacheImmediately: true]
        guard let image = CGImageSourceCreateImageAtIndex(source, 0, decodeOptions as CFDictionary),
              image.width == candidate.width,
              image.height == candidate.height,
              image.bitsPerComponent == 8,
              let imageColourSpace = image.colorSpace else {
            throw NativePDFEmbeddedImageError.processingFailed
        }
        guard [.none, .noneSkipFirst, .noneSkipLast].contains(image.alphaInfo) else {
            throw NativePDFEmbeddedImageError.processingFailed
        }
        let correctModel = switch candidate.colourSpace {
        case "DeviceRGB": imageColourSpace.model == .rgb
        case "DeviceGray": imageColourSpace.model == .monochrome
        default: false
        }
        guard correctModel else { throw NativePDFEmbeddedImageError.processingFailed }
        return image
    }

    private static func hasObject(_ dictionary: CGPDFDictionaryRef, key: String) -> Bool {
        var object: CGPDFObjectRef?
        return CGPDFDictionaryGetObject(dictionary, key, &object) && object != nil
    }

    private static func name(_ dictionary: CGPDFDictionaryRef, key: String) -> String? {
        var value: UnsafePointer<CChar>?
        guard CGPDFDictionaryGetName(dictionary, key, &value), let value else { return nil }
        return String(cString: value)
    }
}

private final class TraversalState {
    var candidates: [ImageCandidate] = []
    var seenImageStreams: Set<Int> = []
    var activeFormStreams: Set<Int> = []
    var resourceReferences = 0
    var totalPixels = 0
    var skippedUnsupportedImageCount = 0
    var skippedMaskedImageCount = 0
    var isCancelled = false
    var error: NativePDFEmbeddedImageError?

    func throwIfNeeded() throws {
        if isCancelled { throw CancellationError() }
        if let error { throw error }
    }
}

private struct ImageCandidate {
    let stream: CGPDFStreamRef
    let pageNumber: Int
    let sequence: Int
    let width: Int
    let height: Int
    let colourSpace: String
}

private final class EmbeddedImageOutputSession {
    private let fileManager: FileManager
    private let directory: URL
    private var committedBytes: UInt64 = 0

    init(fileManager: FileManager = .default) throws {
        self.fileManager = fileManager
        let root = TemporaryFiles.directory(fileManager: fileManager)
        directory = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
        var attributes = [FileAttributeKey: Any]()
        #if os(iOS)
        attributes[.protectionKey] = FileProtectionType.complete
        #endif
        try fileManager.createDirectory(at: directory, withIntermediateDirectories: true, attributes: attributes)
    }

    func remove() {
        try? fileManager.removeItem(at: directory)
    }

    func write(image: CGImage, sequence: Int, width: Int, height: Int) throws -> NativePDFArtifact {
        let filename = String(format: "embedded-image-%03d.png", sequence)
        let partial = directory.appendingPathComponent("partial-\(sequence).png", isDirectory: false)
        let destination = directory.appendingPathComponent(filename, isDirectory: false)
        #if os(iOS)
        guard fileManager.createFile(
            atPath: partial.path,
            contents: nil,
            attributes: [.protectionKey: FileProtectionType.complete]
        ) else { throw NativePDFEmbeddedImageError.processingFailed }
        #endif
        guard let imageDestination = CGImageDestinationCreateWithURL(
            partial as CFURL,
            UTType.png.identifier as CFString,
            1,
            nil
        ) else { throw NativePDFEmbeddedImageError.processingFailed }
        CGImageDestinationAddImage(imageDestination, image, nil)
        guard CGImageDestinationFinalize(imageDestination) else {
            try? fileManager.removeItem(at: partial)
            throw NativePDFEmbeddedImageError.processingFailed
        }
        let attributes = try fileManager.attributesOfItem(atPath: partial.path)
        guard let number = attributes[.size] as? NSNumber,
              number.uint64Value > 0,
              number.uint64Value <= NativePDFEmbeddedImageLimits.maximumEncodedImageBytes,
              committedBytes <= NativePDFEmbeddedImageLimits.maximumOutputBytes,
              number.uint64Value <= NativePDFEmbeddedImageLimits.maximumOutputBytes - committedBytes else {
            try? fileManager.removeItem(at: partial)
            throw NativePDFEmbeddedImageError.outputTooLarge(
                maximumBytes: NativePDFEmbeddedImageLimits.maximumOutputBytes
            )
        }
        try fileManager.moveItem(at: partial, to: destination)
        #if os(iOS)
        try fileManager.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: destination.path)
        #endif
        committedBytes += number.uint64Value
        return NativePDFArtifact(
            url: destination,
            filename: filename,
            contentType: "image/png",
            byteCount: number.uint64Value,
            pageCount: nil
        )
    }
}
