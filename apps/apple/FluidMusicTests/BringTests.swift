import XCTest
@testable import FluidMusic

/// Same expectations as the desktop's bring.test.ts.
final class BringTests: XCTestCase {
    private func yt(_ id: String) -> String { "https://www.youtube.com/watch?v=\(id)" }
    private func item(_ title: String, id: Int64? = nil, url: String? = nil) -> ImportItem { ImportItem(title: title, artist: "Mira", url: url, track_id: id) }
    private func hit(_ id: String) -> ExternalHit {
        ExternalHit(service: "youtube", id: id, title: "Found", artist: "Them", duration_ms: 1000, image: nil, url: yt(id), embed: nil)
    }
    private func add(_ d: ProfileData, _ r: ImportResult, from: String? = nil) -> Brought {
        var n = d.playlists.count
        return addImport(d, r, server: "s", from: from, likesName: "Liked") {
            n += 1
            return "id\(n)"
        }
    }
    private var road: ImportResult {
        ImportResult(format: "CSV", playlists: [ImportPlaylist(name: "Road", items: [item("Glass", id: 7), item("Tide"), item("Neon", url: yt("abc_DEF-123"))])])
    }

    func testKeepsEverySong() {
        let got = add(ProfileData(), road)
        XCTAssertEqual(got.playlists, 1)
        XCTAssertEqual(got.songs, 3)
        XCTAssertEqual(got.open, got.data.playlists[0].id)
        XCTAssertEqual(got.data.playlists[0].tracks, ["s|7"])
        XCTAssertEqual(got.data.playlists[0].online?.songs.map(\.waiting), [false, true, false])
    }

    func testAddsOnlyWhatsNewTheSecondTime() {
        var found = add(ProfileData(), road).data
        // Its songs were found meanwhile.
        let songs = found.playlists[0].online!.songs.map { $0.waiting ? $0.settled(hit("tide_-tide1")) : $0 }
        found.playlists[0].online?.songs = songs
        let more = ImportResult(format: "CSV", playlists: [ImportPlaylist(name: "Road", items: road.playlists[0].items + [item("Extra")])])
        let twice = add(found, more).data
        XCTAssertEqual(twice.playlists.count, 1)
        XCTAssertEqual(twice.playlists[0].online?.songs.map(\.title), [nil, "Tide", "Neon", "Extra"])
        XCTAssertEqual(twice.playlists[0].tracks, ["s|7"])
        XCTAssertEqual(undoImport(twice, before: found, liked: false).playlists, found.playlists)
    }

    func testKeepsPlaylistsWithoutAPageApart() {
        let r = ImportResult(format: "CSV", playlists: [ImportPlaylist(name: "A", items: [item("One")]), ImportPlaylist(name: "B", items: [item("Two")])])
        XCTAssertEqual(add(ProfileData(), r).data.playlists.map(\.name), ["A", "B"])
    }

    func testLikesTheSongsYouHave() {
        var before = ProfileData()
        before.likes = ["s|1"]
        let d = add(before, ImportResult(format: "Spotify", likes: [item("Glass", id: 7), item("Tide")])).data
        XCTAssertEqual(d.likes, ["s|7", "s|1"])
        XCTAssertEqual(d.playlists.map(\.name), ["Liked"])
        XCTAssertEqual(d.playlists[0].online?.songs.count, 2)
        let undone = undoImport(d, before: before, liked: true)
        XCTAssertEqual(undone.likes, ["s|1"])
        XCTAssertTrue(undone.playlists.isEmpty)
    }

    func testPlaysAServicesPlaylistInItsOwnPlayer() {
        XCTAssertEqual(pageOf("https://w.soundcloud.com/player/?url=" + encodePart("https://soundcloud.com/a/sets/b")), "https://soundcloud.com/a/sets/b")
        let r = ImportResult(format: "Spotify", playlists: [ImportPlaylist(name: "Mix", player: "https://open.spotify.com/embed/playlist/37i9")])
        let p = add(ProfileData(), r, from: "https://open.spotify.com/playlist/37i9?si=x").data.playlists[0]
        XCTAssertEqual(playerOf(p), OwnPlayer(service: "spotify", src: "https://open.spotify.com/embed/playlist/37i9"))
        XCTAssertNil(playerOf(Playlist(id: "x", name: "x", online: OnlineList(url: "https://evil.example/playlist/1", server: "s"))))
        XCTAssertNil(playerOf(Playlist(id: "x", name: "x", online: OnlineList(url: "import:x", server: "s"))))
    }

    func testSongsAreWaitingThenFoundOrMissing() {
        let s = OnlineSong(item("Tide"), server: "s")
        XCTAssertEqual(s.settled(hit("abc_DEF-123")), OnlineSong(url: yt("abc_DEF-123"), title: "Tide", artist: "Mira", ms: 1000))
        let none = s.settled(nil)
        XCTAssertTrue(none.missing && !none.waiting)
        // Google Takeout knows only the video.
        let bare = OnlineSong(ImportItem(title: "", url: yt("abc_DEF-123")), server: "s")
        XCTAssertTrue(bare.waiting)
        XCTAssertEqual(bare.settled(hit("abc_DEF-123")).title, "Found")
    }

    func testSongsFromYoutubeStandInThePlaylistsOrder() {
        let songs = [OnlineSong(url: yt("aaaaaaaaaaa"), title: "A"), OnlineSong(url: "x:1", key: "s|1"), OnlineSong(url: yt("bbbbbbbbbbb"), title: "B"),
                     OnlineSong(url: "find:C", title: "C"), OnlineSong(url: "x:2", key: "s|2")]
        let p = Playlist(id: "p", name: "Road", tracks: ["s|1", "s|2", "s|mine"], online: OnlineList(url: "import:road", server: "s", songs: songs))
        func track(_ t: String) -> Track {
            ExternalHit(service: "youtube", id: t, title: t, artist: nil, duration_ms: nil, image: nil, url: yt(t), embed: nil).youtubeTrack
        }
        let mine = ["s|1": track("T1"), "s|2": track("T2")]
        let rows = rowsOf(p, find: { mine[$0] }) { s, _ in track(s.title!) }
        XCTAssertEqual(rows.map { $0.t.title }, ["A", "T1", "B", "T2"])
        XCTAssertEqual(rows.map(\.at), [nil, 0, nil, 1])
    }

    func testWritesNamesLikeTheOtherApps() {
        // What encodeURIComponent makes of it.
        XCTAssertEqual(encodePart("don't (stop)! ~*/é+"), "don't%20(stop)!%20~*%2F%C3%A9%2B")
    }

    func testTheRisksAreAcceptedOnce() throws {
        XCTAssertFalse(Settings().risksAccepted)
        // As the desktop app writes it, and it survives being saved here.
        let s = try JSONDecoder().decode(Settings.self, from: Data(#"{"importAccepted":{"v":1,"at":1767139200000}}"#.utf8))
        XCTAssertTrue(s.risksAccepted)
        XCTAssertTrue(try JSONDecoder().decode(Settings.self, from: JSONEncoder().encode(s)).risksAccepted)
    }

    func testReadsTheServersAnswer() throws {
        let f = try JSONDecoder().decode(FoundSongs.self, from: Data(#"{"songs":[null,{"service":"youtube","id":"x","title":"T","artist":null,"duration_ms":null,"image":null,"url":"u","embed":null}],"lookups":[]}"#.utf8))
        XCTAssertNil(f.songs[0])
        XCTAssertEqual(f.songs[1]?.title, "T")
    }

    func testOnePlayerForManyVideos() {
        XCTAssertEqual(YoutubeList(title: "x", videos: ["a", "b", "c"]).src, "https://www.youtube.com/embed/a?autoplay=1&playsinline=1&playlist=b,c")
        XCTAssertEqual(YoutubeList(title: "x", videos: ["a"]).src, "https://www.youtube.com/embed/a?autoplay=1&playsinline=1")
    }
}
