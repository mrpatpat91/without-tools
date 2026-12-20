import CoreGraphics
import CoreImage
import Foundation
import ImageIO
import UniformTypeIdentifiers

public enum QRCodeError: Error, LocalizedError, Equatable {
    case emptyPayload
    case payloadTooLong(maximumBytes: Int)
    case invalidWiFiName
    case generationFailed

    public var errorDescription: String? {
        switch self {
        case .emptyPayload: "Enter text for the QR code."
        case let .payloadTooLong(maximumBytes): "The QR payload exceeds the local \(maximumBytes)-byte safety limit."
        case .invalidWiFiName: "Enter a Wi-Fi network name."
        case .generationFailed: "The QR code could not be generated."
        }
    }
}

public enum WiFiSecurity: String, CaseIterable, Sendable, Codable {
    case wpa = "WPA"
    case wep = "WEP"
    case none = "nopass"
}

public enum QRCodeService {
    public static let maximumPayloadBytes = 2_048

    public static func wifiPayload(
        networkName: String,
        password: String,
        security: WiFiSecurity,
        hidden: Bool
    ) throws -> String {
        guard !networkName.isEmpty else { throw QRCodeError.invalidWiFiName }
        let payload = "WIFI:T:\(security.rawValue);S:\(escapeWiFi(networkName));P:\(escapeWiFi(password));H:\(hidden ? "true" : "false");;"
        try validate(payload)
        return payload
    }

    public static func png(payload: String, scale: Int = 12) throws -> Data {
        try validate(payload)
        guard (1...32).contains(scale) else { throw QRCodeError.generationFailed }
        let filter = CIFilter(name: "CIQRCodeGenerator")
        filter?.setValue(Data(payload.utf8), forKey: "inputMessage")
        filter?.setValue("M", forKey: "inputCorrectionLevel")
        guard let output = filter?.outputImage?.transformed(
            by: CGAffineTransform(scaleX: CGFloat(scale), y: CGFloat(scale))
        ) else {
            throw QRCodeError.generationFailed
        }
        let context = CIContext(options: [
            .useSoftwareRenderer: false,
            .cacheIntermediates: false,
        ])
        guard let codeImage = context.createCGImage(output, from: output.extent),
              let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) else {
            throw QRCodeError.generationFailed
        }
        let quietZone = 4 * scale
        let width = codeImage.width + (quietZone * 2)
        let height = codeImage.height + (quietZone * 2)
        guard let bitmap = CGContext(
            data: nil,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: 0,
            space: colorSpace,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else {
            throw QRCodeError.generationFailed
        }
        bitmap.interpolationQuality = .none
        bitmap.setFillColor(CGColor(gray: 1, alpha: 1))
        bitmap.fill(CGRect(x: 0, y: 0, width: width, height: height))
        bitmap.draw(
            codeImage,
            in: CGRect(
                x: quietZone,
                y: quietZone,
                width: codeImage.width,
                height: codeImage.height
            )
        )
        guard let image = bitmap.makeImage() else { throw QRCodeError.generationFailed }
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            data,
            UTType.png.identifier as CFString,
            1,
            nil
        ) else {
            throw QRCodeError.generationFailed
        }
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else { throw QRCodeError.generationFailed }
        return data as Data
    }

    private static func validate(_ payload: String) throws {
        guard !payload.isEmpty else { throw QRCodeError.emptyPayload }
        guard payload.utf8.count <= maximumPayloadBytes else {
            throw QRCodeError.payloadTooLong(maximumBytes: maximumPayloadBytes)
        }
    }

    private static func escapeWiFi(_ value: String) -> String {
        value.reduce(into: "") { result, character in
            if "\\;,\":".contains(character) { result.append("\\") }
            result.append(character)
        }
    }
}
