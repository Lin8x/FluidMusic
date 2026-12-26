import XCTest
@testable import FluidMusic

/// What the "Delete artist" sheet says goes and stays. Same cases as DeleteArtistTest.kt (Android).
final class DeleteArtistTests: XCTestCase {
    private func detail(onAlbum: Int) throws -> ArtistDetail {
        try JSONDecoder().decode(ArtistDetail.self, from: Data("""
        {"artist": {"id": 1, "name": "Harbor Lights", "album_count": 1, "track_count": 2},
         "albums": [{"id": 1, "title": "Salt", "track_count": \(onAlbum), "duration_ms": 0}],
         "tracks": [
           {"id": 7, "album_id": 1, "title": "Low Tide", "duration_ms": 1, "codec": "MP3", "artists": [{"id": 1, "name": "Harbor Lights"}]},
           {"id": 8, "album_id": 1, "title": "Both", "duration_ms": 1, "codec": "MP3",
            "artists": [{"id": 1, "name": "Harbor Lights"}, {"id": 2, "name": "Mira Vale"}]}]}
        """.utf8))
    }

    func testNamesTheSongsWithOtherArtists() throws {
        XCTAssertEqual(try detail(onAlbum: 2).shared.map(\.id), [8])
    }

    func testCountsSongsByOthersThatStay() throws {
        XCTAssertEqual(try detail(onAlbum: 2).songsByOthers, 0)
        XCTAssertEqual(try detail(onAlbum: 5).songsByOthers, 3)
    }

    func testAsksWithTheNumberOfSongs() throws {
        let ask = DeleteAsk.artist(try detail(onAlbum: 2))
        XCTAssertEqual(ask.question, "Delete Harbor Lights and all 2 songs?")
        XCTAssertEqual(ask.button, "Delete 2 songs")
    }
}
