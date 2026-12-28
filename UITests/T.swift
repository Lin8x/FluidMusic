import XCTest
final class T: XCTestCase {
    func scan(_ n: String) {
        let app = XCUIApplication(); app.launch()
        let title = app.descendants(matching: .any)["title-\(n)"].firstMatch
        XCTAssert(title.waitForExistence(timeout: 20))
        let f = title.frame
        let line = app.descendants(matching: .any)["artist-\(n)"].firstMatch
        print("RESULT \(n) title=\(f) artist=\(line.exists ? "\(line.frame)" : "?")")
        let got = app.staticTexts["got"]
        var out = ""
        for dy in stride(from: 1.0, through: 53.0, by: 4.0) {
            app.buttons["reset"].tap()
            app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: f.minX + 30, dy: f.minY + dy)).tap()
            out += "\(dy):\(got.label) "
        }
        print("RESULT \(n) from title top: \(out)")
    }
    func testRow() { scan("row") }
    func testButton() { scan("button") }
    func testShaped() { scan("shaped") }
}
