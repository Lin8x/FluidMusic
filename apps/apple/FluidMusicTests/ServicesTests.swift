import XCTest
@testable import FluidMusic

/// Same expectations as ServicesTest.kt (Android) and services.test.ts (desktop).
final class ServicesTests: XCTestCase {
    func testDefaultsAndOptInServices() {
        let s = Settings()
        XCTAssertTrue(s.usable(ServiceIds.radio))
        XCTAssertTrue(s.usable(ServiceIds.free))
        XCTAssertTrue(s.usable(ServiceIds.youtube))
        XCTAssertEqual(s.servicesToAdd.map(\.id), [ServiceIds.spotify, ServiceIds.soundcloud])
    }

    func testOlderSwitchesStayInStep() {
        var s = Settings()
        s.setService(ServiceIds.free) { $0.on = false }
        XCTAssertFalse(s.discover)
        s.lyricsOnline = false
        XCTAssertFalse(s.usable(ServiceIds.lyrics))
    }

    func testKeysAndExternalRequest() {
        var s = Settings()
        XCTAssertEqual(s.externalRequest("harbor lights")?.youtube, true)
        s.setService(ServiceIds.youtube) { $0.added = true; $0.on = true }
        s.setService(ServiceIds.spotify) { $0.added = true; $0.on = true }
        XCTAssertFalse(s.usable(ServiceIds.spotify))
        s.setService(ServiceIds.spotify) { $0.clientId = "id"; $0.clientSecret = "secret" }
        let r = s.externalRequest(" harbor lights ")
        XCTAssertEqual(r?.q, "harbor lights")
        XCTAssertEqual(r?.youtube, true)
        XCTAssertEqual(r?.spotify, ExternalKey(client_id: "id", client_secret: "secret"))
        XCTAssertNil(r?.soundcloud)
        XCTAssertNil(s.externalRequest("h"))
    }

    func testServicesSurviveSyncFromOtherApps() {
        let fromAndroid = #"{"services":{"radio":{"home":false},"youtube":{"added":true,"on":true}}}"#
        let s = JSON.decode(Settings.self, fromAndroid)!
        XCTAssertFalse(s.onHome(ServiceIds.radio))
        XCTAssertTrue(s.usable(ServiceIds.radio))
        XCTAssertTrue(s.inSearch(ServiceIds.youtube))
        let again = JSON.decode(Settings.self, JSON.encode(s))!
        XCTAssertEqual(again, s)
    }

    func testReadsPlaylists() throws {
        let new = #"{"results":[],"playlists":[{"service":"youtube","id":"PL1","title":"Harbor mix","owner":"Juniper","count":25,"image":null,"url":"https://www.youtube.com/playlist?list=PL1","embed":null}],"sources":[],"lookups":[]}"#
        let r = try JSONDecoder().decode(ExternalResult.self, from: Data(new.utf8))
        XCTAssertEqual(r.playlists?.first?.line, "Playlist · Juniper · YouTube · 25 songs")
        // An older server sends none.
        let old = try JSONDecoder().decode(ExternalResult.self, from: Data(#"{"results":[],"sources":[],"lookups":[]}"#.utf8))
        XCTAssertNil(old.playlists)
        XCTAssertTrue(nameMatches("Café Jazz", "cafe"))
        XCTAssertFalse(nameMatches("Gym", "  "))
        XCTAssertEqual(PlaylistStart(title: "Harbor mix", count: 25, already: 5).toast, "Downloading 20 songs from “Harbor mix” (5 you already have are skipped)…")
    }

    func testOnlinePlaylistSongs() throws {
        let p = ExternalPlaylist(service: "youtube", id: "PL1", title: "Harbor mix", url: "https://www.youtube.com/playlist?list=PL1")
        XCTAssertNil(Settings().playlistRequest(p).key)
        let got = try JSONDecoder().decode(OnlinePlaylist.self, from: Data(#"{"title":null,"count":2,"more":true,"songs":[{"service":"youtube","id":"a","title":"Low Tide","url":"u","score":0}],"lookups":[]}"#.utf8))
        XCTAssertEqual(got.songs.map(\.title), ["Low Tide"])
        XCTAssertEqual(got.more, true)
        XCTAssertTrue(whyNoSongs(ApiError(status: 404, message: "x")).contains("needs an update"))
        XCTAssertEqual(whyNoSongs(ApiError(status: 502, message: "YouTube didn't answer")), "YouTube didn't answer")
    }

    @MainActor
    func testForgetsASearch() {
        let k = SearchKept()
        k.onlyLists = true
        k.extFor = "x"
        k.opened["a"] = OnlinePlaylist(songs: [])
        k.clear()
        XCTAssertFalse(k.onlyLists)
        XCTAssertNil(k.extFor)
        XCTAssertTrue(k.opened.isEmpty)
    }

    func testCopyQuery() {
        let h = ExternalHit(service: "youtube", id: "x", title: "Harbor Lights (2023 Remaster)", artist: "Mira Vale, Juniper", url: "https://example.org")
        XCTAssertEqual(h.copyQuery, "Mira Vale Harbor Lights")
    }

    func testTasteIsTheArtistsYouPlay() {
        func t(_ id: Int64, _ artist: String) -> Track { Track(id: id, title: "Song \(id)", artist: artist, duration_ms: 1000, codec: "FLAC") }
        let tracks = [t(1, "Okon"), t(2, "Mira Vale"), t(3, "Kite"), t(4, "KITE")]
        XCTAssertEqual(tasteArtists(tracks, plays: { $0.id == 2 ? 15 : 0 }), ["Mira Vale", "Kite", "Okon"])
        XCTAssertEqual(tasteArtists(tracks, plays: { $0.id == 2 ? 15 : 0 }, max: 1), ["Mira Vale"])
    }

    /// Same words as the desktop and Android apps.
    func testSaysWhyAnOnlineSongDoesNotPlay() {
        XCTAssertEqual(playProblem("yt-abc_DEF-123", 502, "YouTube took too long"), "YouTube took too long")
        XCTAssertEqual(playProblem("yt-abc_DEF-123", 502, ""), "your server answered 502")
        XCTAssertEqual(playProblem("yt-abc_DEF-123", 404, "song not found"), "your server needs an update to play YouTube songs")
        XCTAssertEqual(playProblem("4f2a", 404, ""), "your server no longer has its link. Search for it again")
    }
}
