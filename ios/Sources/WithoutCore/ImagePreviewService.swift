import Foundation

public enum ImagePreviewService {
    public static func previewFile(
        at url: URL,
        maximumEdge: Int = 1_024
    ) async throws -> NativeImageOutput {
        let worker = Task.detached(priority: .userInitiated) {
            guard (64...2_048).contains(maximumEdge) else {
                throw NativeImageProcessingError.invalidOptions
            }
            let data = try NativeImageProcessingSupport.readBoundedData(at: url)
            let decoded = try NativeImageProcessingSupport.decodeOrientedImage(
                from: data,
                maximumPixelSize: maximumEdge
            )
            return try NativeImageProcessingSupport.encode(decoded.image, format: .png)
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }
}
