import XCTest
@testable import FluidMusic

/// The same expectations as the Android tests (AwayTest.kt).
final class AwayTests: XCTestCase {
    func testTheGuideCanBeRead() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../guide/away.json").standardized
        // The server adds these two links.
        let text = try String(contentsOf: root, encoding: .utf8).replacingOccurrences(of: "\"links\": {", with: "\"links\": { \"setup\": \"s\", \"small\": \"k\",")
        let g = try JSONDecoder().decode(AwayGuide.self, from: Data(text.utf8))
        XCTAssertEqual(g.easy.count, 4)
        XCTAssertTrue(g.methods.filter { $0.address != nil }.allSatisfy { $0.kind != nil && !($0.steps ?? []).isEmpty })
    }

    func testProgressStopsWhereItFailed() {
        func m(_ j: AwayJob?, _ gate: Bool) -> [AwayMark] { awayProgress(j, gate: gate).map(\.mark) }
        XCTAssertEqual(m(nil, true), [.now, .waiting, .waiting, .waiting])
        XCTAssertEqual(m(AwayJob(step: "address", gate: false, done: false, problem: "no"), false), [.done, .failed, .waiting])
        XCTAssertEqual(m(AwayJob(step: "connect", gate: true, done: true), true), [.done, .done, .done, .done])
    }
}
