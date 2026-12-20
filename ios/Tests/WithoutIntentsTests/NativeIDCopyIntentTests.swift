import AppIntents
import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
@testable import WithoutIntents
@testable import WithoutCore

struct NativeIDCopyIntentTests {
    @Test
    func mapsTypedSafetyAndFormatFailuresWithoutBroadFallbacks() {
        #expect(CreateIDCopyPDFIntent.authenticationPolicy == .requiresAuthentication)
        #expect(NativeIDCopyIntentError.map(NativeIDCopyError.inputTooLarge(maximumBytes: 1)) == .invalidInput)
        #expect(NativeIDCopyIntentError.map(NativeIDCopyError.sourcePixelLimitExceeded(maximumPixels: 1)) == .invalidInput)
        #expect(NativeIDCopyIntentError.map(NativeIDCopyError.unsupportedImage) == .unsupportedImage)
        #expect(NativeIDCopyIntentError.map(NativeIDCopyError.outputFailed) == .processingFailed)
    }

    @Test
    func returnsACompleteTypedOnePagePDF() async throws {
        let source = FileManager.default.temporaryDirectory
            .appendingPathComponent("without-id-copy-intent-\(UUID().uuidString).png")
        try makePNG().write(to: source, options: .atomic)
        defer { try? FileManager.default.removeItem(at: source) }

        let intent = CreateIDCopyPDFIntent()
        intent.front = IntentFile(fileURL: source, filename: "front.png", type: .png)
        let response = try await intent.perform()
        let output = try #require(response.value)
        #expect(output.type == .pdf)
        #expect(output.filename == "id-copy.pdf")
        #expect(output.data.starts(with: Array("%PDF-".utf8)))
        if let outputURL = output.fileURL { NativeIDCopyService.removeOutput(containing: outputURL) }
    }

    private func makePNG() throws -> Data {
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil,
                width: 120,
                height: 80,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: colorSpace,
                bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue
              ),
              let image = context.makeImage() else {
            throw CocoaError(.coderInvalidValue)
        }
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(output, UTType.png.identifier as CFString, 1, nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else { throw CocoaError(.fileWriteUnknown) }
        return output as Data
    }
}
