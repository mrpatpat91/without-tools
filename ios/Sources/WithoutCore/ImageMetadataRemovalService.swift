import CoreGraphics
import Foundation

public enum ImageMetadataRemovalService {
    public static func removeMetadataFromFile(
        at url: URL,
        jpegQuality: Double = 0.92
    ) async throws -> NativeImageOutput {
        let worker = Task.detached(priority: .userInitiated) {
            let data = try NativeImageProcessingSupport.readBoundedData(at: url)
            return try removeMetadata(data: data, jpegQuality: jpegQuality)
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    public static func removeMetadata(
        data: Data,
        jpegQuality: Double = 0.92
    ) throws -> NativeImageOutput {
        guard jpegQuality.isFinite, (0...1).contains(jpegQuality) else {
            throw NativeImageProcessingError.invalidOptions
        }
        let decoded = try NativeImageProcessingSupport.decodeOrientedImage(
            from: data,
            requireFullResolution: true
        )
        let rendered = try NativeImageProcessingSupport.renderedImage(
            source: decoded.image,
            width: decoded.image.width,
            height: decoded.image.height,
            opaque: true
        )
        return try NativeImageProcessingSupport.encode(
            rendered,
            format: .jpeg,
            jpegQuality: jpegQuality
        )
    }
}
