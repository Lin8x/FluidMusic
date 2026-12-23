import XCTest
@testable import FluidMusic

/// The six window shapes the layout is checked at, plus the edges between them.
final class WindowShapeTests: XCTestCase {
    private func check(_ w: CGFloat, _ h: CGFloat, _ width: WindowShape.Width, _ height: WindowShape.Height, _ nav: WindowShape.Nav,
                       file: StaticString = #filePath, line: UInt = #line) {
        let s = WindowShape.of(width: w, height: h)
        XCTAssertEqual(s.width, width, "\(w) x \(h) width", file: file, line: line)
        XCTAssertEqual(s.height, height, "\(w) x \(h) height", file: file, line: line)
        XCTAssertEqual(s.nav, nav, "\(w) x \(h) nav", file: file, line: line)
    }

    func testShapes() {
        check(390, 844, .compact, .regular, .tabs)       // narrow and tall
        check(700, 1250, .compact, .regular, .tabs)      // phone-shaped up to 840
        check(744, 1024, .medium, .regular, .rail)       // medium
        check(1440, 900, .large, .regular, .sidebar)     // wide
        check(2560, 1080, .xlarge, .regular, .sidebar)   // very wide
        check(844, 390, .expanded, .short, .rail)        // short and wide
        check(1280, 320, .large, .tiny, .rail)           // very short
    }

    func testSwitchesAtTheSharedBreakpoints() {
        XCTAssertEqual(WindowShape.of(width: 599, height: 700).width, .compact)
        XCTAssertEqual(WindowShape.of(width: 600, height: 700).width, .medium)
        XCTAssertEqual(WindowShape.of(width: 840, height: 700).width, .expanded)
        XCTAssertEqual(WindowShape.of(width: 1200, height: 700).width, .large)
        XCTAssertEqual(WindowShape.of(width: 1600, height: 700).width, .xlarge)
        XCTAssertEqual(WindowShape.of(width: 1000, height: 480).height, .regular)
        XCTAssertEqual(WindowShape.of(width: 1000, height: 479).height, .short)
        XCTAssertEqual(WindowShape.of(width: 1000, height: 359).height, .tiny)
    }
}
