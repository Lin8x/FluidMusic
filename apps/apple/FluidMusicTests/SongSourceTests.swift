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
}
