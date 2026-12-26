import XCTest
@testable import FluidMusic

/// Recently deleted. Same cases as DeletedSongsTest.kt (Android).
final class DeletedSongsTests: XCTestCase {
    private func song(_ id: String, _ batch: String?, expires: Int64 = 0) -> DeletedSong {
        DeletedSong(id: id, name: "\(id).flac", expires_at: expires, batch: batch.map { DeletedSong.Batch(id: $0, name: "Harbor Lights") })
    }

    func testListsSongsDeletedTogetherUnderOneName() {
        let groups = DeletedGroup.of([song("a", "x"), song("b", nil), song("c", "x"), song("e", "y")])
        XCTAssertEqual(groups.map(\.name), ["Harbor Lights", nil, nil])
        XCTAssertEqual(groups.map { $0.songs.map(\.id) }, [["a", "c"], ["b"], ["e"]])
    }

    func testCountsTheDaysLeft() {
        let d = song("a", nil, expires: 1_000_000)
        XCTAssertEqual(d.daysLeft(now: 1_000_000 - 30 * 86_400), 30)
        XCTAssertEqual(d.daysLeft(now: 1_000_000 - 60), 1)
        XCTAssertEqual(d.daysLeft(now: 1_000_001), 1)
    }

    func testAsksBeforeTheyGoForGood() {
        XCTAssertEqual(DeleteAsk.forGood([song("a", nil)], "Low Tide").question, "Delete “Low Tide” for good?")
        XCTAssertEqual(DeleteAsk.forGood([song("a", "x"), song("b", "x")], "2 songs by Harbor Lights").question, "Delete 2 songs by Harbor Lights for good?")
    }
}
