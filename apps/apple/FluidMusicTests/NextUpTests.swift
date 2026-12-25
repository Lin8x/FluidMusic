import XCTest
@testable import FluidMusic

/// Same expectations as the desktop's nextUp.test.ts and Android's NextUpTest.kt.
final class NextUpTests: XCTestCase {
    private func song(_ id: Int, _ artist: String = "Harbor Lights", _ genre: String = "Indie") throws -> Track {
        let text = #"{"id":\#(id),"title":"Song \#(id)","artist":"\#(artist)","genre":"\#(genre)","duration_ms":200000,"codec":"FLAC"}"#
        return try JSONDecoder().decode(Track.self, from: Data(text.utf8))
    }

    private func hit(_ id: String, _ title: String, _ artist: String = "Harbor Lights", ms: Int64 = 200_000) -> ExternalHit {
        ExternalHit(service: "youtube", id: id, title: title, artist: artist, duration_ms: ms, image: nil, url: "https://www.youtube.com/watch?v=\(id)", embed: nil)
    }

    func testStartsWithSimilarSongsFromItsPlaylists() throws {
        let list = [try song(1), try song(2, "Someone", "Jazz"), try song(3, "Someone", "Jazz"), try song(4), try song(5), try song(6, "Other", "indie, rock")]
        let next = goOnWith(list[0], library: list, inPlaylist: { [1, 3, 5].contains($0.id) }, mix: { $0 })
        XCTAssertEqual(next.map(\.id), [5, 4, 6, 3, 2])
    }

    func testPicksANewSongByTheArtist() {
        let hits = [hit("a", "Everything", ms: 3_600_000), hit("b", "Their Song", "Nobody"), hit("c", "Harbor Lights - Had It (Official Video)"),
                    hit("d", "Tried"), hit("e", "Brand New")]
        XCTAssertEqual(firstNewSong("Harbor Lights", hits, mine: ["Had It"], tried: ["d"])?.id, "e")
        XCTAssertNil(firstNewSong("Someone Else", hits, mine: []))
    }

    func testPutsASongInThePlayOrder() {
        XCTAssertEqual(orderWith([2, 0, 1], at: 1, pos: 2), [3, 0, 1, 2])
        XCTAssertEqual(orderWith([2, 0, 1], at: 0, pos: 1), [3, 0, 1, 2])
    }

    func testSettingsAreOnUntilTurnedOff() throws {
        let old = try JSONDecoder().decode(Settings.self, from: Data("{}".utf8))
        XCTAssertTrue(old.autoplay && old.nextDownload && old.nextLoop)
        XCTAssertFalse(old.backRestarts)
        let off = try JSONDecoder().decode(Settings.self, from: Data(#"{"autoplay":false,"nextLoop":false,"backRestarts":true}"#.utf8))
        XCTAssertFalse(off.autoplay || off.nextLoop)
        XCTAssertTrue(off.backRestarts)
    }
}
