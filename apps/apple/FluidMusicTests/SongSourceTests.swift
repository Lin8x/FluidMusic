import XCTest
@testable import FluidMusic

/// Same expectations as SongFieldsTest.kt (Android) and InfoPanel.test.ts (desktop).
final class SongSourceTests: XCTestCase {
    private func found(_ source: String, artist: String? = nil, album: String? = nil, link: String? = nil) -> FoundSong {
        FoundSong(source: source, title: "Low Tide", artist: artist, album: album, cover: nil, link: link)
    }

    func testPickingFieldByField() {
        let results = [
            found("YouTube", artist: "Harbor Lights VEVO", link: "https://youtu.be/dQw4w9WgXcQ"),
            found("iTunes", artist: "Harbor Lights", album: "Salt"),
            found("Deezer", artist: "harbor lights", album: "Salt (Deluxe)"),
        ]
        let artists = SongFields.choices(results, current: "Harbor Lights") { $0.artist }
        XCTAssertEqual(artists.map(\.value), ["Harbor Lights VEVO"])
        let titles = SongFields.choices(results, current: "") { $0.title }
        XCTAssertEqual(titles.first?.from, ["YouTube", "iTunes", "Deezer"])
        XCTAssertEqual(SongFields.choices(results, current: "") { $0.album }.map(\.value), ["Salt", "Salt (Deluxe)"])
        var f = SongFields()
        f = f.with(results[0])
        XCTAssertEqual(f.source, "https://youtu.be/dQw4w9WgXcQ")
        XCTAssertEqual(f.changes(SongFields())["source"] as? String, "https://youtu.be/dQw4w9WgXcQ")
    }

    func testNamesTheSourceSite() {
        XCTAssertEqual(sourceName("https://www.youtube.com/watch?v=x"), "YouTube")
        XCTAssertEqual(sourceName("https://music.youtube.com/watch?v=x"), "YouTube Music")
        XCTAssertEqual(sourceName("https://m.soundcloud.com/a/b"), "SoundCloud")
        XCTAssertEqual(sourceName("https://example.org/x"), "example.org")
    }

    func testInfoForASongOnline() {
        let long = "Harbor Lights - Low Tide (Live at the Pier, Extended Midnight Version) [Official Video]"
        let t = ExternalHit(service: "youtube", id: "abc", title: long, artist: "Harbor Lights", duration_ms: 213_000, url: "https://www.youtube.com/watch?v=abc").infoTrack
        // What the search found shows right away, with the whole title.
        let first = SongInfoRows.details(t)
        XCTAssertEqual(first.map(\.0), ["Title", "Artist", "Length", "Found on"])
        XCTAssertEqual(first.first?.1, long)
        let d = Dictionary(uniqueKeysWithValues: SongInfoRows.online(t, OnlineAbout(title: long, track: "Low Tide", channel: "Pier Sessions", album: "Salt")))
        XCTAssertEqual(d["Song"], "Low Tide")
        XCTAssertEqual(d["Uploaded by"], "Pier Sessions")
        XCTAssertEqual(d["Album"], "Salt")
        XCTAssertFalse(SongInfoRows.online(t, OnlineAbout(channel: "Harbor Lights")).contains { $0.0 == "Uploaded by" })
        XCTAssertTrue(hasAbout("https://soundcloud.com/a/b"))
        XCTAssertFalse(hasAbout("https://open.spotify.com/track/x"))
        XCTAssertFalse(hasAbout(nil))
    }
}
