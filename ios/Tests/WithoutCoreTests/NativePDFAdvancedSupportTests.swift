import Foundation
import Testing
@testable import WithoutCore

struct NativePDFAdvancedSupportTests {
    @Test
    func parsesKeyboardAccessiblePagePlans() throws {
        let plan = try NativePDFPagePlanParser.parse("3r90, 1, 2r270", pageCount: 3)
        #expect(plan == [
            NativePDFPageEdit(sourcePageNumber: 3, clockwiseRotationDegrees: 90),
            NativePDFPageEdit(sourcePageNumber: 1),
            NativePDFPageEdit(sourcePageNumber: 2, clockwiseRotationDegrees: 270),
        ])
        #expect(try NativePDFPagePlanParser.identityPlan(pageCount: 4) == "1, 2, 3, 4")
    }

    @Test
    func rejectsAmbiguousOrUnsafePagePlans() {
        #expect(throws: NativePDFPagePlanError.duplicatePage(1)) {
            try NativePDFPagePlanParser.parse("1, 1", pageCount: 2)
        }
        #expect(throws: NativePDFPagePlanError.invalidToken("2r45")) {
            try NativePDFPagePlanParser.parse("1, 2r45", pageCount: 2)
        }
        #expect(throws: NativePDFPagePlanError.pageOutOfBounds(pageCount: 2)) {
            try NativePDFPagePlanParser.parse("3", pageCount: 2)
        }
        #expect(throws: NativePDFPagePlanError.invalidToken("")) {
            try NativePDFPagePlanParser.parse("1,")
        }
    }

    @Test
    func comparisonReportsAreBoundedAndStateTruncation() async throws {
        let comparison = NativePDFTextComparison(
            inlineChanges: [
                NativePDFTextChange(kind: .unchanged, text: "Same "),
                NativePDFTextChange(kind: .removed, text: String(repeating: "old", count: 200)),
                NativePDFTextChange(kind: .added, text: String(repeating: "new", count: 200)),
            ],
            leftChanges: [NativePDFTextChange(kind: .removed, text: String(repeating: "old", count: 200))],
            rightChanges: [NativePDFTextChange(kind: .added, text: String(repeating: "new", count: 200))],
            addedBlockCount: 1,
            removedBlockCount: 1,
            isIdentical: false,
            containsCoarsenedRegions: false
        )
        let report = try await NativePDFComparisonReportBuilder.make(
            from: comparison,
            style: .inline,
            language: .en,
            maximumBytes: 256
        )
        #expect(report.wasTruncated)
        #expect(report.byteCount <= 256)
        #expect(report.text.contains("Added blocks: 1"))
        #expect(report.text.contains("Report truncated"))
    }
}
