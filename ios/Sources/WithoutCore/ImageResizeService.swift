import CoreGraphics
import Foundation

public enum ImageResizeMode: String, CaseIterable, Codable, Sendable {
    case pixels
    case percent
}

public enum ImageResizeEditedAxis: String, CaseIterable, Codable, Sendable {
    case width
    case height
}

public struct ImageResizeRequest: Sendable, Equatable {
    public let mode: ImageResizeMode
    public let width: Double
    public let height: Double
    public let lockAspectRatio: Bool
    public let editedAxis: ImageResizeEditedAxis
    public let format: NativeImageOutputFormat
    public let jpegQuality: Double

    public init(
        mode: ImageResizeMode,
        width: Double,
        height: Double,
        lockAspectRatio: Bool = true,
        editedAxis: ImageResizeEditedAxis = .width,
        format: NativeImageOutputFormat = .jpeg,
        jpegQuality: Double = 0.92
    ) {
        self.mode = mode
        self.width = width
        self.height = height
        self.lockAspectRatio = lockAspectRatio
        self.editedAxis = editedAxis
        self.format = format
        self.jpegQuality = jpegQuality
    }
}

public struct ImageResizeCalculation: Sendable, Equatable {
    public let width: Int
    public let height: Int
    public let normalizedWidthValue: Double
    public let normalizedHeightValue: Double

    public init(
        width: Int,
        height: Int,
        normalizedWidthValue: Double,
        normalizedHeightValue: Double
    ) {
        self.width = width
        self.height = height
        self.normalizedWidthValue = normalizedWidthValue
        self.normalizedHeightValue = normalizedHeightValue
    }
}

public enum ImageResizeService {
    public static func resizeFile(
        at url: URL,
        request: ImageResizeRequest
    ) async throws -> NativeImageOutput {
        let worker = Task.detached(priority: .userInitiated) {
            let data = try NativeImageProcessingSupport.readBoundedData(at: url)
            return try resize(data: data, request: request)
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    public static func resize(
        data: Data,
        request: ImageResizeRequest
    ) throws -> NativeImageOutput {
        guard request.jpegQuality.isFinite, (0...1).contains(request.jpegQuality) else {
            throw NativeImageProcessingError.invalidOptions
        }
        let source = try NativeImageProcessingSupport.makeSource(from: data)
        let info = try NativeImageProcessingSupport.sourceInfo(for: source)
        let calculation = try calculate(
            sourceWidth: info.width,
            sourceHeight: info.height,
            request: request
        )
        try NativeImageProcessingSupport.validateOutputDimensions(
            width: calculation.width,
            height: calculation.height
        )

        let decoded = try NativeImageProcessingSupport.decodeOrientedImage(
            from: data,
            maximumPixelSize: max(calculation.width, calculation.height)
        )
        let rendered = try NativeImageProcessingSupport.renderedImage(
            source: decoded.image,
            width: calculation.width,
            height: calculation.height,
            opaque: request.format == .jpeg
        )
        return try NativeImageProcessingSupport.encode(
            rendered,
            format: request.format,
            jpegQuality: request.jpegQuality
        )
    }

    public static func calculate(
        sourceWidth: Int,
        sourceHeight: Int,
        request: ImageResizeRequest
    ) throws -> ImageResizeCalculation {
        guard sourceWidth > 0,
              sourceHeight > 0,
              request.width.isFinite,
              request.height.isFinite,
              request.width > 0,
              request.height > 0 else {
            throw NativeImageProcessingError.invalidOptions
        }

        switch request.mode {
        case .pixels:
            var width = try positiveInteger(request.width)
            var height = try positiveInteger(request.height)
            if request.lockAspectRatio {
                switch request.editedAxis {
                case .width:
                    height = try positiveInteger(
                        Double(width) * Double(sourceHeight) / Double(sourceWidth)
                    )
                case .height:
                    width = try positiveInteger(
                        Double(height) * Double(sourceWidth) / Double(sourceHeight)
                    )
                }
            }
            return ImageResizeCalculation(
                width: width,
                height: height,
                normalizedWidthValue: Double(width),
                normalizedHeightValue: Double(height)
            )

        case .percent:
            var widthPercent = request.width
            var heightPercent = request.height
            if request.lockAspectRatio {
                switch request.editedAxis {
                case .width: heightPercent = widthPercent
                case .height: widthPercent = heightPercent
                }
            }
            return ImageResizeCalculation(
                width: try positiveInteger(Double(sourceWidth) * widthPercent / 100),
                height: try positiveInteger(Double(sourceHeight) * heightPercent / 100),
                normalizedWidthValue: widthPercent,
                normalizedHeightValue: heightPercent
            )
        }
    }

    private static func positiveInteger(_ value: Double) throws -> Int {
        guard value.isFinite, value > 0, value <= Double(Int.max) else {
            throw NativeImageProcessingError.invalidOptions
        }
        return max(1, Int(value.rounded()))
    }
}
