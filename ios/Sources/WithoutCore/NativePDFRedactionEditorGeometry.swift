import CoreGraphics
import Foundation

/// The eight crop-style handles around a selected redaction rectangle.
public enum NativePDFRedactionResizeHandle: String, CaseIterable, Sendable {
    case topLeft
    case top
    case topRight
    case right
    case bottomRight
    case bottom
    case bottomLeft
    case left
}

/// Pure geometry shared by the SwiftUI redaction editor and its tests.
///
/// All rectangles use the redaction service's upright, visible CropBox coordinate
/// system: top-left origin and normalized values in `0...1`. Preview pixel size is
/// used only to convert gestures; export never depends on preview resolution.
public enum NativePDFRedactionEditorGeometry {
    public static let minimumNormalizedDimension = 0.001
    public static let handleTouchDiameter: CGFloat = 44

    public static func normalizedPoint(_ point: CGPoint, canvasSize: CGSize) -> CGPoint? {
        guard valid(canvasSize), finite(point) else { return nil }
        return CGPoint(
            x: clamp(point.x / canvasSize.width, lower: 0, upper: 1),
            y: clamp(point.y / canvasSize.height, lower: 0, upper: 1)
        )
    }

    /// Fits the exact upright CropBox ratio into the available preview surface.
    /// Rounded raster pixel dimensions are deliberately not part of this calculation.
    public static func fittedCanvasSize(
        uprightPageAspectRatio: Double,
        availableSize: CGSize
    ) -> CGSize? {
        guard valid(availableSize),
              uprightPageAspectRatio.isFinite,
              uprightPageAspectRatio > 0 else { return nil }
        let ratio = CGFloat(uprightPageAspectRatio)
        let result: CGSize
        if availableSize.width / availableSize.height > ratio {
            result = CGSize(width: availableSize.height * ratio, height: availableSize.height)
        } else {
            result = CGSize(width: availableSize.width, height: availableSize.width / ratio)
        }
        guard valid(result) else { return nil }
        return result
    }

    /// Direct drawing is a first-use shortcut only. Once any area exists in the
    /// document, creation must be explicitly armed even when the visible page is empty.
    public static func allowsDirectSelectionCreation(
        hasAnySavedRedactions: Bool,
        forceNewSelection: Bool
    ) -> Bool {
        forceNewSelection || !hasAnySavedRedactions
    }

    /// Validates an editor replacement atomically. Moving a saved area to a
    /// different page requires a known page count so the form can never commit
    /// an invalid destination and then fail while loading its preview.
    public static func validatedEdit(
        original: NativePDFRedaction,
        replacement: NativePDFRedaction,
        knownPageCount: Int?
    ) -> NativePDFRedaction? {
        guard valid(original), valid(replacement) else { return nil }
        guard original.pageNumber != replacement.pageNumber else { return replacement }
        guard let knownPageCount,
              knownPageCount >= 1,
              (1...knownPageCount).contains(replacement.pageNumber) else { return nil }
        return replacement
    }

    public static func selection(
        pageNumber: Int,
        start: CGPoint,
        end: CGPoint,
        canvasSize: CGSize
    ) -> NativePDFRedaction? {
        guard pageNumber >= 1,
              let start = normalizedPoint(start, canvasSize: canvasSize),
              let end = normalizedPoint(end, canvasSize: canvasSize) else { return nil }
        let x = min(start.x, end.x)
        let y = min(start.y, end.y)
        let width = abs(end.x - start.x)
        let height = abs(end.y - start.y)
        guard width >= minimumNormalizedDimension,
              height >= minimumNormalizedDimension else { return nil }
        return NativePDFRedaction(
            pageNumber: pageNumber,
            x: Double(x),
            y: Double(y),
            width: Double(width),
            height: Double(height)
        )
    }

    public static func displayRect(
        for redaction: NativePDFRedaction,
        canvasSize: CGSize
    ) -> CGRect? {
        guard valid(canvasSize), valid(redaction) else { return nil }
        return CGRect(
            x: CGFloat(redaction.x) * canvasSize.width,
            y: CGFloat(redaction.y) * canvasSize.height,
            width: CGFloat(redaction.width) * canvasSize.width,
            height: CGFloat(redaction.height) * canvasSize.height
        )
    }

    public static func contains(
        _ point: CGPoint,
        in redaction: NativePDFRedaction,
        canvasSize: CGSize
    ) -> Bool {
        guard finite(point), let rect = displayRect(for: redaction, canvasSize: canvasSize) else {
            return false
        }
        return rect.contains(point)
    }

    /// A deliberately inset move target. It wins over overlapping 44-point handle
    /// targets so even a small crop can still be moved from its visual centre.
    public static func isInInteriorMoveZone(
        _ point: CGPoint,
        redaction: NativePDFRedaction,
        canvasSize: CGSize
    ) -> Bool {
        guard finite(point), let rect = displayRect(for: redaction, canvasSize: canvasSize) else {
            return false
        }
        let insetX = min(handleTouchDiameter / 2, rect.width * 0.25)
        let insetY = min(handleTouchDiameter / 2, rect.height * 0.25)
        return rect.insetBy(dx: insetX, dy: insetY).contains(point)
    }

    public static func moved(
        _ redaction: NativePDFRedaction,
        translation: CGSize,
        canvasSize: CGSize
    ) -> NativePDFRedaction? {
        guard valid(canvasSize), finite(translation) else { return nil }
        return moved(
            redaction,
            normalizedDX: Double(translation.width / canvasSize.width),
            normalizedDY: Double(translation.height / canvasSize.height)
        )
    }

    public static func moved(
        _ redaction: NativePDFRedaction,
        normalizedDX: Double,
        normalizedDY: Double
    ) -> NativePDFRedaction? {
        guard valid(redaction), normalizedDX.isFinite, normalizedDY.isFinite else { return nil }
        return NativePDFRedaction(
            pageNumber: redaction.pageNumber,
            x: clamp(redaction.x + normalizedDX, lower: 0, upper: 1 - redaction.width),
            y: clamp(redaction.y + normalizedDY, lower: 0, upper: 1 - redaction.height),
            width: redaction.width,
            height: redaction.height
        )
    }

    public static func resized(
        _ redaction: NativePDFRedaction,
        handle: NativePDFRedactionResizeHandle,
        translation: CGSize,
        canvasSize: CGSize
    ) -> NativePDFRedaction? {
        guard valid(canvasSize), finite(translation) else { return nil }
        return resized(
            redaction,
            handle: handle,
            normalizedDX: Double(translation.width / canvasSize.width),
            normalizedDY: Double(translation.height / canvasSize.height)
        )
    }

    public static func resized(
        _ redaction: NativePDFRedaction,
        handle: NativePDFRedactionResizeHandle,
        normalizedDX: Double,
        normalizedDY: Double
    ) -> NativePDFRedaction? {
        guard valid(redaction), normalizedDX.isFinite, normalizedDY.isFinite else { return nil }

        let originalLeft = redaction.x
        let originalTop = redaction.y
        let originalRight = redaction.x + redaction.width
        let originalBottom = redaction.y + redaction.height
        var left = originalLeft
        var top = originalTop
        var right = originalRight
        var bottom = originalBottom

        switch handle {
        case .topLeft, .left, .bottomLeft:
            left = clamp(
                originalLeft + normalizedDX,
                lower: 0,
                upper: originalRight - minimumNormalizedDimension
            )
        case .topRight, .right, .bottomRight:
            right = clamp(
                originalRight + normalizedDX,
                lower: originalLeft + minimumNormalizedDimension,
                upper: 1
            )
        case .top, .bottom:
            break
        }

        switch handle {
        case .topLeft, .top, .topRight:
            top = clamp(
                originalTop + normalizedDY,
                lower: 0,
                upper: originalBottom - minimumNormalizedDimension
            )
        case .bottomLeft, .bottom, .bottomRight:
            bottom = clamp(
                originalBottom + normalizedDY,
                lower: originalTop + minimumNormalizedDimension,
                upper: 1
            )
        case .left, .right:
            break
        }

        return NativePDFRedaction(
            pageNumber: redaction.pageNumber,
            x: left,
            y: top,
            width: right - left,
            height: bottom - top
        )
    }

    public static func handleCenter(
        _ handle: NativePDFRedactionResizeHandle,
        redaction: NativePDFRedaction,
        canvasSize: CGSize
    ) -> CGPoint? {
        guard let rect = displayRect(for: redaction, canvasSize: canvasSize) else { return nil }
        return switch handle {
        case .topLeft: CGPoint(x: rect.minX, y: rect.minY)
        case .top: CGPoint(x: rect.midX, y: rect.minY)
        case .topRight: CGPoint(x: rect.maxX, y: rect.minY)
        case .right: CGPoint(x: rect.maxX, y: rect.midY)
        case .bottomRight: CGPoint(x: rect.maxX, y: rect.maxY)
        case .bottom: CGPoint(x: rect.midX, y: rect.maxY)
        case .bottomLeft: CGPoint(x: rect.minX, y: rect.maxY)
        case .left: CGPoint(x: rect.minX, y: rect.midY)
        }
    }

    /// Centres a complete square touch target on the visible CropBox handle. The UI
    /// provides letterbox space around the exact-aspect page so edge targets remain
    /// at least 44 points even for extremely thin pages.
    public static func handleTouchRect(
        _ handle: NativePDFRedactionResizeHandle,
        redaction: NativePDFRedaction,
        canvasSize: CGSize,
        interactionBounds: CGRect? = nil,
        touchDiameter: CGFloat = handleTouchDiameter
    ) -> CGRect? {
        guard let visualCenter = handleCenter(handle, redaction: redaction, canvasSize: canvasSize),
              valid(canvasSize),
              touchDiameter.isFinite,
              touchDiameter >= handleTouchDiameter else { return nil }
        let bounds = interactionBounds ?? CGRect(origin: .zero, size: canvasSize)
        guard valid(bounds),
              bounds.width >= touchDiameter,
              bounds.height >= touchDiameter else { return nil }
        let radius = touchDiameter / 2
        return CGRect(
            x: clamp(
                visualCenter.x - radius,
                lower: bounds.minX,
                upper: bounds.maxX - touchDiameter
            ),
            y: clamp(
                visualCenter.y - radius,
                lower: bounds.minY,
                upper: bounds.maxY - touchDiameter
            ),
            width: touchDiameter,
            height: touchDiameter
        )
    }

    public static func handleTouchCenter(
        _ handle: NativePDFRedactionResizeHandle,
        redaction: NativePDFRedaction,
        canvasSize: CGSize,
        interactionBounds: CGRect? = nil,
        touchDiameter: CGFloat = handleTouchDiameter
    ) -> CGPoint? {
        handleTouchRect(
            handle,
            redaction: redaction,
            canvasSize: canvasSize,
            interactionBounds: interactionBounds,
            touchDiameter: touchDiameter
        ).map { CGPoint(x: $0.midX, y: $0.midY) }
    }

    /// Returns the visually nearest handle whose square touch target contains the point.
    public static func hitTestHandle(
        at point: CGPoint,
        redaction: NativePDFRedaction,
        canvasSize: CGSize,
        interactionBounds: CGRect? = nil,
        touchDiameter: CGFloat = handleTouchDiameter
    ) -> NativePDFRedactionResizeHandle? {
        guard finite(point), touchDiameter.isFinite, touchDiameter >= handleTouchDiameter else {
            return nil
        }
        return NativePDFRedactionResizeHandle.allCases.compactMap { handle -> (NativePDFRedactionResizeHandle, CGFloat)? in
            guard let target = handleTouchRect(
                handle,
                redaction: redaction,
                canvasSize: canvasSize,
                interactionBounds: interactionBounds,
                touchDiameter: touchDiameter
            ), target.contains(point),
            let visualCenter = handleCenter(handle, redaction: redaction, canvasSize: canvasSize) else {
                return nil
            }
            let dx = point.x - visualCenter.x
            let dy = point.y - visualCenter.y
            let distanceSquared = dx * dx + dy * dy
            return (handle, distanceSquared)
        }
        .min { lhs, rhs in lhs.1 < rhs.1 }?
        .0
    }

    private static func valid(_ redaction: NativePDFRedaction) -> Bool {
        redaction.pageNumber >= 1
            && redaction.x.isFinite
            && redaction.y.isFinite
            && redaction.width.isFinite
            && redaction.height.isFinite
            && redaction.x >= 0
            && redaction.y >= 0
            && redaction.width > 0
            && redaction.height > 0
            && redaction.x < 1
            && redaction.y < 1
            && redaction.width <= 1 - redaction.x
            && redaction.height <= 1 - redaction.y
    }

    private static func valid(_ size: CGSize) -> Bool {
        finite(size) && size.width > 0 && size.height > 0
    }

    private static func valid(_ rect: CGRect) -> Bool {
        finite(rect.origin) && finite(rect.size) && rect.width > 0 && rect.height > 0
    }

    private static func finite(_ point: CGPoint) -> Bool {
        point.x.isFinite && point.y.isFinite
    }

    private static func finite(_ size: CGSize) -> Bool {
        size.width.isFinite && size.height.isFinite
    }

    private static func clamp<T: Comparable>(_ value: T, lower: T, upper: T) -> T {
        min(max(value, lower), upper)
    }
}
