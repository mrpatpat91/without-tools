import CoreGraphics
import Testing
@testable import WithoutCore

struct NativePDFRedactionEditorGeometryTests {
    @Test
    func exactFractionalCropAspectFitsWithoutUsingRoundedPreviewPixels() throws {
        let available = CGSize(width: 319.5, height: 503.25)
        for ratio in [137.25 / 53.75, 53.75 / 137.25, 199.875 / 5.125, 5.125 / 199.875] {
            let fitted = try #require(NativePDFRedactionEditorGeometry.fittedCanvasSize(
                uprightPageAspectRatio: ratio,
                availableSize: available
            ))
            expectClose(Double(fitted.width / fitted.height), ratio)
            #expect(fitted.width <= available.width)
            #expect(fitted.height <= available.height)
        }
        #expect(NativePDFRedactionEditorGeometry.fittedCanvasSize(
            uprightPageAspectRatio: .infinity,
            availableSize: available
        ) == nil)
        #expect(NativePDFRedactionEditorGeometry.fittedCanvasSize(
            uprightPageAspectRatio: 0,
            availableSize: available
        ) == nil)
    }

    @Test
    func directDrawingIsOnlyTheFirstAreaShortcutAcrossTheWholeDocument() {
        #expect(NativePDFRedactionEditorGeometry.allowsDirectSelectionCreation(
            hasAnySavedRedactions: false,
            forceNewSelection: false
        ))
        #expect(!NativePDFRedactionEditorGeometry.allowsDirectSelectionCreation(
            hasAnySavedRedactions: true,
            forceNewSelection: false
        ))
        #expect(NativePDFRedactionEditorGeometry.allowsDirectSelectionCreation(
            hasAnySavedRedactions: true,
            forceNewSelection: true
        ))
    }

    @Test
    func selectedFormEditMovesPagesOnlyWithAKnownValidDestination() throws {
        let original = NativePDFRedaction(pageNumber: 2, x: 0.1, y: 0.2, width: 0.3, height: 0.4)
        let samePage = NativePDFRedaction(pageNumber: 2, x: 0.2, y: 0.3, width: 0.2, height: 0.1)
        #expect(NativePDFRedactionEditorGeometry.validatedEdit(
            original: original,
            replacement: samePage,
            knownPageCount: nil
        ) == samePage)

        let validMove = NativePDFRedaction(pageNumber: 4, x: 0.2, y: 0.3, width: 0.2, height: 0.1)
        #expect(NativePDFRedactionEditorGeometry.validatedEdit(
            original: original,
            replacement: validMove,
            knownPageCount: nil
        ) == nil)
        #expect(NativePDFRedactionEditorGeometry.validatedEdit(
            original: original,
            replacement: validMove,
            knownPageCount: 3
        ) == nil)
        #expect(NativePDFRedactionEditorGeometry.validatedEdit(
            original: original,
            replacement: validMove,
            knownPageCount: 4
        ) == validMove)
    }

    @Test
    func mapsFractionalAndReversePreviewDragsIntoUprightNormalizedCoordinates() throws {
        let canvas = CGSize(width: 333.5, height: 517.25)
        let start = CGPoint(x: 291.125, y: 410.75)
        let end = CGPoint(x: 37.375, y: 59.625)

        let selection = try #require(NativePDFRedactionEditorGeometry.selection(
            pageNumber: 7,
            start: start,
            end: end,
            canvasSize: canvas
        ))

        #expect(selection.pageNumber == 7)
        expectClose(selection.x, Double(end.x / canvas.width))
        expectClose(selection.y, Double(end.y / canvas.height))
        expectClose(selection.width, Double((start.x - end.x) / canvas.width))
        expectClose(selection.height, Double((start.y - end.y) / canvas.height))

        let clipped = try #require(NativePDFRedactionEditorGeometry.selection(
            pageNumber: 1,
            start: CGPoint(x: -40, y: -20),
            end: CGPoint(x: 400, y: 600),
            canvasSize: canvas
        ))
        #expect(clipped == NativePDFRedaction(pageNumber: 1, x: 0, y: 0, width: 1, height: 1))
    }

    @Test
    func moveGestureUsesPreviewScaleOnlyForDeltaAndClampsWithoutChangingSize() throws {
        let original = NativePDFRedaction(pageNumber: 2, x: 0.2, y: 0.3, width: 0.4, height: 0.25)
        let moved = try #require(NativePDFRedactionEditorGeometry.moved(
            original,
            translation: CGSize(width: 20, height: -80),
            canvasSize: CGSize(width: 200, height: 400)
        ))
        expectRedaction(moved, page: 2, x: 0.3, y: 0.1, width: 0.4, height: 0.25)

        let sameNormalizedMove = try #require(NativePDFRedactionEditorGeometry.moved(
            original,
            translation: CGSize(width: 40, height: -160),
            canvasSize: CGSize(width: 400, height: 800)
        ))
        #expect(moved == sameNormalizedMove)

        let clamped = try #require(NativePDFRedactionEditorGeometry.moved(
            original,
            normalizedDX: 50,
            normalizedDY: -50
        ))
        expectRedaction(clamped, page: 2, x: 0.6, y: 0, width: 0.4, height: 0.25)
    }

    @Test
    func allEightCropHandlesResizeOnlyTheirOwnedEdges() throws {
        let original = NativePDFRedaction(pageNumber: 3, x: 0.2, y: 0.3, width: 0.4, height: 0.2)
        let expectations: [(NativePDFRedactionResizeHandle, NativePDFRedaction)] = [
            (.topLeft, .init(pageNumber: 3, x: 0.1, y: 0.2, width: 0.5, height: 0.3)),
            (.top, .init(pageNumber: 3, x: 0.2, y: 0.2, width: 0.4, height: 0.3)),
            (.topRight, .init(pageNumber: 3, x: 0.2, y: 0.2, width: 0.5, height: 0.3)),
            (.right, .init(pageNumber: 3, x: 0.2, y: 0.3, width: 0.5, height: 0.2)),
            (.bottomRight, .init(pageNumber: 3, x: 0.2, y: 0.3, width: 0.5, height: 0.3)),
            (.bottom, .init(pageNumber: 3, x: 0.2, y: 0.3, width: 0.4, height: 0.3)),
            (.bottomLeft, .init(pageNumber: 3, x: 0.1, y: 0.3, width: 0.5, height: 0.3)),
            (.left, .init(pageNumber: 3, x: 0.1, y: 0.3, width: 0.5, height: 0.2)),
        ]

        for (handle, expected) in expectations {
            let result = try #require(NativePDFRedactionEditorGeometry.resized(
                original,
                handle: handle,
                normalizedDX: handle == .left || handle == .topLeft || handle == .bottomLeft ? -0.1 : 0.1,
                normalizedDY: handle == .top || handle == .topLeft || handle == .topRight ? -0.1 : 0.1
            ))
            expectRedaction(
                result,
                page: expected.pageNumber,
                x: expected.x,
                y: expected.y,
                width: expected.width,
                height: expected.height
            )
        }
    }

    @Test
    func resizeGestureClampsToPageAndKeepsANonzeroSelection() throws {
        let original = NativePDFRedaction(pageNumber: 1, x: 0.2, y: 0.3, width: 0.4, height: 0.2)

        let collapsed = try #require(NativePDFRedactionEditorGeometry.resized(
            original,
            handle: .topLeft,
            normalizedDX: 100,
            normalizedDY: 100
        ))
        expectClose(collapsed.width, NativePDFRedactionEditorGeometry.minimumNormalizedDimension)
        expectClose(collapsed.height, NativePDFRedactionEditorGeometry.minimumNormalizedDimension)
        expectClose(collapsed.x + collapsed.width, 0.6)
        expectClose(collapsed.y + collapsed.height, 0.5)

        let expanded = try #require(NativePDFRedactionEditorGeometry.resized(
            original,
            handle: .bottomRight,
            normalizedDX: 100,
            normalizedDY: 100
        ))
        expectRedaction(expanded, page: 1, x: 0.2, y: 0.3, width: 0.8, height: 0.7)
    }

    @Test
    func handleHitTargetsAreAtLeastFortyFourPointsAndChooseNearestHandle() throws {
        let redaction = NativePDFRedaction(pageNumber: 1, x: 0.2, y: 0.2, width: 0.5, height: 0.5)
        let canvas = CGSize(width: 400, height: 600)

        for handle in NativePDFRedactionResizeHandle.allCases {
            let center = try #require(NativePDFRedactionEditorGeometry.handleCenter(
                handle,
                redaction: redaction,
                canvasSize: canvas
            ))
            #expect(NativePDFRedactionEditorGeometry.hitTestHandle(
                at: CGPoint(x: center.x + 21.9, y: center.y),
                redaction: redaction,
                canvasSize: canvas
            ) == handle)
            #expect(NativePDFRedactionEditorGeometry.hitTestHandle(
                at: CGPoint(x: center.x + 22.1, y: center.y),
                redaction: redaction,
                canvasSize: canvas
            ) == nil)
        }

        let topLeft = try #require(NativePDFRedactionEditorGeometry.handleCenter(
            .topLeft,
            redaction: redaction,
            canvasSize: canvas
        ))
        #expect(NativePDFRedactionEditorGeometry.hitTestHandle(
            at: topLeft,
            redaction: redaction,
            canvasSize: canvas,
            touchDiameter: 43.9
        ) == nil)

        let pageEdgeSelection = NativePDFRedaction(pageNumber: 1, x: 0, y: 0, width: 1, height: 1)
        let insetCenter = try #require(NativePDFRedactionEditorGeometry.handleTouchCenter(
            .topLeft,
            redaction: pageEdgeSelection,
            canvasSize: canvas
        ))
        #expect(insetCenter == CGPoint(x: 22, y: 22))
        let insetTarget = try #require(NativePDFRedactionEditorGeometry.handleTouchRect(
            .topLeft,
            redaction: pageEdgeSelection,
            canvasSize: canvas
        ))
        #expect(insetTarget == CGRect(x: 0, y: 0, width: 44, height: 44))
        #expect(NativePDFRedactionEditorGeometry.hitTestHandle(
            at: .zero,
            redaction: pageEdgeSelection,
            canvasSize: canvas
        ) == .topLeft)
        #expect(NativePDFRedactionEditorGeometry.hitTestHandle(
            at: CGPoint(x: 0.1, y: 22),
            redaction: pageEdgeSelection,
            canvasSize: canvas
        ) == .topLeft)
        #expect(NativePDFRedactionEditorGeometry.hitTestHandle(
            at: CGPoint(x: 43.9, y: 22),
            redaction: pageEdgeSelection,
            canvasSize: canvas
        ) == .topLeft)

        let thinCanvas = CGSize(width: 400, height: 10)
        let expandedInteraction = CGRect(x: -22, y: -17, width: 444, height: 44)
        let thinTarget = try #require(NativePDFRedactionEditorGeometry.handleTouchRect(
            .top,
            redaction: pageEdgeSelection,
            canvasSize: thinCanvas,
            interactionBounds: expandedInteraction
        ))
        #expect(thinTarget.size == CGSize(width: 44, height: 44))
        #expect(NativePDFRedactionEditorGeometry.hitTestHandle(
            at: CGPoint(x: thinTarget.midX, y: -16.9),
            redaction: pageEdgeSelection,
            canvasSize: thinCanvas,
            interactionBounds: expandedInteraction
        ) == .top)
    }

    @Test
    func smallSelectionKeepsCentralMoveZoneWhileCornersRemainResizeTargets() throws {
        let redaction = NativePDFRedaction(pageNumber: 1, x: 0.4, y: 0.4, width: 0.08, height: 0.06)
        let canvas = CGSize(width: 400, height: 600)
        let rect = try #require(NativePDFRedactionEditorGeometry.displayRect(
            for: redaction,
            canvasSize: canvas
        ))

        #expect(NativePDFRedactionEditorGeometry.isInInteriorMoveZone(
            CGPoint(x: rect.midX, y: rect.midY),
            redaction: redaction,
            canvasSize: canvas
        ))
        #expect(!NativePDFRedactionEditorGeometry.isInInteriorMoveZone(
            CGPoint(x: rect.minX, y: rect.minY),
            redaction: redaction,
            canvasSize: canvas
        ))
        #expect(NativePDFRedactionEditorGeometry.hitTestHandle(
            at: CGPoint(x: rect.minX, y: rect.minY),
            redaction: redaction,
            canvasSize: canvas
        ) == .topLeft)
    }

    @Test
    func rejectsNonfiniteDegenerateAndInvalidGestureGeometry() {
        let valid = NativePDFRedaction(pageNumber: 1, x: 0.1, y: 0.1, width: 0.2, height: 0.2)
        let canvas = CGSize(width: 300, height: 500)
        let invalidRedaction = NativePDFRedaction(pageNumber: 1, x: .nan, y: 0, width: 0.2, height: 0.2)

        #expect(NativePDFRedactionEditorGeometry.normalizedPoint(
            CGPoint(x: CGFloat.nan, y: 0),
            canvasSize: canvas
        ) == nil)
        #expect(NativePDFRedactionEditorGeometry.normalizedPoint(
            .zero,
            canvasSize: CGSize(width: 0, height: 500)
        ) == nil)
        #expect(NativePDFRedactionEditorGeometry.selection(
            pageNumber: 1,
            start: .zero,
            end: CGPoint(x: 0.1, y: 0.1),
            canvasSize: canvas
        ) == nil)
        #expect(NativePDFRedactionEditorGeometry.moved(
            valid,
            normalizedDX: .infinity,
            normalizedDY: 0
        ) == nil)
        #expect(NativePDFRedactionEditorGeometry.resized(
            invalidRedaction,
            handle: .right,
            normalizedDX: 0.1,
            normalizedDY: 0
        ) == nil)
    }

    private func expectRedaction(
        _ actual: NativePDFRedaction,
        page: Int,
        x: Double,
        y: Double,
        width: Double,
        height: Double
    ) {
        #expect(actual.pageNumber == page)
        expectClose(actual.x, x)
        expectClose(actual.y, y)
        expectClose(actual.width, width)
        expectClose(actual.height, height)
    }

    private func expectClose(_ actual: Double, _ expected: Double, tolerance: Double = 1e-10) {
        #expect(abs(actual - expected) <= tolerance)
    }
}
