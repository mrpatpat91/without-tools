import CoreGraphics
import CoreText
import Foundation

public enum ImageWatermarkPosition: String, CaseIterable, Codable, Sendable {
    case tiled = "tile"
    case bottomRight = "br"
    case centered = "c"
}

public struct ImageWatermarkOptions: Sendable, Equatable {
    public let text: String
    public let position: ImageWatermarkPosition
    public let opacity: Double
    public let jpegQuality: Double

    public init(
        text: String,
        position: ImageWatermarkPosition = .tiled,
        opacity: Double = 0.25,
        jpegQuality: Double = 0.92
    ) {
        self.text = text
        self.position = position
        self.opacity = opacity
        self.jpegQuality = jpegQuality
    }
}

public enum ImageWatermarkService {
    public static let maximumTextCharacters = 256

    public static func watermarkFile(
        at url: URL,
        options: ImageWatermarkOptions
    ) async throws -> NativeImageOutput {
        let worker = Task.detached(priority: .userInitiated) {
            let data = try NativeImageProcessingSupport.readBoundedData(at: url)
            return try watermark(data: data, options: options)
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    public static func watermarkFiles(
        at urls: [URL],
        options: ImageWatermarkOptions
    ) async throws -> [NativeImageOutput] {
        let worker = Task.detached(priority: .userInitiated) {
            guard !urls.isEmpty else {
                throw NativeImageProcessingError.tooFewImages(minimum: 1)
            }
            guard urls.count <= NativeImageSafetyLimits.maximumBatchFiles else {
                throw NativeImageProcessingError.tooManyImages(
                    maximum: NativeImageSafetyLimits.maximumBatchFiles
                )
            }
            var totalBytes: UInt64 = 0
            var totalOutputBytes: UInt64 = 0
            var outputs: [NativeImageOutput] = []
            outputs.reserveCapacity(urls.count)
            for url in urls {
                try Task.checkCancellation()
                let data = try NativeImageProcessingSupport.readBoundedData(at: url)
                guard UInt64(data.count) <= NativeImageSafetyLimits.maximumBatchInputBytes - totalBytes else {
                    throw NativeImageProcessingError.totalInputTooLarge(
                        maximumBytes: NativeImageSafetyLimits.maximumBatchInputBytes
                    )
                }
                totalBytes += UInt64(data.count)
                let output = try watermark(data: data, options: options)
                let outputBytes = UInt64(output.data.count)
                guard outputBytes <= NativeImageSafetyLimits.maximumBatchOutputBytes - totalOutputBytes else {
                    throw NativeImageProcessingError.totalOutputTooLarge(
                        maximumBytes: NativeImageSafetyLimits.maximumBatchOutputBytes
                    )
                }
                totalOutputBytes += outputBytes
                outputs.append(output)
            }
            return outputs
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    public static func watermark(
        data: Data,
        options: ImageWatermarkOptions
    ) throws -> NativeImageOutput {
        let text = try sanitizedText(options.text)
        guard options.opacity.isFinite,
              (0...1).contains(options.opacity),
              options.jpegQuality.isFinite,
              (0...1).contains(options.jpegQuality) else {
            throw NativeImageProcessingError.invalidOptions
        }
        let decoded = try NativeImageProcessingSupport.decodeOrientedImage(
            from: data,
            requireFullResolution: true
        )
        let width = decoded.image.width
        let height = decoded.image.height
        let context = try NativeImageProcessingSupport.makeCanvas(
            width: width,
            height: height,
            opaque: true
        )
        NativeImageProcessingSupport.draw(
            decoded.image,
            in: context,
            destination: CGRect(x: 0, y: 0, width: width, height: height)
        )
        try drawWatermark(
            text,
            position: options.position,
            opacity: options.opacity,
            in: context,
            width: width,
            height: height
        )
        guard let result = context.makeImage() else {
            throw NativeImageProcessingError.allocationFailed
        }
        return try NativeImageProcessingSupport.encode(
            result,
            format: .jpeg,
            jpegQuality: options.jpegQuality
        )
    }

    private static func sanitizedText(_ value: String) throws -> String {
        guard value.count <= maximumTextCharacters else {
            throw NativeImageProcessingError.textTooLong(maximumCharacters: maximumTextCharacters)
        }
        let filtered = value.unicodeScalars.map { scalar -> Character in
            let code = scalar.value
            let unsafe = code < 0x20
                || (0x7F...0x9F).contains(code)
                || (0x202A...0x202E).contains(code)
                || (0x2066...0x2069).contains(code)
            return unsafe ? " " : Character(String(scalar))
        }
        let result = String(filtered)
            .split(whereSeparator: \Character.isWhitespace)
            .joined(separator: " ")
        guard !result.isEmpty else { throw NativeImageProcessingError.emptyText }
        return result
    }

    private static func drawWatermark(
        _ text: String,
        position: ImageWatermarkPosition,
        opacity: Double,
        in context: CGContext,
        width: Int,
        height: Int
    ) throws {
        let fontScale = position == .tiled ? 0.03 : 0.035
        let fontSize = max(8, CGFloat(width) * fontScale)
        let font = CTFontCreateWithName("HelveticaNeue-Bold" as CFString, fontSize, nil)
        let attributes: [NSAttributedString.Key: Any] = [
            NSAttributedString.Key(rawValue: kCTFontAttributeName as String): font,
            NSAttributedString.Key(rawValue: kCTForegroundColorAttributeName as String):
                CGColor(red: 1, green: 1, blue: 1, alpha: opacity),
            NSAttributedString.Key(rawValue: kCTStrokeColorAttributeName as String):
                CGColor(red: 0, green: 0, blue: 0, alpha: opacity * 0.5),
            NSAttributedString.Key(rawValue: kCTStrokeWidthAttributeName as String): -3.0,
        ]
        let line = CTLineCreateWithAttributedString(
            NSAttributedString(string: text, attributes: attributes)
        )
        var ascent: CGFloat = 0
        var descent: CGFloat = 0
        var leading: CGFloat = 0
        let textWidth = CGFloat(CTLineGetTypographicBounds(line, &ascent, &descent, &leading))
        guard textWidth.isFinite, textWidth > 0 else {
            throw NativeImageProcessingError.invalidOptions
        }

        context.saveGState()
        defer { context.restoreGState() }
        context.textMatrix = .identity

        switch position {
        case .bottomRight:
            let margin = max(4, CGFloat(width) * 0.025)
            context.textPosition = CGPoint(
                x: max(margin, CGFloat(width) - textWidth - margin),
                y: margin + descent
            )
            CTLineDraw(line, context)
        case .centered:
            context.textPosition = CGPoint(
                x: max(0, (CGFloat(width) - textWidth) / 2),
                y: (CGFloat(height) - ascent - descent) / 2 + descent
            )
            CTLineDraw(line, context)
        case .tiled:
            context.translateBy(x: CGFloat(width) / 2, y: CGFloat(height) / 2)
            context.rotate(by: .pi / 6)
            let stepX = max(fontSize * 4, textWidth + fontSize * 3)
            let stepY = max(fontSize * 4, ascent + descent + fontSize * 3)
            let radius = hypot(CGFloat(width), CGFloat(height))
            var y = -radius
            while y <= radius {
                try Task.checkCancellation()
                var x = -radius
                while x <= radius {
                    context.textPosition = CGPoint(x: x, y: y)
                    CTLineDraw(line, context)
                    x += stepX
                }
                y += stepY
            }
        }
    }
}
