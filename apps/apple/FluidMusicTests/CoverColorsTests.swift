import XCTest
@testable import FluidMusic

/// Same expectations as the desktop and Android cover colour tests.
final class CoverColorsTests: XCTestCase {
    /// Pixels: each colour repeated.
    private func image(_ parts: [(Int, Int)]) -> [UInt8] {
        parts.flatMap { n, c in (0..<n).flatMap { _ in [UInt8((c >> 16) & 255), UInt8((c >> 8) & 255), UInt8(c & 255), 255] } }
    }

    func testFindsTheStrikingColours() {
        XCTAssertEqual(mainColors(image([(700, 0x141416), (200, 0xD62828), (100, 0x1E5AC8)])), ["#D62828", "#1E5AC8"])
        XCTAssertNil(mainColors([]))
        XCTAssertNil(mainColors([10, 20, 30, 0]))
    }

    func testIsAlwaysReadable() throws {
        for c in [0xFFF03C, 0xFAFAFA, 0x0A0A0A, 0x0028FF, 0x78FF3C, 0xFF69B4] {
            for (light, ink) in [(false, "#F5F5F7"), (true, "#1C1C1E")] {
                let main = try XCTUnwrap(mainColors(image([(100, c)])))
                let look = try XCTUnwrap(coverLook(main, light: light, ink: ink))
                XCTAssertGreaterThanOrEqual(contrast(look.card, "#FFFFFF"), 4.5)
                XCTAssertGreaterThanOrEqual(contrast(look.wash, ink), 6.9)
            }
        }
    }
}
