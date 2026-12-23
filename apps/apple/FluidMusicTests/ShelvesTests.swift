import XCTest
@testable import FluidMusic

/// Same expectations as the Android and desktop shelf tests.
final class ShelvesTests: XCTestCase {
    private func t(_ id: Int64, album: Int64?, artist: Int64 = 1, title: String) -> Track {
        Track(id: id, album_id: album, artist_id: artist, title: title, artist: "Mira Vale", duration_ms: 180_000, codec: "FLAC")
    }

    func testHomeGrowsWithTheLibrary() {
        XCTAssertEqual(libSize(0), .empty)
        XCTAssertEqual(libSize(1), .one)
        XCTAssertEqual(libSize(11), .few)
        XCTAssertEqual(libSize(12), .many)
    }

    func testAnAlbumNeedsTwoSongs() {
        let tracks = [t(1, album: 10, title: "Harbor Lights"), t(2, album: 10, title: "Low Tide"), t(3, album: 11, title: "Paper Moons")]
        let albums = [Album(id: 10, title: "Tidal", album_artist: "Mira Vale", track_count: 2, duration_ms: 0, cover_track_id: 1),
                      Album(id: 11, title: "Juniper", album_artist: "Mira Vale", track_count: 1, duration_ms: 0, cover_track_id: 3)]
        let items = libraryItems(albums: albums, artists: [], tracks: tracks, playlists: [], liked: [], resolve: { _ in [] }, plays: { $0.id == 3 ? 4 : 0 })
        XCTAssertEqual(items.filter { $0.kind == .album }.map(\.title), ["Tidal"])
        XCTAssertEqual(items.filter { $0.kind == .song }.map(\.title), ["Paper Moons"])
        XCTAssertEqual(sortItems(items, .played).first?.kind, .liked)
        XCTAssertEqual(homeTiles(items).first?.title, "Paper Moons")
        XCTAssertEqual(filterItems(items, .all, query: "tidal").map(\.title), ["Tidal"])
        XCTAssertEqual(availableFilters(items, songCount: 3), [.playlists, .albums, .songs])
    }

    func testASongIsUnderEveryArtist() {
        var both = t(1, album: nil, title: "Together")
        both.artists = [ArtistRef(id: 1, name: "Jamie Paige"), ArtistRef(id: 2, name: "Tobuscus")]
        let solo = t(2, album: nil, title: "Solo")
        XCTAssertEqual(both.allArtists.map(\.id), [1, 2])
        XCTAssertTrue(both.isByArtist(2))
        XCTAssertFalse(solo.isByArtist(2))
        XCTAssertEqual(solo.artistNames, ["Mira Vale"])
    }
}
