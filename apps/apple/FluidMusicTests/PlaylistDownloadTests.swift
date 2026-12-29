import XCTest
@testable import FluidMusic

/// Same expectations as the desktop's playlistDownload.test.ts.
final class PlaylistDownloadTests: XCTestCase {
    private func page(_ id: String) -> String { "https://www.youtube.com/watch?v=" + id.padding(toLength: 11, withPad: "0", startingAt: 0) }
    private func list(_ tracks: [String], _ songs: [OnlineSong]) -> Playlist {
        Playlist(id: "p", name: "Road trip", tracks: tracks, online: OnlineList(url: "https://www.youtube.com/playlist?list=PLabc", server: "s", songs: songs))
    }
    private func here(_ ids: String...) -> (OnlineSong) -> String? {
        { s in ids.first { self.page($0) == s.url }.map { "s|\($0)" } }
    }

    func testKnowsAPlaylistByItsId() {
        XCTAssertEqual(listKey("https://www.youtube.com/playlist?list=PLabc"), listKey("https://music.youtube.com/playlist?list=PLabc&si=x"))
        XCTAssertNotEqual(listKey("https://www.youtube.com/playlist?list=PLabc"), listKey("https://www.youtube.com/playlist?list=PLxyz"))
        XCTAssertEqual(listKey("https://soundcloud.com/someone/sets/road-trip?x=1"), "soundcloud.com/someone/sets/road-trip")
        XCTAssertNil(listKey("nope"))
    }

    func testKeepsThePlaylistOrder() {
        let one = fillPlaylist(list([], ["a", "b", "c"].map { OnlineSong(url: page($0)) }), find: here("b"))
        XCTAssertEqual(one.tracks, ["s|b"])
        let two = fillPlaylist(one, find: here("b", "c"))
        XCTAssertEqual(two.tracks, ["s|b", "s|c"])
        let all = fillPlaylist(two, find: here("a", "b", "c"))
        XCTAssertEqual(all.tracks, ["s|a", "s|b", "s|c"])
        XCTAssertEqual(fillPlaylist(all, find: here("a", "b", "c")), all)
    }

    func testLeavesOutASongYouTookOut() {
        let p = list(["s|mine", "s|b"], [OnlineSong(url: page("a"), key: "s|a"), OnlineSong(url: page("b"), key: "s|b"), OnlineSong(url: page("c"))])
        XCTAssertEqual(fillPlaylist(p) { _ in "s|c" }.tracks, ["s|mine", "s|b", "s|c"])
    }

    func testLooksForNamesAndAddsOnlyNewSongs() {
        let hit = ExternalHit(service: "youtube", id: "a0000000000", title: "New Song", artist: "Someone", duration_ms: 1000, image: nil, url: page("a"), embed: nil)
        XCTAssertEqual(songsToGet([page("a"), page("b")], hits: [hit]),
                       [OnlineSong(url: page("a"), title: "New Song", artist: "Someone", ms: 1000), OnlineSong(url: page("b"))])
        let old = [OnlineSong(url: page("a"), key: "s|a")]
        XCTAssertEqual(moreSongs(old, [OnlineSong(url: page("a")), OnlineSong(url: page("b"))]), old + [OnlineSong(url: page("b"))])
    }

    func testSaysHowItIsGoing() {
        let p = list(["s|a"], [OnlineSong(url: page("a"), key: "s|a"), OnlineSong(url: page("b"))])
        func job(_ state: String) -> SiteJob { SiteJob(id: "1", url: page("b"), video: false, state: state, progress: 0, title: nil, error: nil) }
        XCTAssertEqual(listProgress(p, server: "s", jobs: [job("queued")]), ListProgress(have: 1, total: 2, live: true))
        XCTAssertEqual(listProgress(p, server: "s", jobs: [job("failed")]), ListProgress(have: 1, total: 2, live: false))
        XCTAssertNil(listProgress(p, server: "other", jobs: []))
        XCTAssertEqual(PlaylistStart(title: "Road trip", count: 14, already: 13, total: 14).toast, "Downloading 1 song from “Road trip” (13 you already have are skipped)…")
        XCTAssertEqual(PlaylistStart(title: "Road trip", count: 500, already: 0, total: 812).toast, "Downloading 500 songs from “Road trip”, from its first 500…")
    }

    func testReadsAPlaylistFromAnOlderVersion() throws {
        let p = try JSONDecoder().decode(Playlist.self, from: Data(#"{"id":"p","name":"Old","tracks":["s|1"]}"#.utf8))
        XCTAssertNil(p.online)
    }
}
