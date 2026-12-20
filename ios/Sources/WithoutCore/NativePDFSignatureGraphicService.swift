import CoreGraphics
import CoreText
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// A page-relative rectangle for a visible graphic signature.
///
/// The public coordinate system intentionally has its origin at the top left of the
/// upright crop box, which is the same system used by the SwiftUI preview. PDF
/// coordinates are converted only by the export service. Values are fractions of the
/// visible crop box and are never allowed to escape it.
public struct NativePDFSignaturePlacement: Sendable, Hashable {
    public let x: Double
    public let y: Double
    public let width: Double
    public let height: Double

    public init(x: Double, y: Double, width: Double, height: Double) {
        self.x = x
        self.y = y
        self.width = width
        self.height = height
    }

    public static let defaultPlacement = NativePDFSignaturePlacement(
        x: 0.62, y: 0.76, width: 0.28, height: 0.14
    )

    /// Moves a rectangle into the page and scales it down without changing the graphic's
    /// *visible* aspect ratio. Because the rectangle is normalized to page axes, this
    /// is `graphicAspect / uprightPageAspect`, not the raster's pixel aspect by itself.
    /// The UI calls this continuously while dragging or pinching; export still validates
    /// the resulting exact value and never silently fixes untrusted input.
    public func clamped(preservingNormalizedAspectRatio normalizedAspectRatio: Double) -> NativePDFSignaturePlacement? {
        guard normalizedAspectRatio.isFinite, normalizedAspectRatio > 0,
              x.isFinite, y.isFinite, width.isFinite, height.isFinite,
              width > 0, height > 0 else { return nil }
        let maximumWidth = min(1, normalizedAspectRatio)
        let maximumHeight = min(1, 1 / normalizedAspectRatio)
        // Width is the accessible control. Derive height from the graphic itself rather
        // than trusting a stale gesture/value pair with a different aspect ratio.
        let requestedWidth = min(maximumWidth, max(0.000_1, width))
        let requestedHeight = requestedWidth / normalizedAspectRatio
        let scale = min(1, maximumHeight / requestedHeight)
        guard scale.isFinite, scale > 0 else { return nil }
        let fittedWidth = requestedWidth * scale
        let fittedHeight = fittedWidth / normalizedAspectRatio
        let fittedX = min(max(0, x), 1 - fittedWidth)
        let fittedY = min(max(0, y), 1 - fittedHeight)
        return NativePDFSignaturePlacement(
            x: fittedX, y: fittedY, width: fittedWidth, height: fittedHeight
        )
    }

    func isValid(forNormalizedAspectRatio normalizedAspectRatio: Double) -> Bool {
        guard normalizedAspectRatio.isFinite, normalizedAspectRatio > 0,
              x.isFinite, y.isFinite, width.isFinite, height.isFinite,
              x >= 0, y >= 0, width > 0, height > 0,
              x < 1, y < 1, x + width <= 1, y + height <= 1 else { return false }
        let actual = width / height
        // The app derives this value from the exact crop-box dimensions that export
        // sees again after rotation flattening. Leave only enough room for normal
        // IEEE-754 arithmetic, not enough to disguise a page-aspect mismatch.
        return actual.isFinite && abs(actual - normalizedAspectRatio) <= max(1e-10, normalizedAspectRatio * 1e-10)
    }
}

/// Bounded PNG prepared from a drawn or selected signature image. Source metadata and
/// embedded profiles are discarded by rendering the pixels into a fresh sRGB buffer.
/// Keeping the prepared representation small lets the PDF writer decode a known-safe
/// image instead of retaining a potentially very large camera file in memory.
public struct NativePDFSignatureGraphic: Sendable, Hashable {
    public let pngData: Data
    public let pixelWidth: Int
    public let pixelHeight: Int

    public init(pngData: Data, pixelWidth: Int, pixelHeight: Int) {
        self.pngData = pngData
        self.pixelWidth = pixelWidth
        self.pixelHeight = pixelHeight
    }

    public var aspectRatio: Double {
        Double(pixelWidth) / Double(pixelHeight)
    }
}

public enum NativePDFSignatureGraphicError: Error, LocalizedError, Equatable, Sendable {
    case inputTooLarge(maximumBytes: UInt64)
    case invalidImage
    case imageTooLarge
    case preparedImageTooLarge(maximumBytes: UInt64)

    public var errorDescription: String? {
        switch self {
        case let .inputTooLarge(maximumBytes):
            "The signature image exceeds the local \(maximumBytes / 1_048_576) MiB safety limit."
        case .invalidImage:
            "Choose or draw a readable PNG, JPEG, or WebP signature image with at least one visible pixel."
        case .imageTooLarge:
            "The signature image exceeds the local pixel safety limit."
        case let .preparedImageTooLarge(maximumBytes):
            "The prepared signature image exceeds the local \(maximumBytes / 1_048_576) MiB safety limit."
        }
    }
}

public enum NativePDFSignatureGraphicService {
    /// Raw external files share the PDF tool's 150 MiB envelope. They are staged with
    /// descriptor checks before ImageIO touches them.
    public static let maximumRawInputBytes = NativePDFLimits.maximumInputBytes
    /// A prepared signature is at most four million pixels and 20 MiB of PNG data.
    public static let maximumPreparedBytes: UInt64 = 20 * 1_048_576
    public static let maximumPreparedEdge = 2_048
    public static let maximumPreparedPixels = 4_000_000

    public static func prepare(from inputURL: URL) async throws -> NativePDFSignatureGraphic {
        let worker = Task.detached(priority: .userInitiated) {
            try prepareSynchronously(from: inputURL)
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    /// Validates a PNG produced by the in-app drawing surface. Unlike an imported file,
    /// this never reads a security-scoped URL, but it is held to the same prepared PNG
    /// and pixel envelopes before it can reach the PDF writer.
    public static func prepare(drawnPNGData: Data) throws -> NativePDFSignatureGraphic {
        guard UInt64(drawnPNGData.count) <= maximumPreparedBytes else {
            throw NativePDFSignatureGraphicError.preparedImageTooLarge(maximumBytes: maximumPreparedBytes)
        }
        guard UInt64(drawnPNGData.count) > 0,
              let source = CGImageSourceCreateWithData(drawnPNGData as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
              CGImageSourceGetCount(source) == 1,
              let type = CGImageSourceGetType(source) as String?,
              type == UTType.png.identifier,
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = (properties[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue,
              let height = (properties[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue,
              width > 0, height > 0,
              width <= maximumPreparedEdge, height <= maximumPreparedEdge,
              width <= maximumPreparedPixels / height,
              let image = CGImageSourceCreateImageAtIndex(
                source,
                0,
                [kCGImageSourceShouldCacheImmediately: true] as CFDictionary
              ) else {
            throw NativePDFSignatureGraphicError.invalidImage
        }
        return try makePreparedGraphic(from: image)
    }

    public static func validatePrepared(_ graphic: NativePDFSignatureGraphic) throws -> CGImage {
        guard UInt64(graphic.pngData.count) <= maximumPreparedBytes else {
            throw NativePDFSignatureGraphicError.preparedImageTooLarge(maximumBytes: maximumPreparedBytes)
        }
        guard graphic.pixelWidth > 0, graphic.pixelHeight > 0,
              graphic.pixelWidth <= maximumPreparedEdge,
              graphic.pixelHeight <= maximumPreparedEdge,
              graphic.pixelWidth <= maximumPreparedPixels / graphic.pixelHeight,
              UInt64(graphic.pngData.count) > 0,
              let source = CGImageSourceCreateWithData(graphic.pngData as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
              CGImageSourceGetCount(source) == 1,
              CGImageSourceGetType(source) == UTType.png.identifier as CFString,
              let image = CGImageSourceCreateImageAtIndex(source, 0, [kCGImageSourceShouldCacheImmediately: true] as CFDictionary),
              image.width == graphic.pixelWidth,
              image.height == graphic.pixelHeight else {
            throw NativePDFSignatureGraphicError.invalidImage
        }
        let normalized = try normalizedSRGBImage(image)
        guard containsVisiblePixel(normalized) else {
            throw NativePDFSignatureGraphicError.invalidImage
        }
        try Task.checkCancellation()
        return normalized
    }

    private static func prepareSynchronously(from inputURL: URL) throws -> NativePDFSignatureGraphic {
        let staged: NativePDFInputSession
        do {
            staged = try NativePDFInputSession(
                inputURLs: [inputURL],
                maximumPerFileBytes: maximumRawInputBytes,
                maximumTotalBytes: maximumRawInputBytes
            )
        } catch NativePDFProcessingError.inputTooLarge {
            throw NativePDFSignatureGraphicError.inputTooLarge(maximumBytes: maximumRawInputBytes)
        } catch NativePDFProcessingError.totalInputTooLarge {
            throw NativePDFSignatureGraphicError.inputTooLarge(maximumBytes: maximumRawInputBytes)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw NativePDFSignatureGraphicError.invalidImage
        }
        defer { staged.remove() }
        try Task.checkCancellation()
        guard let source = CGImageSourceCreateWithURL(
            staged.urls[0] as CFURL,
            [kCGImageSourceShouldCache: false] as CFDictionary
        ), CGImageSourceGetCount(source) == 1,
              let sourceType = CGImageSourceGetType(source) as String?,
              [UTType.png.identifier, UTType.jpeg.identifier, "org.webmproject.webp"].contains(sourceType),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let rawWidth = (properties[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue,
              let rawHeight = (properties[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue,
              rawWidth > 0, rawHeight > 0,
              rawWidth <= 32_768, rawHeight <= 32_768,
              rawWidth <= 100_000_000 / rawHeight else {
            throw NativePDFSignatureGraphicError.invalidImage
        }
        let requestedEdge = min(max(rawWidth, rawHeight), maximumPreparedEdge)
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: requestedEdge,
            kCGImageSourceShouldCacheImmediately: true,
        ] as CFDictionary),
        image.width > 0, image.height > 0,
        image.width <= maximumPreparedEdge, image.height <= maximumPreparedEdge,
        image.width <= maximumPreparedPixels / image.height else {
            throw NativePDFSignatureGraphicError.imageTooLarge
        }
        try Task.checkCancellation()
        return try makePreparedGraphic(from: image)
    }

    /// Re-renders the decoded pixels into a known 8-bit sRGB buffer before encoding.
    /// This deliberately severs source ICC/profile and metadata references instead of
    /// relying on ImageIO's thumbnail encoder to omit them.
    private static func normalizedSRGBImage(_ source: CGImage) throws -> CGImage {
        guard source.width > 0, source.height > 0,
              source.width <= maximumPreparedEdge,
              source.height <= maximumPreparedEdge,
              source.width <= maximumPreparedPixels / source.height,
              let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: source.width,
                height: source.height,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue
                    | CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            throw NativePDFSignatureGraphicError.invalidImage
        }
        let bounds = CGRect(x: 0, y: 0, width: source.width, height: source.height)
        context.clear(bounds)
        context.interpolationQuality = .high
        context.draw(source, in: bounds)
        guard let image = context.makeImage() else {
            throw NativePDFSignatureGraphicError.invalidImage
        }
        return image
    }

    private static func makePreparedGraphic(from source: CGImage) throws -> NativePDFSignatureGraphic {
        let image = try normalizedSRGBImage(source)
        guard containsVisiblePixel(image) else {
            throw NativePDFSignatureGraphicError.invalidImage
        }
        try Task.checkCancellation()
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil) else {
            throw NativePDFSignatureGraphicError.invalidImage
        }
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else {
            throw NativePDFSignatureGraphicError.invalidImage
        }
        guard UInt64(data.length) <= maximumPreparedBytes else {
            throw NativePDFSignatureGraphicError.preparedImageTooLarge(maximumBytes: maximumPreparedBytes)
        }
        try Task.checkCancellation()
        return NativePDFSignatureGraphic(
            pngData: data as Data,
            pixelWidth: image.width,
            pixelHeight: image.height
        )
    }

    /// A signature may be white or otherwise indistinguishable from a particular page
    /// background, so visibility is defined only by alpha. Images without an alpha
    /// channel are opaque by definition. Alpha-bearing inputs must contain at least one
    /// non-zero alpha sample; otherwise an erased drawing or empty transparent image
    /// could produce a misleading "signed" result with no visible mark.
    private static func containsVisiblePixel(_ image: CGImage) -> Bool {
        switch image.alphaInfo {
        case .none, .noneSkipFirst, .noneSkipLast:
            return true
        default:
            break
        }

        guard image.width > 0,
              image.height > 0,
              image.width <= maximumPreparedPixels / image.height else {
            return false
        }
        let pixelCount = image.width * image.height
        var pixels = [UInt8](repeating: 0, count: pixelCount * 4)
        let rendered = pixels.withUnsafeMutableBytes { buffer -> Bool in
            guard let baseAddress = buffer.baseAddress,
                  let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
                  let context = CGContext(
                    data: baseAddress,
                    width: image.width,
                    height: image.height,
                    bitsPerComponent: 8,
                    bytesPerRow: image.width * 4,
                    space: colorSpace,
                    bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue
                        | CGImageAlphaInfo.premultipliedLast.rawValue
                  ) else {
                return false
            }
            context.clear(CGRect(x: 0, y: 0, width: image.width, height: image.height))
            context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
            return true
        }
        guard rendered else { return false }
        return stride(from: 3, to: pixels.count, by: 4).contains { pixels[$0] != 0 }
    }
}

public struct NativePDFGraphicSignatureOptions: Sendable, Hashable {
    public let graphic: NativePDFSignatureGraphic
    public let pageNumber: Int
    public let placement: NativePDFSignaturePlacement
    /// Optional static text appearances placed on the same page as the graphic.
    /// Existing callers keep their exact behaviour because the default is empty.
    public let textOverlays: [NativePDFSignatureTextOverlay]

    public init(
        graphic: NativePDFSignatureGraphic,
        pageNumber: Int,
        placement: NativePDFSignaturePlacement,
        textOverlays: [NativePDFSignatureTextOverlay] = []
    ) {
        self.graphic = graphic
        self.pageNumber = pageNumber
        self.placement = placement
        self.textOverlays = textOverlays
    }
}

public enum NativePDFSignatureTextKind: String, Sendable, Hashable, CaseIterable {
    case date
    case location
}

/// A bounded one-line text appearance for a graphic-signature export.
///
/// `placement` uses the same normalized top-left upright CropBox coordinate system as
/// the graphic. Its rectangle is the CoreText typographic box, including ascent,
/// descent, leading and glyph-path overhang. The exporter validates the exact rectangle;
/// it never clamps untrusted coordinates. Whitespace-only values are intentionally omitted.
public struct NativePDFSignatureTextOverlay: Sendable, Hashable {
    public let kind: NativePDFSignatureTextKind
    public let text: String
    public let placement: NativePDFSignaturePlacement

    public init(
        kind: NativePDFSignatureTextKind,
        text: String,
        placement: NativePDFSignaturePlacement
    ) {
        self.kind = kind
        self.text = text
        self.placement = placement
    }
}

public struct NativePDFSignatureTextMetrics: Sendable, Hashable {
    public let normalizedText: String
    /// Full CoreText line-layout width divided by height at a reference size.
    public let aspectRatio: Double

    public init(normalizedText: String, aspectRatio: Double) {
        self.normalizedText = normalizedText
        self.aspectRatio = aspectRatio
    }
}

public enum NativePDFSignatureTextError: Error, LocalizedError, Equatable, Sendable {
    case tooLong(maximumScalars: Int)
    case invalidCharacters
    case unsupportedGlyphs
    case duplicateKind
    case invalidPlacement

    public var errorDescription: String? {
        switch self {
        case let .tooLong(maximumScalars):
            "Date and location are limited to \(maximumScalars) characters each."
        case .invalidCharacters:
            "Date and location must be visible, single-line text without control or direction-changing characters."
        case .unsupportedGlyphs:
            "Date or location contains characters that the local PDF font cannot render safely."
        case .duplicateKind:
            "Add at most one date and one location."
        case .invalidPlacement:
            "Date or location has an invalid page placement."
        }
    }
}

/// Coordinate direction of the CGContext receiving a signature text line.
/// PDF output uses bottom-left coordinates; SwiftUI Canvas uses top-left coordinates.
enum NativePDFSignatureTextCoordinateSystem: Sendable, Hashable {
    case bottomLeft
    case topLeft
}

/// Shared validation and geometry for the SwiftUI preview and Core Graphics exporter.
/// It uses only the operating system's local CoreText font; no font or text leaves the
/// device and no network fallback is possible.
public enum NativePDFSignatureTextService {
    public static let maximumScalarsPerField = 120
    public static let minimumNormalizedWidth = 0.04
    public static let maximumNormalizedWidth = 0.90
    static let referenceFontSize: CGFloat = 100

    /// Formats the initial, editable date once and removes only invisible direction
    /// hints inserted by `DateFormatter`. User-entered text still goes through the
    /// strict `metrics(for:)` validator, where every format/control character is
    /// rejected. Keeping the exception here prevents a locale formatter from creating
    /// a value that the same screen cannot export (notably Arabic locales).
    public static func generatedDateText(
        now: Date = Date(),
        locale: Locale = .autoupdatingCurrent,
        calendar: Calendar = .autoupdatingCurrent,
        timeZone: TimeZone = .autoupdatingCurrent
    ) -> String {
        let formatter = DateFormatter()
        formatter.locale = locale
        formatter.calendar = calendar
        formatter.timeZone = timeZone
        formatter.dateStyle = .medium
        formatter.timeStyle = .none
        return String(formatter.string(from: now).unicodeScalars.filter {
            !formatterDirectionCharacters.contains($0)
        })
        .precomposedStringWithCanonicalMapping
        .trimmingCharacters(in: .whitespaces)
    }

    /// Returns `nil` only for an empty/whitespace-only optional value. Newlines and
    /// controls are rejected before trimming, so malformed input is never disguised as
    /// an omitted field.
    public static func metrics(for rawText: String) throws -> NativePDFSignatureTextMetrics? {
        guard rawText.unicodeScalars.count <= maximumScalarsPerField else {
            throw NativePDFSignatureTextError.tooLong(maximumScalars: maximumScalarsPerField)
        }
        let forbiddenFormatCharacters = CharacterSet(charactersIn:
            "\u{00AD}\u{061C}\u{180E}\u{200B}\u{200C}\u{200D}\u{200E}\u{200F}\u{202A}\u{202B}\u{202C}\u{202D}\u{202E}\u{2060}\u{2066}\u{2067}\u{2068}\u{2069}\u{FEFF}"
        )
        let prohibited = CharacterSet.controlCharacters
            .union(.newlines)
            .union(forbiddenFormatCharacters)
        guard !rawText.unicodeScalars.contains(where: {
            prohibited.contains($0) || $0.properties.generalCategory == .format
        }) else {
            throw NativePDFSignatureTextError.invalidCharacters
        }

        let normalized = rawText.precomposedStringWithCanonicalMapping
            .trimmingCharacters(in: .whitespaces)
        guard !normalized.isEmpty else { return nil }
        guard normalized.unicodeScalars.count <= maximumScalarsPerField,
              normalized.unicodeScalars.contains(where: isVisibleContent) else {
            throw NativePDFSignatureTextError.invalidCharacters
        }

        let measured = try resolvedLine(for: normalized)
        let width = measured.layoutBounds.width
        let height = measured.layoutBounds.height
        let aspect = Double(width / height)
        guard width.isFinite, height.isFinite, width > 0, height > 0,
              aspect.isFinite, aspect > 0 else {
            throw NativePDFSignatureTextError.unsupportedGlyphs
        }
        return NativePDFSignatureTextMetrics(normalizedText: normalized, aspectRatio: aspect)
    }

    public static func normalizedAspectRatio(
        for rawText: String,
        uprightPageAspect: Double
    ) throws -> Double? {
        guard uprightPageAspect.isFinite, uprightPageAspect > 0 else {
            throw NativePDFSignatureTextError.invalidPlacement
        }
        guard let metrics = try metrics(for: rawText) else { return nil }
        let ratio = metrics.aspectRatio / uprightPageAspect
        guard ratio.isFinite, ratio > 0 else {
            throw NativePDFSignatureTextError.invalidPlacement
        }
        return ratio
    }

    /// Trusted UI helper. Export performs the strict inverse check and never calls it.
    public static func clampedPlacement(
        _ placement: NativePDFSignaturePlacement,
        for rawText: String,
        uprightPageAspect: Double
    ) throws -> NativePDFSignaturePlacement? {
        guard let ratio = try normalizedAspectRatio(
            for: rawText,
            uprightPageAspect: uprightPageAspect
        ) else { return nil }
        let requestedWidth = min(
            maximumNormalizedWidth,
            max(minimumNormalizedWidth, placement.width)
        )
        let requested = NativePDFSignaturePlacement(
            x: placement.x,
            y: placement.y,
            width: requestedWidth,
            height: requestedWidth / ratio
        )
        guard let clamped = requested.clamped(preservingNormalizedAspectRatio: ratio),
              clamped.width >= minimumNormalizedWidth,
              clamped.width <= maximumNormalizedWidth else {
            throw NativePDFSignatureTextError.invalidPlacement
        }
        return clamped
    }

    public static func validateOverlays(
        _ overlays: [NativePDFSignatureTextOverlay],
        uprightPageAspect: Double
    ) throws {
        _ = try validatedOverlays(overlays, uprightPageAspect: uprightPageAspect)
    }

    static func validatedOverlays(
        _ overlays: [NativePDFSignatureTextOverlay],
        uprightPageAspect: Double
    ) throws -> [(overlay: NativePDFSignatureTextOverlay, metrics: NativePDFSignatureTextMetrics)] {
        guard overlays.count <= NativePDFSignatureTextKind.allCases.count else {
            throw NativePDFSignatureTextError.duplicateKind
        }
        var seen = Set<NativePDFSignatureTextKind>()
        var result: [(NativePDFSignatureTextOverlay, NativePDFSignatureTextMetrics)] = []
        result.reserveCapacity(overlays.count)
        for overlay in overlays {
            guard seen.insert(overlay.kind).inserted else {
                throw NativePDFSignatureTextError.duplicateKind
            }
            guard let metrics = try metrics(for: overlay.text) else { continue }
            let ratio = metrics.aspectRatio / uprightPageAspect
            guard ratio.isFinite, ratio > 0,
                  overlay.placement.width >= minimumNormalizedWidth,
                  overlay.placement.width <= maximumNormalizedWidth,
                  overlay.placement.isValid(forNormalizedAspectRatio: ratio) else {
                throw NativePDFSignatureTextError.invalidPlacement
            }
            result.append((overlay, metrics))
        }
        return result
    }

    static func localSystemFont(size: CGFloat) -> CTFont {
        CTFontCreateUIFontForLanguage(.system, size, nil)
            ?? CTFontCreateWithName(".AppleSystemUIFont" as CFString, size, nil)
    }

    static func textLine(_ text: String, font: CTFont) -> CTLine {
        CTLineCreateWithAttributedString(NSAttributedString(
            string: text,
            attributes: [.init(kCTFontAttributeName as String): font]
        ))
    }

    struct ResolvedLine {
        let line: CTLine
        let layoutBounds: CGRect
    }

    static func resolvedLine(for text: String) throws -> ResolvedLine {
        let line = textLine(text, font: localSystemFont(size: referenceFontSize))
        let utf16Count = text.utf16.count
        guard utf16Count > 0 else { throw NativePDFSignatureTextError.unsupportedGlyphs }
        var coveredUTF16 = Array(repeating: false, count: utf16Count)
        let runs = CTLineGetGlyphRuns(line) as NSArray
        guard runs.count > 0 else { throw NativePDFSignatureTextError.unsupportedGlyphs }
        for case let run as CTRun in runs {
            let range = CTRunGetStringRange(run)
            let glyphCount = CTRunGetGlyphCount(run)
            let attributes = CTRunGetAttributes(run) as NSDictionary
            guard range.location >= 0, range.length > 0,
                  range.location <= utf16Count - range.length,
                  glyphCount > 0,
                  let runFontValue = attributes[kCTFontAttributeName],
                  CFGetTypeID(runFontValue as CFTypeRef) == CTFontGetTypeID() else {
                throw NativePDFSignatureTextError.unsupportedGlyphs
            }
            let runFont = runFontValue as! CTFont
            let postScriptName = CTFontCopyPostScriptName(runFont) as String
            guard postScriptName != "LastResort", postScriptName != ".LastResort" else {
                throw NativePDFSignatureTextError.unsupportedGlyphs
            }
            var glyphs = Array(repeating: CGGlyph(), count: glyphCount)
            glyphs.withUnsafeMutableBufferPointer {
                CTRunGetGlyphs(run, CFRange(location: 0, length: 0), $0.baseAddress!)
            }
            guard !glyphs.contains(0) else {
                throw NativePDFSignatureTextError.unsupportedGlyphs
            }
            for index in range.location..<(range.location + range.length) {
                coveredUTF16[index] = true
            }
        }
        guard !coveredUTF16.contains(false) else {
            throw NativePDFSignatureTextError.unsupportedGlyphs
        }

        var ascent: CGFloat = 0
        var descent: CGFloat = 0
        var leading: CGFloat = 0
        let width = CGFloat(CTLineGetTypographicBounds(line, &ascent, &descent, &leading))
        let typographicBounds = CGRect(
            x: 0,
            y: -(descent + leading),
            width: width,
            height: ascent + descent + leading
        )
        let glyphBounds = CTLineGetBoundsWithOptions(
            line,
            [.useGlyphPathBounds, .includeLanguageExtents]
        )
        let layoutBounds = typographicBounds.union(glyphBounds).standardized
        guard layoutBounds.minX.isFinite, layoutBounds.minY.isFinite,
              layoutBounds.width.isFinite, layoutBounds.height.isFinite,
              layoutBounds.width > 0, layoutBounds.height > 0 else {
            throw NativePDFSignatureTextError.unsupportedGlyphs
        }
        return ResolvedLine(line: line, layoutBounds: layoutBounds)
    }

    /// Draws the same validated and fully shaped CoreText line used by PDF export.
    /// The full union of typographic and glyph-path bounds maps exactly to `destination`.
    /// This is public so the SwiftUI preview can use the export renderer directly rather
    /// than approximating its fallback runs, baseline or clipping with `Text` layout.
    public static func drawPreviewText(
        _ rawText: String,
        in context: CGContext,
        destination: CGRect
    ) throws {
        guard let metrics = try metrics(for: rawText) else { return }
        try drawValidatedText(
            metrics.normalizedText,
            in: context,
            destination: destination,
            coordinateSystem: .topLeft,
            effectiveFontSizeRange: nil
        )
    }

    static func drawValidatedText(
        _ normalizedText: String,
        in context: CGContext,
        destination: CGRect,
        coordinateSystem: NativePDFSignatureTextCoordinateSystem,
        effectiveFontSizeRange: ClosedRange<CGFloat>?
    ) throws {
        let resolved = try resolvedLine(for: normalizedText)
        let bounds = resolved.layoutBounds
        guard destination.minX.isFinite, destination.minY.isFinite,
              destination.width.isFinite, destination.height.isFinite,
              destination.width > 0, destination.height > 0 else {
            throw NativePDFSignatureTextError.invalidPlacement
        }
        // SwiftUI may quantize an otherwise exact proportional overlay by a fraction
        // of a display pixel. Uniformly fit the shared layout bounds from the top-left;
        // the PDF destination has the exact validated ratio, so this is identical there.
        let widthScale = destination.width / bounds.width
        let heightScale = destination.height / bounds.height
        let scale = min(widthScale, heightScale)
        let effectiveFontSize = referenceFontSize * scale
        let tolerance = max(0.01, max(destination.width, destination.height) * 1e-8)
        guard scale.isFinite, widthScale.isFinite, heightScale.isFinite, scale > 0,
              effectiveFontSize.isFinite,
              bounds.width * scale <= destination.width + tolerance,
              bounds.height * scale <= destination.height + tolerance else {
            throw NativePDFSignatureTextError.invalidPlacement
        }
        if let effectiveFontSizeRange,
           !effectiveFontSizeRange.contains(effectiveFontSize) {
            throw NativePDFSignatureTextError.invalidPlacement
        }

        context.saveGState()
        defer { context.restoreGState() }
        context.setFillColor(CGColor(gray: 0, alpha: 1))
        switch coordinateSystem {
        case .bottomLeft:
            context.translateBy(
                x: destination.minX - bounds.minX * scale,
                y: destination.minY - bounds.minY * scale
            )
            context.scaleBy(x: scale, y: scale)
        case .topLeft:
            context.translateBy(
                x: destination.minX - bounds.minX * scale,
                y: destination.minY + bounds.maxY * scale
            )
            context.scaleBy(x: scale, y: -scale)
        }
        context.textMatrix = .identity
        context.textPosition = .zero
        CTLineDraw(resolved.line, context)
    }

    private static let formatterDirectionCharacters = CharacterSet(charactersIn:
        "\u{061C}\u{200E}\u{200F}\u{202A}\u{202B}\u{202C}\u{202D}\u{202E}\u{2066}\u{2067}\u{2068}\u{2069}"
    )

    private static func isVisibleContent(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.properties.generalCategory {
        case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter,
             .otherLetter, .decimalNumber, .letterNumber, .otherNumber,
             .connectorPunctuation, .dashPunctuation, .openPunctuation,
             .closePunctuation, .initialPunctuation, .finalPunctuation,
             .otherPunctuation, .mathSymbol, .currencySymbol, .modifierSymbol,
             .otherSymbol:
            true
        default:
            false
        }
    }
}

public struct NativePDFSignaturePreview: Sendable, Hashable {
    public let imageData: Data
    public let pixelWidth: Int
    public let pixelHeight: Int
    public let pageNumber: Int
    public let pageCount: Int
    /// Exact upright CropBox width / height before preview raster dimensions are rounded.
    /// UI placement must use this rather than `pixelWidth / pixelHeight`.
    public let uprightPageAspect: Double
}

/// Immutable identity for one explicitly requested PDF preview page.
/// A completed raster may update UI state only while this token is still active and
/// both the current selection and returned raster refer to the captured page.
public struct NativePDFSignaturePreviewRequest: Sendable, Hashable {
    public let id: UUID
    public let pageNumber: Int

    public init(pageNumber: Int, id: UUID = UUID()) {
        self.pageNumber = pageNumber
        self.id = id
    }

    public func accepts(
        activeRequestID: UUID?,
        selectedPageNumber: Int,
        resultPageNumber: Int
    ) -> Bool {
        activeRequestID == id
            && selectedPageNumber == pageNumber
            && resultPageNumber == pageNumber
    }
}
