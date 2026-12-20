import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

public struct FaviconProcessingLimits: Equatable, Sendable {
    public var maximumInputBytes: UInt64
    public var maximumSourcePixelCount: Int
    public var maximumSourceEdge: Int
    public var maximumDecodedPixelCount: Int
    public var maximumDecodedEdge: Int
    public var maximumTotalOutputBytes: UInt64
    public var maximumArchiveBytes: UInt64

    public init(
        maximumInputBytes: UInt64 = 50 * 1_048_576,
        maximumSourcePixelCount: Int = 100_000_000,
        maximumSourceEdge: Int = 32_768,
        maximumDecodedPixelCount: Int = 24_000_000,
        maximumDecodedEdge: Int = 8_192,
        maximumTotalOutputBytes: UInt64 = 16 * 1_048_576,
        maximumArchiveBytes: UInt64 = FaviconZIPService.defaultMaximumArchiveBytes
    ) {
        self.maximumInputBytes = maximumInputBytes
        self.maximumSourcePixelCount = maximumSourcePixelCount
        self.maximumSourceEdge = maximumSourceEdge
        self.maximumDecodedPixelCount = maximumDecodedPixelCount
        self.maximumDecodedEdge = maximumDecodedEdge
        self.maximumTotalOutputBytes = maximumTotalOutputBytes
        self.maximumArchiveBytes = maximumArchiveBytes
    }
}

/// A square crop expressed independently of the source dimensions.
///
/// `scale` is the fraction of the largest square that fits in the image. Horizontal and vertical
/// positions run from the leading/top available edge (`0`) to the trailing/bottom edge (`1`).
public struct FaviconCropSelection: Equatable, Sendable {
    public let scale: Double
    public let horizontalPosition: Double
    public let verticalPosition: Double

    public init(
        scale: Double = 1,
        horizontalPosition: Double = 0.5,
        verticalPosition: Double = 0.5
    ) {
        self.scale = scale
        self.horizontalPosition = horizontalPosition
        self.verticalPosition = verticalPosition
    }

    public static let centred = FaviconCropSelection()
}

/// A top-origin pixel crop in an orientation-normalized source image.
public struct FaviconPixelCrop: Equatable, Sendable {
    public let x: Int
    public let y: Int
    public let side: Int

    public init(x: Int, y: Int, side: Int) {
        self.x = x
        self.y = y
        self.side = side
    }
}

public struct FaviconOutput: Equatable, Sendable {
    public let size: Int
    public let filename: String
    public let pngData: Data

    public init(size: Int, filename: String, pngData: Data) {
        self.size = size
        self.filename = filename
        self.pngData = pngData
    }
}

public struct FaviconResult: Equatable, Sendable {
    public let sourceWidth: Int
    public let sourceHeight: Int
    public let crop: FaviconPixelCrop
    public let outputs: [FaviconOutput]
    public let archive: FaviconArchive

    public init(
        sourceWidth: Int,
        sourceHeight: Int,
        crop: FaviconPixelCrop,
        outputs: [FaviconOutput],
        archive: FaviconArchive
    ) {
        self.sourceWidth = sourceWidth
        self.sourceHeight = sourceHeight
        self.crop = crop
        self.outputs = outputs
        self.archive = archive
    }
}

public struct FaviconPreview: Equatable, Sendable {
    public let pngData: Data
    public let width: Int
    public let height: Int

    public init(pngData: Data, width: Int, height: Int) {
        self.pngData = pngData
        self.width = width
        self.height = height
    }
}

public enum FaviconTemporaryArtifactKind: Equatable, Sendable {
    case archive
    case png(size: Int)
}

public struct FaviconTemporaryArtifact: Equatable, Sendable {
    public let kind: FaviconTemporaryArtifactKind
    public let filename: String
    public let byteCount: Int
    public let url: URL

    public init(
        kind: FaviconTemporaryArtifactKind,
        filename: String,
        byteCount: Int,
        url: URL
    ) {
        self.kind = kind
        self.filename = filename
        self.byteCount = byteCount
        self.url = url
    }
}

public enum FaviconProcessingError: Error, Equatable, LocalizedError {
    case invalidLimits
    case emptyInput
    case inputTooLarge(maximumBytes: UInt64)
    case unreadableInput
    case unsupportedImage
    case signatureMismatch
    case sourcePixelLimitExceeded(maximumPixels: Int, maximumEdge: Int)
    case invalidCrop
    case decodeLimitExceeded(maximumPixels: Int, maximumEdge: Int)
    case encodingFailed
    case outputTooLarge(maximumBytes: UInt64)
    case invalidOutputSet

    public var errorDescription: String? {
        switch self {
        case .invalidLimits:
            "The favicon safety limits are invalid."
        case .emptyInput:
            "The selected image is empty."
        case let .inputTooLarge(maximumBytes):
            "The image exceeds the local \(maximumBytes / 1_048_576) MB safety limit."
        case .unreadableInput:
            "The selected image could not be read."
        case .unsupportedImage:
            "The selected file is not a supported image on this device."
        case .signatureMismatch:
            "The image content does not match a supported image signature."
        case let .sourcePixelLimitExceeded(maximumPixels, maximumEdge):
            "The source image exceeds \(maximumPixels / 1_000_000) megapixels or \(maximumEdge) px per edge."
        case .invalidCrop:
            "The square crop is invalid."
        case let .decodeLimitExceeded(maximumPixels, maximumEdge):
            "The image cannot be decoded within \(maximumPixels / 1_000_000) megapixels and \(maximumEdge) px per edge."
        case .encodingFailed:
            "The favicon files could not be encoded."
        case let .outputTooLarge(maximumBytes):
            "The favicon export exceeds the local \(maximumBytes / 1_048_576) MB output limit."
        case .invalidOutputSet:
            "The favicon export is incomplete or out of order."
        }
    }
}

/// Creates the ZIP and five individual PNG favicon sizes promised by the catalog.
///
/// Image type is established from bytes rather than a filename. Orientation is normalized before
/// the square crop is applied. PNG alpha is preserved; source metadata is not copied. Animated
/// formats intentionally use their first frame, matching the web tool's still-image behavior.
public enum FaviconService {
    public static let sizes = [16, 32, 180, 192, 512]
    public static let minimumCropScale = 0.1
    public static let defaultLimits = FaviconProcessingLimits()

    public static func createFile(
        at url: URL,
        crop: FaviconCropSelection = .centred,
        limits: FaviconProcessingLimits = defaultLimits
    ) async throws -> FaviconResult {
        let worker = Task.detached(priority: .userInitiated) {
            let data: Data
            do {
                data = try BoundedFileReader.read(from: url, maximumBytes: limits.maximumInputBytes)
            } catch let error as BoundedFileError {
                switch error {
                case let .inputTooLarge(maximumBytes):
                    throw FaviconProcessingError.inputTooLarge(maximumBytes: maximumBytes)
                case .unreadable:
                    throw FaviconProcessingError.unreadableInput
                }
            }
            return try create(data: data, crop: crop, limits: limits)
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    public static func create(
        data: Data,
        crop: FaviconCropSelection = .centred,
        limits: FaviconProcessingLimits = defaultLimits
    ) throws -> FaviconResult {
        try validate(limits)
        try Task.checkCancellation()
        guard !data.isEmpty else { throw FaviconProcessingError.emptyInput }
        guard UInt64(data.count) <= limits.maximumInputBytes else {
            throw FaviconProcessingError.inputTooLarge(maximumBytes: limits.maximumInputBytes)
        }
        try validate(crop)

        guard let source = CGImageSourceCreateWithData(
            data as CFData,
            [kCGImageSourceShouldCache: false] as CFDictionary
        ), CGImageSourceGetCount(source) > 0 else {
            throw FaviconProcessingError.unsupportedImage
        }
        guard let typeIdentifier = CGImageSourceGetType(source).map({ String($0) }),
              isSupportedImageType(typeIdentifier) else {
            throw FaviconProcessingError.unsupportedImage
        }
        guard signatureMatches(data, typeIdentifier: typeIdentifier) else {
            throw FaviconProcessingError.signatureMismatch
        }

        let info: NativeImageSourceInfo
        do {
            info = try NativeImageProcessingSupport.sourceInfo(for: source)
        } catch NativeImageProcessingError.invalidDimensions {
            throw FaviconProcessingError.unsupportedImage
        } catch NativeImageProcessingError.sourcePixelLimitExceeded {
            throw FaviconProcessingError.sourcePixelLimitExceeded(
                maximumPixels: limits.maximumSourcePixelCount,
                maximumEdge: limits.maximumSourceEdge
            )
        } catch {
            throw FaviconProcessingError.unsupportedImage
        }
        guard dimensionsAreSafe(
            width: info.rawWidth,
            height: info.rawHeight,
            maximumPixels: limits.maximumSourcePixelCount,
            maximumEdge: limits.maximumSourceEdge
        ) else {
            throw FaviconProcessingError.sourcePixelLimitExceeded(
                maximumPixels: limits.maximumSourcePixelCount,
                maximumEdge: limits.maximumSourceEdge
            )
        }

        let maximumDecodeEdge = safeDecodeEdge(for: info, limits: limits)
        guard maximumDecodeEdge > 0 else {
            throw FaviconProcessingError.decodeLimitExceeded(
                maximumPixels: limits.maximumDecodedPixelCount,
                maximumEdge: limits.maximumDecodedEdge
            )
        }
        let decoded: CGImage
        do {
            decoded = try NativeImageProcessingSupport.decodeOrientedImage(
                from: data,
                maximumPixelSize: maximumDecodeEdge
            ).image
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw FaviconProcessingError.unsupportedImage
        }
        guard dimensionsAreSafe(
            width: decoded.width,
            height: decoded.height,
            maximumPixels: limits.maximumDecodedPixelCount,
            maximumEdge: limits.maximumDecodedEdge
        ) else {
            throw FaviconProcessingError.decodeLimitExceeded(
                maximumPixels: limits.maximumDecodedPixelCount,
                maximumEdge: limits.maximumDecodedEdge
            )
        }

        let pixelCrop = try calculateCrop(
            width: decoded.width,
            height: decoded.height,
            selection: crop
        )
        var outputs: [FaviconOutput] = []
        outputs.reserveCapacity(sizes.count)
        var totalOutputBytes: UInt64 = 0
        for size in sizes {
            try Task.checkCancellation()
            let image = try render(source: decoded, crop: pixelCrop, size: size)
            let output: NativeImageOutput
            do {
                output = try NativeImageProcessingSupport.encode(image, format: .png)
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                throw FaviconProcessingError.encodingFailed
            }
            let byteCount = UInt64(output.data.count)
            guard byteCount <= limits.maximumTotalOutputBytes - totalOutputBytes else {
                throw FaviconProcessingError.outputTooLarge(
                    maximumBytes: limits.maximumTotalOutputBytes
                )
            }
            totalOutputBytes += byteCount
            outputs.append(FaviconOutput(
                size: size,
                filename: "favicon-\(size)x\(size).png",
                pngData: output.data
            ))
        }

        let archive = try FaviconZIPService.createArchive(
            outputs: outputs,
            maximumBytes: limits.maximumArchiveBytes
        )
        return FaviconResult(
            sourceWidth: info.width,
            sourceHeight: info.height,
            crop: pixelCrop,
            outputs: outputs,
            archive: archive
        )
    }

    public static func previewFile(
        at url: URL,
        maximumEdge: Int = 1_024,
        limits: FaviconProcessingLimits = defaultLimits
    ) async throws -> FaviconPreview {
        guard (128...2_048).contains(maximumEdge) else {
            throw FaviconProcessingError.invalidLimits
        }
        let worker = Task.detached(priority: .userInitiated) {
            let data: Data
            do {
                data = try BoundedFileReader.read(from: url, maximumBytes: limits.maximumInputBytes)
            } catch let error as BoundedFileError {
                switch error {
                case let .inputTooLarge(maximumBytes):
                    throw FaviconProcessingError.inputTooLarge(maximumBytes: maximumBytes)
                case .unreadable:
                    throw FaviconProcessingError.unreadableInput
                }
            }
            try validate(limits)
            guard !data.isEmpty else { throw FaviconProcessingError.emptyInput }
            guard let source = CGImageSourceCreateWithData(
                data as CFData,
                [kCGImageSourceShouldCache: false] as CFDictionary
            ), CGImageSourceGetCount(source) > 0,
                  let typeIdentifier = CGImageSourceGetType(source).map({ String($0) }),
                  isSupportedImageType(typeIdentifier),
                  signatureMatches(data, typeIdentifier: typeIdentifier) else {
                throw FaviconProcessingError.unsupportedImage
            }
            let info = try NativeImageProcessingSupport.sourceInfo(for: source)
            guard dimensionsAreSafe(
                width: info.rawWidth,
                height: info.rawHeight,
                maximumPixels: limits.maximumSourcePixelCount,
                maximumEdge: limits.maximumSourceEdge
            ) else {
                throw FaviconProcessingError.sourcePixelLimitExceeded(
                    maximumPixels: limits.maximumSourcePixelCount,
                    maximumEdge: limits.maximumSourceEdge
                )
            }
            let decoded = try NativeImageProcessingSupport.decodeOrientedImage(
                from: data,
                maximumPixelSize: min(maximumEdge, limits.maximumDecodedEdge)
            ).image
            let output = try NativeImageProcessingSupport.encode(decoded, format: .png)
            return FaviconPreview(pngData: output.data, width: decoded.width, height: decoded.height)
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    public static func calculateCrop(
        width: Int,
        height: Int,
        selection: FaviconCropSelection
    ) throws -> FaviconPixelCrop {
        guard width > 0, height > 0 else { throw FaviconProcessingError.invalidCrop }
        try validate(selection)
        let maximumSide = min(width, height)
        let side = max(1, min(maximumSide, Int((Double(maximumSide) * selection.scale).rounded())))
        let remainingX = width - side
        let remainingY = height - side
        let x = min(remainingX, max(0, Int((Double(remainingX) * selection.horizontalPosition).rounded())))
        let y = min(remainingY, max(0, Int((Double(remainingY) * selection.verticalPosition).rounded())))
        return FaviconPixelCrop(x: x, y: y, side: side)
    }

    /// Writes the ZIP and all five individual PNGs transactionally into protected temp locations.
    public static func stageTemporaryResult(
        _ result: FaviconResult
    ) throws -> [FaviconTemporaryArtifact] {
        let outputs = result.outputs
        guard outputs.map(\.size) == sizes,
              outputs.map(\.filename) == sizes.map({ "favicon-\($0)x\($0).png" }),
              outputs.allSatisfy({ !$0.pngData.isEmpty }),
              result.archive.filename == FaviconZIPService.filename,
              result.archive.entryNames == outputs.map(\.filename),
              !result.archive.zipData.isEmpty else {
            throw FaviconProcessingError.invalidOutputSet
        }
        var artifacts: [FaviconTemporaryArtifact] = []
        do {
            let archiveURL = try TemporaryFiles.write(
                result.archive.zipData,
                filename: result.archive.filename
            )
            artifacts.append(FaviconTemporaryArtifact(
                kind: .archive,
                filename: result.archive.filename,
                byteCount: result.archive.zipData.count,
                url: archiveURL
            ))
            for output in outputs {
                try Task.checkCancellation()
                let url = try TemporaryFiles.write(output.pngData, filename: output.filename)
                artifacts.append(FaviconTemporaryArtifact(
                    kind: .png(size: output.size),
                    filename: output.filename,
                    byteCount: output.pngData.count,
                    url: url
                ))
            }
            return artifacts
        } catch {
            removeTemporaryOutputs(artifacts)
            throw error
        }
    }

    public static func removeTemporaryOutputs(_ artifacts: [FaviconTemporaryArtifact]) {
        artifacts.forEach { TemporaryFiles.remove($0.url) }
    }

    private static func validate(_ limits: FaviconProcessingLimits) throws {
        guard limits.maximumInputBytes > 0,
              limits.maximumInputBytes <= NativeImageSafetyLimits.maximumInputBytes,
              limits.maximumSourcePixelCount > 0,
              limits.maximumSourcePixelCount <= NativeImageSafetyLimits.maximumSourcePixelCount,
              limits.maximumSourceEdge > 0,
              limits.maximumSourceEdge <= NativeImageSafetyLimits.maximumSourceEdge,
              limits.maximumDecodedPixelCount > 0,
              limits.maximumDecodedPixelCount <= NativeImageSafetyLimits.maximumDecodedPixelCount,
              limits.maximumDecodedEdge >= 512,
              limits.maximumDecodedEdge <= NativeImageSafetyLimits.maximumOutputEdge,
              limits.maximumTotalOutputBytes > 0,
              limits.maximumTotalOutputBytes <= NativeImageSafetyLimits.maximumEncodedBytes,
              limits.maximumArchiveBytes > 0,
              limits.maximumArchiveBytes <= UInt64(NativeImageSafetyLimits.maximumEncodedBytes) else {
            throw FaviconProcessingError.invalidLimits
        }
    }

    private static func validate(_ crop: FaviconCropSelection) throws {
        guard crop.scale.isFinite,
              crop.horizontalPosition.isFinite,
              crop.verticalPosition.isFinite,
              (minimumCropScale...1).contains(crop.scale),
              (0...1).contains(crop.horizontalPosition),
              (0...1).contains(crop.verticalPosition) else {
            throw FaviconProcessingError.invalidCrop
        }
    }

    private static func safeDecodeEdge(
        for info: NativeImageSourceInfo,
        limits: FaviconProcessingLimits
    ) -> Int {
        let longEdge = max(info.width, info.height)
        let shortEdge = min(info.width, info.height)
        guard longEdge > 0, shortEdge > 0 else { return 0 }
        let aspect = Double(longEdge) / Double(shortEdge)
        let edgeByPixels = Int(floor(sqrt(Double(limits.maximumDecodedPixelCount) * aspect)))
        return min(longEdge, limits.maximumDecodedEdge, edgeByPixels)
    }

    private static func render(
        source: CGImage,
        crop: FaviconPixelCrop,
        size: Int
    ) throws -> CGImage {
        let context: CGContext
        do {
            context = try NativeImageProcessingSupport.makeCanvas(
                width: size,
                height: size,
                opaque: false
            )
        } catch {
            throw FaviconProcessingError.encodingFailed
        }
        let scale = CGFloat(size) / CGFloat(crop.side)
        let bottomOriginY = source.height - crop.y - crop.side
        context.saveGState()
        context.clip(to: CGRect(x: 0, y: 0, width: size, height: size))
        context.translateBy(
            x: -CGFloat(crop.x) * scale,
            y: -CGFloat(bottomOriginY) * scale
        )
        context.scaleBy(x: scale, y: scale)
        NativeImageProcessingSupport.draw(
            source,
            in: context,
            destination: CGRect(x: 0, y: 0, width: source.width, height: source.height)
        )
        context.restoreGState()
        guard let image = context.makeImage() else {
            throw FaviconProcessingError.encodingFailed
        }
        return image
    }

    private static func dimensionsAreSafe(
        width: Int,
        height: Int,
        maximumPixels: Int,
        maximumEdge: Int
    ) -> Bool {
        guard width > 0, height > 0,
              width <= maximumEdge, height <= maximumEdge,
              width <= Int.max / height else { return false }
        return width * height <= maximumPixels
    }

    private static func isSupportedImageType(_ identifier: String) -> Bool {
        supportedTypeIdentifiers.contains(identifier)
    }

    private static let supportedTypeIdentifiers: Set<String> = [
        UTType.jpeg.identifier,
        UTType.png.identifier,
        UTType.webP.identifier,
        UTType.gif.identifier,
        UTType.bmp.identifier,
        UTType.heic.identifier,
        UTType.heif.identifier,
        "public.avif",
    ]

    private static func signatureMatches(_ data: Data, typeIdentifier: String) -> Bool {
        let bytes = [UInt8](data.prefix(128))
        switch typeIdentifier {
        case UTType.jpeg.identifier:
            return bytes.starts(with: [0xFF, 0xD8, 0xFF])
        case UTType.png.identifier:
            return bytes.starts(with: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
        case UTType.gif.identifier:
            return hasASCII(bytes, at: 0, value: "GIF87a") || hasASCII(bytes, at: 0, value: "GIF89a")
        case UTType.bmp.identifier:
            return hasASCII(bytes, at: 0, value: "BM")
        case UTType.webP.identifier:
            return hasASCII(bytes, at: 0, value: "RIFF") && hasASCII(bytes, at: 8, value: "WEBP")
        case UTType.heic.identifier, UTType.heif.identifier:
            return isoBaseMediaBrands(in: bytes).contains(where: heifBrands.contains)
        case "public.avif":
            return isoBaseMediaBrands(in: bytes).contains(where: avifBrands.contains)
        default:
            return false
        }
    }

    private static let heifBrands: Set<String> = [
        "heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs", "mif1", "msf1",
    ]
    private static let avifBrands: Set<String> = ["avif", "avis"]

    private static func isoBaseMediaBrands(in bytes: [UInt8]) -> [String] {
        guard bytes.count >= 16,
              hasASCII(bytes, at: 4, value: "ftyp") else { return [] }
        let declaredSize = Int(bytes[0]) << 24
            | Int(bytes[1]) << 16
            | Int(bytes[2]) << 8
            | Int(bytes[3])
        guard declaredSize >= 16 else { return [] }
        let end = min(bytes.count, declaredSize)
        var brands: [String] = []
        var offset = 8
        while offset + 4 <= end {
            if let value = String(bytes: bytes[offset..<(offset + 4)], encoding: .ascii) {
                brands.append(value)
            }
            offset += 4
        }
        return brands
    }

    private static func hasASCII(_ bytes: [UInt8], at offset: Int, value: String) -> Bool {
        let expected = Array(value.utf8)
        guard offset >= 0, offset + expected.count <= bytes.count else { return false }
        return Array(bytes[offset..<(offset + expected.count)]) == expected
    }
}
