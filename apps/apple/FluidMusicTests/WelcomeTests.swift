import XCTest
@testable import FluidMusic

final class WelcomeTests: XCTestCase {
    func testGreetsByNameOnlyOnceTheyChoseOne() {
        XCTAssertEqual(greetedName("Me"), "")
        XCTAssertEqual(greetedName(nil), "")
        XCTAssertEqual(greetedName("Sam"), ", Sam")
    }

    func testPickedSongsAreCopiedOnceAndNeverReplaced() throws {
        let fm = FileManager.default
        let dir = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let from = dir.appendingPathComponent("from"), to = dir.appendingPathComponent("to")
        for d in [from, to] { try fm.createDirectory(at: d, withIntermediateDirectories: true) }
        defer { try? fm.removeItem(at: dir) }
        let song = from.appendingPathComponent("Low Tide.mp3")
        try Data("new".utf8).write(to: song)
        XCTAssertEqual(copySongs([song], to: to), 0)
        try Data("changed".utf8).write(to: song)
        XCTAssertEqual(copySongs([song], to: to), 0)
        XCTAssertEqual(try String(contentsOf: to.appendingPathComponent("Low Tide.mp3"), encoding: .utf8), "new")
        XCTAssertEqual(copySongs([from.appendingPathComponent("gone.mp3")], to: to), 1)
        XCTAssertEqual(copySongs([song], to: nil), 1)
    }
}
