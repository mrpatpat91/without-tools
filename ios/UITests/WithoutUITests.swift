import XCTest

final class WithoutUITests: XCTestCase {
    @MainActor
    func testPasswordResultIsExplicitAndAdsAppearOnlyAfterResult() throws {
        let app = XCUIApplication()
        app.launchArguments += ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()

        app.staticTexts["Password"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Generate password"].waitForExistence(timeout: 3))
        XCTAssertFalse(app.staticTexts["Ad"].exists)
        app.buttons["Generate password"].tap()
        XCTAssertTrue(app.staticTexts["Password ready"].waitForExistence(timeout: 3))
        XCTAssertTrue(app.staticTexts["Ad"].waitForExistence(timeout: 3))
    }

    @MainActor
    func testAccessibilityTextSizeKeepsWelcomeReachable() throws {
        let app = XCUIApplication()
        app.launchArguments += [
            "-AppleLanguages", "(en)",
            "-AppleLocale", "en_US",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityExtraExtraExtraLarge",
        ]
        app.launch()
        XCTAssertTrue(app.staticTexts["WITHOUT."].firstMatch.waitForExistence(timeout: 3))
        XCTAssertTrue(app.staticTexts["No file uploads"].waitForExistence(timeout: 3))
    }

    @MainActor
    func testAccessibilityTextSizeKeepsResultAdAndReportReachable() throws {
        let app = XCUIApplication()
        app.launchArguments += [
            "-AppleLanguages", "(en)",
            "-AppleLocale", "en_US",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityExtraExtraExtraLarge",
        ]
        app.launch()

        app.staticTexts["Password"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Generate password"].waitForExistence(timeout: 3))
        app.buttons["Generate password"].tap()
        XCTAssertTrue(app.otherElements["result-ad"].waitForExistence(timeout: 3))
        XCTAssertTrue(app.staticTexts["Recommend WITHOUT."].exists)
        XCTAssertTrue(app.links["Report"].exists)
    }

    @MainActor
    func testQRCodeRequiresExplicitActionAndExportsAResult() throws {
        let app = XCUIApplication()
        app.launchArguments += ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()

        app.staticTexts["QR code"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Create QR code"].waitForExistence(timeout: 3))
        XCTAssertFalse(app.staticTexts["PNG ready"].exists)
        XCTAssertFalse(app.staticTexts["Ad"].exists)
        app.textFields["Text or link"].tap()
        app.textFields["Text or link"].typeText("https://without.tools")
        app.buttons["Create QR code"].tap()
        XCTAssertTrue(app.staticTexts["PNG ready"].waitForExistence(timeout: 3))
        XCTAssertTrue(app.staticTexts["Ad"].waitForExistence(timeout: 3))
        XCTAssertTrue(app.buttons["Share or save"].exists)
    }
}
