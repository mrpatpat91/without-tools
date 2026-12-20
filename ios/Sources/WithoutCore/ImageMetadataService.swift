import Foundation
import ImageIO

public struct ImageGPSCoordinate: Sendable, Equatable {
    public let latitude: Double
    public let longitude: Double
    public let altitudeMeters: Double?

    public init(latitude: Double, longitude: Double, altitudeMeters: Double? = nil) {
        self.latitude = latitude
        self.longitude = longitude
        self.altitudeMeters = altitudeMeters
    }
}

public struct ImageMetadataSummary: Sendable, Equatable {
    public let hasMetadata: Bool
    public let width: Int
    public let height: Int
    public let typeIdentifier: String?
    public let captured: String?
    public let modified: String?
    public let camera: String?
    public let lens: String?
    public let aperture: String?
    public let exposure: String?
    public let iso: String?
    public let focalLength: String?
    public let software: String?
    public let author: String?
    public let copyright: String?
    public let location: ImageGPSCoordinate?

    public init(
        hasMetadata: Bool,
        width: Int,
        height: Int,
        typeIdentifier: String?,
        captured: String?,
        modified: String?,
        camera: String?,
        lens: String?,
        aperture: String?,
        exposure: String?,
        iso: String?,
        focalLength: String?,
        software: String?,
        author: String?,
        copyright: String?,
        location: ImageGPSCoordinate?
    ) {
        self.hasMetadata = hasMetadata
        self.width = width
        self.height = height
        self.typeIdentifier = typeIdentifier
        self.captured = captured
        self.modified = modified
        self.camera = camera
        self.lens = lens
        self.aperture = aperture
        self.exposure = exposure
        self.iso = iso
        self.focalLength = focalLength
        self.software = software
        self.author = author
        self.copyright = copyright
        self.location = location
    }
}

public enum ImageMetadataService {
    public static func readFile(at url: URL) async throws -> ImageMetadataSummary {
        let worker = Task.detached(priority: .userInitiated) {
            let data = try NativeImageProcessingSupport.readBoundedData(at: url)
            return try read(data: data)
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    public static func read(data: Data) throws -> ImageMetadataSummary {
        let source = try NativeImageProcessingSupport.makeSource(from: data)
        let info = try NativeImageProcessingSupport.sourceInfo(for: source)
        guard let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] else {
            throw NativeImageProcessingError.unsupportedImage
        }
        try Task.checkCancellation()

        let exif = dictionary(properties[kCGImagePropertyExifDictionary])
        let tiff = dictionary(properties[kCGImagePropertyTIFFDictionary])
        let gps = dictionary(properties[kCGImagePropertyGPSDictionary])
        let iptc = dictionary(properties[kCGImagePropertyIPTCDictionary])
        let png = dictionary(properties[kCGImagePropertyPNGDictionary])
        let make = cleanText(tiff?[kCGImagePropertyTIFFMake])
        let model = cleanText(tiff?[kCGImagePropertyTIFFModel])

        return ImageMetadataSummary(
            hasMetadata: [exif, tiff, gps, iptc, png].contains { !($0?.isEmpty ?? true) },
            width: info.width,
            height: info.height,
            typeIdentifier: info.typeIdentifier,
            captured: cleanText(exif?[kCGImagePropertyExifDateTimeOriginal])
                ?? cleanText(exif?[kCGImagePropertyExifDateTimeDigitized]),
            modified: cleanText(tiff?[kCGImagePropertyTIFFDateTime]),
            camera: joined(make, model),
            lens: cleanText(exif?[kCGImagePropertyExifLensModel]),
            aperture: formattedNumber(exif?[kCGImagePropertyExifFNumber], prefix: "f/"),
            exposure: exposureText(exif?[kCGImagePropertyExifExposureTime]),
            iso: cleanText(exif?[kCGImagePropertyExifISOSpeedRatings]),
            focalLength: formattedNumber(exif?[kCGImagePropertyExifFocalLength], suffix: " mm"),
            software: cleanText(tiff?[kCGImagePropertyTIFFSoftware]),
            author: cleanText(tiff?[kCGImagePropertyTIFFArtist]),
            copyright: cleanText(tiff?[kCGImagePropertyTIFFCopyright]),
            location: gpsCoordinate(gps)
        )
    }

    private static func dictionary(_ value: Any?) -> [CFString: Any]? {
        value as? [CFString: Any]
    }

    private static func cleanText(_ value: Any?) -> String? {
        let raw: String?
        switch value {
        case let string as String:
            raw = string
        case let number as NSNumber:
            raw = number.stringValue
        case let values as [Any]:
            let parts = values.prefix(32).compactMap(cleanText)
            raw = parts.isEmpty ? nil : parts.joined(separator: ", ")
        default:
            raw = nil
        }
        guard let raw else { return nil }
        let filtered = raw.unicodeScalars.map { scalar -> Character in
            let value = scalar.value
            let unsafe = value < 0x20
                || (0x7F...0x9F).contains(value)
                || (0x202A...0x202E).contains(value)
                || (0x2066...0x2069).contains(value)
            return unsafe ? " " : Character(String(scalar))
        }
        let normalized = String(filtered)
            .split(whereSeparator: \Character.isWhitespace)
            .joined(separator: " ")
        guard !normalized.isEmpty else { return nil }
        return String(normalized.prefix(512))
    }

    private static func finiteNumber(_ value: Any?) -> Double? {
        let number: Double?
        switch value {
        case let value as NSNumber: number = value.doubleValue
        case let value as String: number = Double(value)
        default: number = nil
        }
        guard let number, number.isFinite else { return nil }
        return number
    }

    private static func formattedNumber(
        _ value: Any?,
        prefix: String = "",
        suffix: String = ""
    ) -> String? {
        guard let number = finiteNumber(value) else { return nil }
        return "\(prefix)\(format(number))\(suffix)"
    }

    private static func exposureText(_ value: Any?) -> String? {
        guard let seconds = finiteNumber(value), seconds > 0 else { return nil }
        if seconds < 1 {
            return "1/\(max(1, Int((1 / seconds).rounded()))) s"
        }
        return "\(format(seconds)) s"
    }

    private static func format(_ value: Double) -> String {
        if value.rounded() == value { return String(Int(value)) }
        return String(Double((value * 10_000).rounded()) / 10_000)
    }

    private static func joined(_ values: String?...) -> String? {
        var result: [String] = []
        for value in values.compactMap({ $0 }) where !result.contains(value) {
            result.append(value)
        }
        return result.isEmpty ? nil : result.joined(separator: " ")
    }

    private static func gpsCoordinate(_ gps: [CFString: Any]?) -> ImageGPSCoordinate? {
        guard let gps,
              var latitude = finiteNumber(gps[kCGImagePropertyGPSLatitude]),
              var longitude = finiteNumber(gps[kCGImagePropertyGPSLongitude]),
              (-90...90).contains(latitude),
              (-180...180).contains(longitude) else {
            return nil
        }
        let latitudeRef = cleanText(gps[kCGImagePropertyGPSLatitudeRef])?.uppercased()
        let longitudeRef = cleanText(gps[kCGImagePropertyGPSLongitudeRef])?.uppercased()
        if latitudeRef == "S" { latitude = -abs(latitude) }
        if latitudeRef == "N" { latitude = abs(latitude) }
        if longitudeRef == "W" { longitude = -abs(longitude) }
        if longitudeRef == "E" { longitude = abs(longitude) }
        var altitude = finiteNumber(gps[kCGImagePropertyGPSAltitude])
        if (gps[kCGImagePropertyGPSAltitudeRef] as? NSNumber)?.intValue == 1,
           let value = altitude {
            altitude = -abs(value)
        }
        return ImageGPSCoordinate(
            latitude: latitude,
            longitude: longitude,
            altitudeMeters: altitude
        )
    }
}
