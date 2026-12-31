import XCTest
@testable import FluidMusic

/// Same expectations as the desktop's choose.test.ts and bring.test.ts.
final class ChooseMusicTests: XCTestCase {
    private func song(_ title: String, _ added: String? = nil) -> ImportItem { ImportItem(title: title, artist: "Mira", added: added) }
    private var file: ImportResult {
        ImportResult(
            format: "CSV",
            playlists: [
                ImportPlaylist(name: "Road", items: [song("Glass", "2019-05-01"), song("Tide", "2024-06-01"), song("Neon"), song("Café", "2022-01-01")]),
                ImportPlaylist(name: "Rain", items: [song("Fog", "2024-12-01")]),
            ],
            likes: [song("Heart", "2020-02-02")]
        )
    }
    private let today = Calendar(identifier: .gregorian).date(from: DateComponents(year: 2025, month: 1, day: 1, hour: 12)) ?? Date()
    private func road(_ change: (inout ImportChoice) -> Void) -> [String] {
        var c = chooseEverything(file)
        change(&c)
        return chooseSongs(file, c, today: today).playlists.first { $0.name == "Road" }?.items.map(\.title) ?? []
    }

    func testBringsEverythingWhenNothingIsTouched() {
        XCTAssertEqual(chooseSongs(file, chooseEverything(file)), file)
        XCTAssertEqual(countSongs(file), 6)
        XCTAssertEqual(yearsAdded(file), 2019...2024)
    }

    func testSortsByWhenSongsWereAddedThenKeepsTheFirst() {
        XCTAssertEqual(road { $0.order = .newest }, ["Tide", "Café", "Glass", "Neon"])
        XCTAssertEqual(road { $0.order = .oldest }, ["Glass", "Café", "Tide", "Neon"])
        XCTAssertEqual(road { $0.order = .newest; $0.most = 2 }, ["Tide", "Café"])
    }

    func testKeepsAPeriod() {
        XCTAssertEqual(daysChosen(ImportChoice(period: .year), today: today)?.from, "2024-01-01")
        XCTAssertEqual(road { $0.period = .year }, ["Tide"])
        // Years the wrong way round still work.
        let c = ImportChoice(period: .between, from: 2022, to: 2019)
        let got = chooseSongs(file, c)
        XCTAssertEqual(got.playlists.map(\.name), ["Road"])
        XCTAssertEqual(got.playlists.first?.items.map(\.title), ["Glass", "Café"])
    }

    func testStopsAtTheSizeLimit() {
        var c = chooseEverything(file)
        // About 3.4 MB a song when its length isn't known.
        c.size = 12
        let got = chooseSongs(file, c)
        XCTAssertEqual(got.likes.count, 1)
        XCTAssertEqual(got.playlists.map { $0.items.map(\.title) }, [["Glass", "Tide"]])
        XCTAssertEqual(sizeOf([ImportItem(title: "A", ms: 60_000), ImportItem(title: "B", track_id: 1)]), 960_000)
        XCTAssertEqual([250_000_000, 1_000_000_000, 3_400_000_000].map { sizeLine($0) }, ["250 MB", "1 GB", "3.4 GB"])
    }

    func testPutsRemovedSongsBackInTheirPlaces() {
        let songs = ["a", "b", "c", "d"].map { OnlineSong(url: "none:\($0)", title: $0) }
        let found = OnlineSong(url: "https://www.youtube.com/watch?v=abc_DEF-123", title: "b")
        XCTAssertEqual(restored(songs, [songs[0], songs[2]], [found, songs[3]]), [songs[0], found, songs[2], songs[3]])
        let here = OnlineSong(url: found.url, title: "e", key: "s|1")
        let p = Playlist(id: "p", name: "P", online: OnlineList(url: "import:p", server: "s", songs: [songs[0], found, here]))
        XCTAssertEqual(toSave(p), [SongToGet(title: "b", url: found.url)])
    }

    func testLeavesOutListsAndSongs() {
        var c = chooseEverything(file)
        c.off = ["likes", "1", "0:1"]
        let got = chooseSongs(file, c)
        XCTAssertTrue(got.likes.isEmpty)
        XCTAssertEqual(got.playlists.map { $0.items.map(\.title) }, [["Glass", "Neon", "Café"]])
        XCTAssertEqual(searchItems(file.playlists[0].items, "cafe mira"), [3])
    }

    func testSearchesAndSortsWhatWasntFound() {
        let video = "https://www.youtube.com/watch?v=abc_DEF-123"
        let songs = [
            OnlineSong(url: "none:x", title: "Tide", artist: "Mira"),
            OnlineSong(url: video, title: "Glass", artist: "Mira"),
            OnlineSong(url: "none:y", title: "Café", artist: "Okon"),
            OnlineSong(url: "none:abc_DEF-123"),
        ]
        XCTAssertEqual(missingSongs(songs).map(\.title), ["Tide", "Café", nil])
        XCTAssertEqual(missingSongs(songs, "cafe ok").map(\.title), ["Café"])
        XCTAssertEqual(missingSongs(songs, sort: .title).map(\.title), [nil, "Café", "Tide"])
        XCTAssertEqual(missingSongs(songs, sort: .artist).map(\.title), ["Tide", "Café", nil])
        XCTAssertEqual(songs.map(\.lookedForAgain.url), ["find:Mira%20-%20Tide", video, "find:Okon%20-%20Caf%C3%A9", video])
    }
}
