import XCTest
@testable import FluidMusic

/// Same expectations as HistoryTest.kt (Android) and history/rewind tests on desktop.
final class HistoryTests: XCTestCase {
    private var utc: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return c
    }

    private func at(_ y: Int, _ mo: Int, _ d: Int, _ h: Int) -> Int64 {
        Int64(utc.date(from: DateComponents(year: y, month: mo, day: d, hour: h))!.timeIntervalSince1970 * 1000)
    }

    private func e(_ id: String, _ at: Int64, ms: Int64 = 180_000, track: Int64? = 1, title: String = "Harbor Lights", artist: String = "Mira Vale", album: String? = "Tidal") -> HistoryEntry {
        HistoryEntry(id: id, track_id: track, title: title, artist: artist, album: album, at: at, ms_played: ms)
    }

    func testAPlayCountsAfterThirtySecondsOrHalfTheSong() {
        XCTAssertTrue(countsAsPlay(30, 300))
        XCTAssertTrue(countsAsPlay(20, 40))
        XCTAssertFalse(countsAsPlay(29, 300))
    }

    func testMergeKeepsTheLongerPlayAndHonoursDeletes() {
        let a = [e("a", 1000, ms: 40_000), e("b", 2000)]
        let b = [e("a", 1000, ms: 90_000), e("c", 3000)]
        let m = mergeHistory(a, b, 0, 1500)
        XCTAssertEqual(m.cleared, 1500)
        XCTAssertEqual(m.list.map(\.id), ["c", "b"])
        let all = mergeHistory(a, b, 0, 0).list
        XCTAssertEqual(all.first { $0.id == "a" }?.ms_played, 90_000)
        XCTAssertEqual(all.map(\.id), ["c", "b", "a"])
    }

    func testSyncCarriesHistoryAndReadsDesktopJSON() {
        let p = SyncedProfile(name: "Sam", color: "#5E5CE6")
        var phone = SyncedData(profile: p)
        phone.history = [e("p", 5000)]
        var desk = SyncedData(profile: p)
        desk.history = [e("d", 6000)]
        desk.history_cleared_at = 10
        let m = merge(phone, desk)
        XCTAssertEqual(m.history?.map(\.id), ["d", "p"])
        XCTAssertEqual(m.history_cleared_at, 10)
        let fromDesk = #"{"v":1,"settings":{},"likes":[],"playlists":[],"history":[{"id":"x","track_id":null,"title":"Ep","artist":null,"album":null,"at":7,"ms_played":31000}],"history_cleared_at":0}"#
        let d = JSON.decode(ProfileData.self, fromDesk)
        XCTAssertEqual(d?.history?.first?.ms_played, 31_000)
        XCTAssertNil(d?.history?.first?.track_id)
    }

    func testTrackerCountsOnlyTimeListened() {
        var counted = 0
        var saved: Int64 = 0
        let t = ListenTracker(now: { 1 }, counted: { _, _, _ in counted += 1; return "id" }, played: { _, ms in saved = ms })
        t.start(Track(id: 1, duration_ms: 200_000, codec: "FLAC"))
        var pos = 0.0
        t.progress(pos, 200)
        for _ in 0..<100 { pos += 0.25; t.progress(pos, 200) }
        t.progress(150, 200)
        XCTAssertEqual(counted, 0)
        pos = 150
        for _ in 0..<19 { pos += 0.25; t.progress(pos, 200) }
        XCTAssertEqual(counted, 0)
        pos += 0.25
        t.progress(pos, 200)
        XCTAssertEqual(counted, 1)
        t.end()
        XCTAssertEqual(saved, 30_000)
    }

    func testRewindAddsUpTheYear() {
        let h = [
            e("1", at(2026, 3, 2, 23), ms: 120_000),
            e("2", at(2026, 3, 3, 22), ms: 120_000),
            e("3", at(2026, 7, 1, 9), ms: 60_000, track: 2, title: "Paper Moons", artist: "Juniper", album: nil),
            e("4", at(2025, 12, 31, 12), ms: 60_000),
        ]
        XCTAssertEqual(rewindYears(h, calendar: utc), [2026, 2025])
        let r = buildRewind(h, year: 2026, genreOf: { $0 == 1 ? "Dream Pop, Indie" : nil }, calendar: utc)
        XCTAssertEqual(r.plays, 3)
        XCTAssertEqual(r.minutes, 5)
        XCTAssertEqual(r.songs, 2)
        XCTAssertEqual(r.topSongs.first?.title, "Harbor Lights")
        XCTAssertEqual(r.topArtists.first?.name, "Mira Vale")
        XCTAssertEqual(r.topAlbums.map(\.name), ["Tidal"])
        XCTAssertEqual(r.topGenres.map(\.name), ["Dream Pop"])
        XCTAssertEqual(r.peakMonth, 2)
        XCTAssertEqual(r.style, .night)
        XCTAssertEqual(r.months[2], 4)
    }

    func testRewindCountsAPlayForEveryArtist() {
        let h = [e("1", at(2026, 3, 2, 23), ms: 120_000), e("2", at(2026, 3, 3, 22), ms: 120_000, track: 2)]
        let r = buildRewind(h, year: 2026, calendar: utc, artistsOf: { $0 == 1 ? ["Jamie Paige", "Tobuscus"] : ["Jamie Paige"] })
        XCTAssertEqual(r.topArtists.map(\.name), ["Jamie Paige", "Tobuscus"])
        XCTAssertEqual(r.topArtists.map(\.plays), [2, 1])
        XCTAssertEqual(r.topAlbums.map(\.artist), ["Jamie Paige"])
    }

    func testRewindPageIsInTheAppAndTakesItsData() throws {
        let html = try XCTUnwrap(rewindPage(["title": "</script><b>"]))
        XCTAssertTrue(html.contains(#"window.REWIND = {"title":"\u003c\/script>\u003cb>"}"#))
        XCTAssertFalse(html.contains("__REWIND__"))
    }
}
