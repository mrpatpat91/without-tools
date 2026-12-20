import CoreGraphics
import Foundation

public enum ImageCollageLayoutMode: String, CaseIterable, Codable, Sendable {
    case sideBySide = "side-by-side"
    case stacked
    case contactSheet = "contact-sheet"
}

public struct ImageCollageOptions: Sendable, Equatable {
    public let layout: ImageCollageLayoutMode
    public let format: NativeImageOutputFormat
    public let gap: Int
    public let jpegQuality: Double

    public init(
        layout: ImageCollageLayoutMode,
        format: NativeImageOutputFormat = .jpeg,
        gap: Int = 24,
        jpegQuality: Double = 0.92
    ) {
        self.layout = layout
        self.format = format
        self.gap = gap
        self.jpegQuality = jpegQuality
    }
}

public struct ImageCollagePlacement: Sendable, Equatable {
    public let sourceIndex: Int
    public let x: Int
    public let y: Int
    public let width: Int
    public let height: Int

    public init(sourceIndex: Int, x: Int, y: Int, width: Int, height: Int) {
        self.sourceIndex = sourceIndex
        self.x = x
        self.y = y
        self.width = width
        self.height = height
    }
}

public struct ImageCollageLayout: Sendable, Equatable {
    public let width: Int
    public let height: Int
    public let columns: Int
    public let rows: Int
    public let scale: Double
    public let wasDownscaled: Bool
    public let placements: [ImageCollagePlacement]

    public init(
        width: Int,
        height: Int,
        columns: Int,
        rows: Int,
        scale: Double,
        wasDownscaled: Bool,
        placements: [ImageCollagePlacement]
    ) {
        self.width = width
        self.height = height
        self.columns = columns
        self.rows = rows
        self.scale = scale
        self.wasDownscaled = wasDownscaled
        self.placements = placements
    }
}

public struct ImageCollageResult: Sendable, Equatable {
    public let output: NativeImageOutput
    public let layout: ImageCollageLayout

    public init(output: NativeImageOutput, layout: ImageCollageLayout) {
        self.output = output
        self.layout = layout
    }
}

public enum ImageCollageService {
    private struct Size: Sendable {
        let width: Int
        let height: Int
    }

    private struct UnscaledLayout {
        let width: Int
        let height: Int
        let columns: Int
        let rows: Int
        let placements: [ImageCollagePlacement]
    }

    public static func combineFiles(
        at urls: [URL],
        options: ImageCollageOptions
    ) async throws -> ImageCollageResult {
        let worker = Task.detached(priority: .userInitiated) {
            try validateCount(urls.count)
            try validateOptions(options)
            var totalBytes: UInt64 = 0
            var sizes: [Size] = []
            sizes.reserveCapacity(urls.count)
            for url in urls {
                try Task.checkCancellation()
                let data = try NativeImageProcessingSupport.readBoundedData(at: url)
                try addToBatchTotal(data.count, total: &totalBytes)
                let source = try NativeImageProcessingSupport.makeSource(from: data)
                let info = try NativeImageProcessingSupport.sourceInfo(for: source)
                sizes.append(Size(width: info.width, height: info.height))
            }
            return try render(sizes: sizes, options: options) { index in
                try NativeImageProcessingSupport.readBoundedData(at: urls[index])
            }
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    public static func combine(
        data: [Data],
        options: ImageCollageOptions
    ) throws -> ImageCollageResult {
        try validateCount(data.count)
        try validateOptions(options)
        var totalBytes: UInt64 = 0
        var sizes: [Size] = []
        sizes.reserveCapacity(data.count)
        for item in data {
            try NativeImageProcessingSupport.validateInputData(item)
            try addToBatchTotal(item.count, total: &totalBytes)
            let source = try NativeImageProcessingSupport.makeSource(from: item)
            let info = try NativeImageProcessingSupport.sourceInfo(for: source)
            sizes.append(Size(width: info.width, height: info.height))
        }
        return try render(sizes: sizes, options: options) { data[$0] }
    }

    public static func calculateLayout(
        sourceDimensions: [(width: Int, height: Int)],
        mode: ImageCollageLayoutMode,
        gap: Int = 24
    ) throws -> ImageCollageLayout {
        try validateCount(sourceDimensions.count)
        guard (1...512).contains(gap),
              sourceDimensions.allSatisfy({ $0.width > 0 && $0.height > 0 }) else {
            throw NativeImageProcessingError.invalidOptions
        }
        let sizes = sourceDimensions.map { Size(width: $0.width, height: $0.height) }
        let original = buildLayout(sizes: sizes, mode: mode, gap: gap)
        let originalPixels = Double(original.width) * Double(original.height)
        var scale = min(
            1,
            Double(NativeImageSafetyLimits.maximumOutputEdge) / Double(original.width),
            Double(NativeImageSafetyLimits.maximumOutputEdge) / Double(original.height),
            sqrt(Double(NativeImageSafetyLimits.maximumOutputPixelCount) / originalPixels)
        )
        guard scale.isFinite, scale > 0 else {
            throw NativeImageProcessingError.outputPixelLimitExceeded(
                maximumPixels: NativeImageSafetyLimits.maximumOutputPixelCount,
                maximumEdge: NativeImageSafetyLimits.maximumOutputEdge
            )
        }

        var previousKey = ""
        for _ in 0..<20 {
            let scaledSizes = sizes.map {
                Size(
                    width: max(1, Int((Double($0.width) * scale).rounded(.down))),
                    height: max(1, Int((Double($0.height) * scale).rounded(.down)))
                )
            }
            let scaledGap = max(1, Int((Double(gap) * scale).rounded(.down)))
            let candidate = buildLayout(sizes: scaledSizes, mode: mode, gap: scaledGap)
            if candidate.width <= NativeImageSafetyLimits.maximumOutputEdge,
               candidate.height <= NativeImageSafetyLimits.maximumOutputEdge,
               NativeImageProcessingSupport.pixelCount(
                width: candidate.width,
                height: candidate.height
               ) <= NativeImageSafetyLimits.maximumOutputPixelCount {
                return ImageCollageLayout(
                    width: candidate.width,
                    height: candidate.height,
                    columns: candidate.columns,
                    rows: candidate.rows,
                    scale: scale,
                    wasDownscaled: scale < 1 - 1e-10,
                    placements: candidate.placements
                )
            }

            let key = "\(candidate.width):\(candidate.height):\(scaledGap)"
            if key == previousKey { break }
            previousKey = key
            let correction = min(
                Double(NativeImageSafetyLimits.maximumOutputEdge) / Double(candidate.width),
                Double(NativeImageSafetyLimits.maximumOutputEdge) / Double(candidate.height),
                sqrt(
                    Double(NativeImageSafetyLimits.maximumOutputPixelCount)
                        / Double(candidate.width * candidate.height)
                )
            )
            scale *= correction * (1 - 1e-12)
        }
        throw NativeImageProcessingError.outputPixelLimitExceeded(
            maximumPixels: NativeImageSafetyLimits.maximumOutputPixelCount,
            maximumEdge: NativeImageSafetyLimits.maximumOutputEdge
        )
    }

    private static func render(
        sizes: [Size],
        options: ImageCollageOptions,
        loader: (Int) throws -> Data
    ) throws -> ImageCollageResult {
        let layout = try calculateLayout(
            sourceDimensions: sizes.map { ($0.width, $0.height) },
            mode: options.layout,
            gap: options.gap
        )
        // A white background matches the web tool and avoids ambiguous transparent gaps.
        let context = try NativeImageProcessingSupport.makeCanvas(
            width: layout.width,
            height: layout.height,
            opaque: true
        )
        for placement in layout.placements {
            try Task.checkCancellation()
            let data = try loader(placement.sourceIndex)
            let decoded = try NativeImageProcessingSupport.decodeOrientedImage(
                from: data,
                maximumPixelSize: max(placement.width, placement.height)
            )
            let bottomOriginY = layout.height - placement.y - placement.height
            NativeImageProcessingSupport.draw(
                decoded.image,
                in: context,
                destination: CGRect(
                    x: placement.x,
                    y: bottomOriginY,
                    width: placement.width,
                    height: placement.height
                )
            )
        }
        guard let image = context.makeImage() else {
            throw NativeImageProcessingError.allocationFailed
        }
        let output = try NativeImageProcessingSupport.encode(
            image,
            format: options.format,
            jpegQuality: options.jpegQuality
        )
        return ImageCollageResult(output: output, layout: layout)
    }

    private static func buildLayout(
        sizes: [Size],
        mode: ImageCollageLayoutMode,
        gap: Int
    ) -> UnscaledLayout {
        let maximumWidth = sizes.map(\.width).max() ?? 1
        let maximumHeight = sizes.map(\.height).max() ?? 1

        switch mode {
        case .sideBySide:
            var cursor = gap
            var placements: [ImageCollagePlacement] = []
            for (index, size) in sizes.enumerated() {
                placements.append(ImageCollagePlacement(
                    sourceIndex: index,
                    x: cursor,
                    y: gap + (maximumHeight - size.height) / 2,
                    width: size.width,
                    height: size.height
                ))
                cursor += size.width + gap
            }
            return UnscaledLayout(
                width: cursor,
                height: maximumHeight + gap * 2,
                columns: sizes.count,
                rows: 1,
                placements: placements
            )

        case .stacked:
            var cursor = gap
            var placements: [ImageCollagePlacement] = []
            for (index, size) in sizes.enumerated() {
                placements.append(ImageCollagePlacement(
                    sourceIndex: index,
                    x: gap + (maximumWidth - size.width) / 2,
                    y: cursor,
                    width: size.width,
                    height: size.height
                ))
                cursor += size.height + gap
            }
            return UnscaledLayout(
                width: maximumWidth + gap * 2,
                height: cursor,
                columns: 1,
                rows: sizes.count,
                placements: placements
            )

        case .contactSheet:
            let columns = Int(ceil(sqrt(Double(sizes.count))))
            let rows = Int(ceil(Double(sizes.count) / Double(columns)))
            let placements = sizes.enumerated().map { index, size in
                let column = index % columns
                let row = index / columns
                return ImageCollagePlacement(
                    sourceIndex: index,
                    x: gap + column * (maximumWidth + gap) + (maximumWidth - size.width) / 2,
                    y: gap + row * (maximumHeight + gap) + (maximumHeight - size.height) / 2,
                    width: size.width,
                    height: size.height
                )
            }
            return UnscaledLayout(
                width: gap + columns * (maximumWidth + gap),
                height: gap + rows * (maximumHeight + gap),
                columns: columns,
                rows: rows,
                placements: placements
            )
        }
    }

    private static func validateCount(_ count: Int) throws {
        guard count >= 2 else {
            throw NativeImageProcessingError.tooFewImages(minimum: 2)
        }
        guard count <= NativeImageSafetyLimits.maximumBatchFiles else {
            throw NativeImageProcessingError.tooManyImages(
                maximum: NativeImageSafetyLimits.maximumBatchFiles
            )
        }
    }

    private static func validateOptions(_ options: ImageCollageOptions) throws {
        guard (1...512).contains(options.gap),
              options.jpegQuality.isFinite,
              (0...1).contains(options.jpegQuality) else {
            throw NativeImageProcessingError.invalidOptions
        }
    }

    private static func addToBatchTotal(_ count: Int, total: inout UInt64) throws {
        let value = UInt64(count)
        guard value <= NativeImageSafetyLimits.maximumBatchInputBytes - total else {
            throw NativeImageProcessingError.totalInputTooLarge(
                maximumBytes: NativeImageSafetyLimits.maximumBatchInputBytes
            )
        }
        total += value
    }
}
