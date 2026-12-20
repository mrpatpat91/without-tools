import CoreGraphics
import Foundation

public struct ImageRGBColor: Sendable, Equatable, Hashable, Codable {
    public let red: UInt8
    public let green: UInt8
    public let blue: UInt8

    public init(red: UInt8, green: UInt8, blue: UInt8) {
        self.red = red
        self.green = green
        self.blue = blue
    }

    public var hex: String {
        String(format: "#%02X%02X%02X", red, green, blue)
    }
}

public struct ImageHSLColor: Sendable, Equatable {
    public let hue: Double
    public let saturation: Double
    public let lightness: Double

    public init(hue: Double, saturation: Double, lightness: Double) {
        self.hue = hue
        self.saturation = saturation
        self.lightness = lightness
    }
}

public struct NormalizedImagePoint: Sendable, Equatable {
    public let x: Double
    public let y: Double

    public init(x: Double, y: Double) {
        self.x = x
        self.y = y
    }

    public static let center = NormalizedImagePoint(x: 0.5, y: 0.5)
}

public enum ImageColorScheme: String, CaseIterable, Codable, Sendable {
    case complementary
    case analogous
    case triad
    case splitComplementary = "split-complementary"
    case tetradic
    case square
    case monochromatic
}

public struct ImageColorAnalysis: Sendable, Equatable {
    public let width: Int
    public let height: Int
    public let selectedColor: ImageRGBColor
    public let selectedHSL: ImageHSLColor
    public let palette: [ImageRGBColor]
    public let scheme: ImageColorScheme
    public let schemeColors: [ImageRGBColor]

    public init(
        width: Int,
        height: Int,
        selectedColor: ImageRGBColor,
        selectedHSL: ImageHSLColor,
        palette: [ImageRGBColor],
        scheme: ImageColorScheme,
        schemeColors: [ImageRGBColor]
    ) {
        self.width = width
        self.height = height
        self.selectedColor = selectedColor
        self.selectedHSL = selectedHSL
        self.palette = palette
        self.scheme = scheme
        self.schemeColors = schemeColors
    }
}

public enum ImageColorService {
    private static let paletteMaximumEdge = 160

    private struct ColorBucket {
        var count = 0
        var red = 0
        var green = 0
        var blue = 0
    }

    private struct ColorCandidate {
        let color: ImageRGBColor
        let count: Int
    }

    public static func analyzeFile(
        at url: URL,
        selectedPoint: NormalizedImagePoint = .center,
        scheme: ImageColorScheme = .complementary,
        maximumPaletteColors: Int = 5
    ) async throws -> ImageColorAnalysis {
        let worker = Task.detached(priority: .userInitiated) {
            let data = try NativeImageProcessingSupport.readBoundedData(at: url)
            return try analyze(
                data: data,
                selectedPoint: selectedPoint,
                scheme: scheme,
                maximumPaletteColors: maximumPaletteColors
            )
        }
        return try await withTaskCancellationHandler {
            try await worker.value
        } onCancel: {
            worker.cancel()
        }
    }

    public static func analyze(
        data: Data,
        selectedPoint: NormalizedImagePoint = .center,
        scheme: ImageColorScheme = .complementary,
        maximumPaletteColors: Int = 5
    ) throws -> ImageColorAnalysis {
        guard selectedPoint.x.isFinite,
              selectedPoint.y.isFinite,
              (0...1).contains(selectedPoint.x),
              (0...1).contains(selectedPoint.y),
              (1...12).contains(maximumPaletteColors) else {
            throw NativeImageProcessingError.invalidOptions
        }
        let decoded = try NativeImageProcessingSupport.decodeOrientedImage(
            from: data,
            requireFullResolution: true
        )
        let selected = try sample(decoded.image, at: selectedPoint)
        let palette = try palette(from: decoded.image, maximumColors: maximumPaletteColors)
        let hsl = rgbToHSL(selected)
        return ImageColorAnalysis(
            width: decoded.image.width,
            height: decoded.image.height,
            selectedColor: selected,
            selectedHSL: hsl,
            palette: palette,
            scheme: scheme,
            schemeColors: colors(for: selected, scheme: scheme)
        )
    }

    public static func colors(
        for base: ImageRGBColor,
        scheme: ImageColorScheme
    ) -> [ImageRGBColor] {
        let hsl = rgbToHSL(base)
        if scheme == .monochromatic {
            let levels: [Double]
            if hsl.lightness < 0.35 {
                levels = [hsl.lightness, hsl.lightness + 0.2, hsl.lightness + 0.4, hsl.lightness + 0.6]
            } else if hsl.lightness > 0.65 {
                levels = [hsl.lightness, hsl.lightness - 0.2, hsl.lightness - 0.4, hsl.lightness - 0.6]
            } else {
                levels = [hsl.lightness, hsl.lightness - 0.24, hsl.lightness + 0.2, hsl.lightness + 0.38]
            }
            return levels.enumerated().map { index, lightness in
                index == 0 ? base : hslToRGB(ImageHSLColor(
                    hue: hsl.hue,
                    saturation: hsl.saturation,
                    lightness: clampedUnit(lightness)
                ))
            }
        }

        let offsets: [Double]
        switch scheme {
        case .complementary: offsets = [0, 180]
        case .analogous: offsets = [0, -30, 30]
        case .triad: offsets = [0, 120, 240]
        case .splitComplementary: offsets = [0, 150, 210]
        case .tetradic: offsets = [0, 60, 180, 240]
        case .square: offsets = [0, 90, 180, 270]
        case .monochromatic: offsets = []
        }
        return offsets.enumerated().map { index, offset in
            index == 0 ? base : hslToRGB(ImageHSLColor(
                hue: normalizedHue(hsl.hue + offset),
                saturation: hsl.saturation,
                lightness: hsl.lightness
            ))
        }
    }

    public static func rgbToHSL(_ color: ImageRGBColor) -> ImageHSLColor {
        let red = Double(color.red) / 255
        let green = Double(color.green) / 255
        let blue = Double(color.blue) / 255
        let maximum = max(red, green, blue)
        let minimum = min(red, green, blue)
        let delta = maximum - minimum
        let lightness = (maximum + minimum) / 2
        guard delta != 0 else {
            return ImageHSLColor(hue: 0, saturation: 0, lightness: lightness)
        }

        let hue: Double
        if maximum == red {
            hue = 60 * ((green - blue) / delta).truncatingRemainder(dividingBy: 6)
        } else if maximum == green {
            hue = 60 * ((blue - red) / delta + 2)
        } else {
            hue = 60 * ((red - green) / delta + 4)
        }
        let denominator = 1 - abs(2 * lightness - 1)
        let saturation = denominator == 0 ? 0 : delta / denominator
        return ImageHSLColor(
            hue: normalizedHue(hue),
            saturation: clampedUnit(saturation),
            lightness: clampedUnit(lightness)
        )
    }

    public static func hslToRGB(_ color: ImageHSLColor) -> ImageRGBColor {
        let hue = normalizedHue(color.hue)
        let saturation = clampedUnit(color.saturation)
        let lightness = clampedUnit(color.lightness)
        let chroma = (1 - abs(2 * lightness - 1)) * saturation
        let segment = hue / 60
        let secondary = chroma * (1 - abs(segment.truncatingRemainder(dividingBy: 2) - 1))
        let components: (Double, Double, Double)
        switch segment {
        case 0..<1: components = (chroma, secondary, 0)
        case 1..<2: components = (secondary, chroma, 0)
        case 2..<3: components = (0, chroma, secondary)
        case 3..<4: components = (0, secondary, chroma)
        case 4..<5: components = (secondary, 0, chroma)
        default: components = (chroma, 0, secondary)
        }
        let match = lightness - chroma / 2
        return ImageRGBColor(
            red: channel((components.0 + match) * 255),
            green: channel((components.1 + match) * 255),
            blue: channel((components.2 + match) * 255)
        )
    }

    private static func sample(
        _ image: CGImage,
        at point: NormalizedImagePoint
    ) throws -> ImageRGBColor {
        let x = min(image.width - 1, max(0, Int((point.x * Double(image.width)).rounded(.down))))
        let y = min(image.height - 1, max(0, Int((point.y * Double(image.height)).rounded(.down))))
        guard let cropped = image.cropping(to: CGRect(x: x, y: y, width: 1, height: 1)) else {
            throw NativeImageProcessingError.unsupportedImage
        }
        var pixel = [UInt8](repeating: 0, count: 4)
        let rendered = pixel.withUnsafeMutableBytes { bytes -> Bool in
            guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
                  let context = CGContext(
                    data: bytes.baseAddress,
                    width: 1,
                    height: 1,
                    bitsPerComponent: 8,
                    bytesPerRow: 4,
                    space: colorSpace,
                    bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue
                        | CGImageAlphaInfo.premultipliedLast.rawValue
                  ) else {
                return false
            }
            context.draw(cropped, in: CGRect(x: 0, y: 0, width: 1, height: 1))
            return true
        }
        guard rendered else { throw NativeImageProcessingError.allocationFailed }
        return visibleColor(red: pixel[0], green: pixel[1], blue: pixel[2], alpha: pixel[3])
    }

    private static func palette(
        from image: CGImage,
        maximumColors: Int
    ) throws -> [ImageRGBColor] {
        let scale = min(1, Double(paletteMaximumEdge) / Double(max(image.width, image.height)))
        let width = max(1, Int((Double(image.width) * scale).rounded()))
        let height = max(1, Int((Double(image.height) * scale).rounded()))
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        let rendered = pixels.withUnsafeMutableBytes { bytes -> Bool in
            guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
                  let context = CGContext(
                    data: bytes.baseAddress,
                    width: width,
                    height: height,
                    bitsPerComponent: 8,
                    bytesPerRow: width * 4,
                    space: colorSpace,
                    bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue
                        | CGImageAlphaInfo.premultipliedLast.rawValue
                  ) else {
                return false
            }
            context.interpolationQuality = .high
            context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
            return true
        }
        guard rendered else { throw NativeImageProcessingError.allocationFailed }

        var buckets: [Int: ColorBucket] = [:]
        for offset in stride(from: 0, to: pixels.count, by: 4) {
            if offset % 16_384 == 0 { try Task.checkCancellation() }
            let alpha = pixels[offset + 3]
            guard alpha >= 16 else { continue }
            let color = visibleColor(
                red: pixels[offset],
                green: pixels[offset + 1],
                blue: pixels[offset + 2],
                alpha: alpha
            )
            let key = (Int(color.red) >> 4) << 8
                | (Int(color.green) >> 4) << 4
                | (Int(color.blue) >> 4)
            var bucket = buckets[key, default: ColorBucket()]
            bucket.count += 1
            bucket.red += Int(color.red)
            bucket.green += Int(color.green)
            bucket.blue += Int(color.blue)
            buckets[key] = bucket
        }

        var candidates: [ColorCandidate] = []
        candidates.reserveCapacity(buckets.count)
        for bucket in buckets.values {
            let redAverage = Double(bucket.red) / Double(bucket.count)
            let greenAverage = Double(bucket.green) / Double(bucket.count)
            let blueAverage = Double(bucket.blue) / Double(bucket.count)
            let color = ImageRGBColor(
                red: UInt8(redAverage.rounded()),
                green: UInt8(greenAverage.rounded()),
                blue: UInt8(blueAverage.rounded())
            )
            candidates.append(ColorCandidate(color: color, count: bucket.count))
        }
        candidates.sort { left, right in
            if left.count == right.count { return left.color.hex < right.color.hex }
            return left.count > right.count
        }

        var result: [ImageRGBColor] = []
        for candidate in candidates {
            if result.allSatisfy({ distance($0, candidate.color) >= 60 }) {
                result.append(candidate.color)
            }
            if result.count == maximumColors { break }
        }
        return result
    }

    private static func visibleColor(
        red: UInt8,
        green: UInt8,
        blue: UInt8,
        alpha: UInt8
    ) -> ImageRGBColor {
        let background = 255 - Int(alpha)
        return ImageRGBColor(
            red: UInt8(min(255, Int(red) + background)),
            green: UInt8(min(255, Int(green) + background)),
            blue: UInt8(min(255, Int(blue) + background))
        )
    }

    private static func distance(_ first: ImageRGBColor, _ second: ImageRGBColor) -> Double {
        let red = Double(Int(first.red) - Int(second.red))
        let green = Double(Int(first.green) - Int(second.green))
        let blue = Double(Int(first.blue) - Int(second.blue))
        return sqrt(red * red + green * green + blue * blue)
    }

    private static func channel(_ value: Double) -> UInt8 {
        UInt8(max(0, min(255, Int(value.rounded()))))
    }

    private static func normalizedHue(_ value: Double) -> Double {
        guard value.isFinite else { return 0 }
        let remainder = value.truncatingRemainder(dividingBy: 360)
        return remainder < 0 ? remainder + 360 : remainder
    }

    private static func clampedUnit(_ value: Double) -> Double {
        guard value.isFinite else { return 0 }
        return max(0, min(1, value))
    }
}
