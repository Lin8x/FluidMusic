import XCTest
@testable import FluidMusic

/// Same expectations as SearchHistoryTest.kt (Android) and searchHistory.test.ts on desktop.
final class SearchHistoryTests: XCTestCase {
    private let min: Int64 = 60_000

    func testNewestFirstAndTheSameWordsOnce() {
        var l = addSearch([], "Harbor Lights", at: 0)
        l = addSearch(l, "mira vale", at: 5 * min)
        l = addSearch(l, "  harbor   lights ", at: 10 * min)
        XCTAssertEqual(l, [SearchEntry(q: "harbor lights", at: 10 * min), SearchEntry(q: "mira vale", at: 5 * min)])
    }

    func testAHalfTypedSearchIsReplacedButNotAnOldOne() {
        XCTAssertEqual(addSearch(addSearch([], "harb", at: 0), "harbor lights", at: 5_000).map(\.q), ["harbor lights"])
        XCTAssertEqual(addSearch(addSearch([], "harbor", at: 0), "harbor lights", at: 5 * min).map(\.q), ["harbor lights", "harbor"])
    }

    func testBlanksAreSkippedAndTheListIsLimited() {
        XCTAssertEqual(addSearch([], " ", at: 0), [])
        XCTAssertEqual(addSearch([], "a", at: 0), [])
        var l: [SearchEntry] = []
        for i in 0..<(searchesMax + 5) { l = addSearch(l, "song \(i)", at: Int64(i) * 2 * min) }
        XCTAssertEqual(l.count, searchesMax)
    }

    func testShowsTheLastFiveOrThoseThatFit() {
        let l = ["tidal", "mira vale", "harbor lights", "low tide", "glass", "ember"].enumerated().map { SearchEntry(q: $1, at: Int64(100 - $0)) }
        XCTAssertEqual(recentFor(l, "").map(\.q), ["tidal", "mira vale", "harbor lights", "low tide", "glass"])
        XCTAssertEqual(recentFor(l, "Tid").map(\.q), ["tidal", "low tide"])
        XCTAssertEqual(recentFor(l, "tidal"), [])
    }

    func testSavedWithTheProfile() {
        var d = ProfileData()
        d.searches = [SearchEntry(q: "glass", at: 5)]
        XCTAssertEqual(JSON.decode(ProfileData.self, JSON.encode(d))?.searches, d.searches)
    }
}
