import XCTest
import WithoutCore

final class ToolDeepLinkTests: XCTestCase {
    func testKeepsOnlyOneDeclaredParameter() {
        let url = URL(string: "without://tool/shrink?target_kb=500&unknown=discard")!
        XCTAssertEqual(
            ToolDeepLink.parse(url),
            ToolLaunchRequest(toolID: .shrink, parameters: ["target_kb": "500"])
        )
    }

    func testDiscardsDuplicateValuesAndDoesNotStartAProcessor() {
        let url = URL(string: "without://tool/shrink?target_kb=500&target_kb=700")!
        XCTAssertEqual(ToolDeepLink.parse(url)?.parameters, [:])
    }

    func testDiscardsInvalidKnownValuesWithoutStartingAProcessor() {
        let url = URL(string: "without://tool/qr?mode=script")!
        XCTAssertEqual(ToolDeepLink.parse(url)?.parameters, [:])
    }
}
