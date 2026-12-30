import XCTest
@testable import FluidMusic

/// Same expectations as the desktop's playlistAlbum.test.ts.
final class PlaylistAlbumTests: XCTestCase {
    private func song(_ id: Int64, _ names: String...) -> Track {
        var t = Track(id: id, duration_ms: 1000, codec: "flac")
        t.title = "Song \(id)"
        t.artist = names.isEmpty ? nil : names.joined(separator: " & ")
        t.artists = names.enumerated().map { ArtistRef(id: Int64($0.offset + 1), name: $0.element) }
        return t
    }

    func testIsByTheArtistOnEverySongOrVarious() {
        XCTAssertEqual(albumArtist([song(1, "Mira Vale"), song(2, "Low Tide", "Mira Vale")]), "Mira Vale")
        XCTAssertEqual(albumArtist([song(1, "Mira Vale"), song(2, "Low Tide")]), "Various Artists")
        XCTAssertEqual(albumArtist([song(1)]), "Various Artists")
        XCTAssertEqual(albumArtist([]), "Various Artists")
    }

    func testSaysWhichOnlinePlaylistItCameFrom() {
        let url = "https://www.youtube.com/playlist?list=PLabc"
        let p = Playlist(id: "p", name: "Road trip", tracks: ["s|2", "s|1"],
                         online: OnlineList(url: url, server: "s", songs: [OnlineSong(url: "a", key: "s|1"), OnlineSong(url: "b")]))
        let list = [song(2, "x"), song(1, "x")]
        XCTAssertEqual(albumRequest(p, list, title: " Road trip ", artist: "x", server: "s"),
                       PlaylistToAlbum(title: "Road trip", artist: "x", tracks: [2, 1], url: url, pages: [.init(url: "a", track: 1), .init(url: "b")]))
        // Downloaded on another server: only the songs.
        XCTAssertEqual(albumRequest(p, list, title: "Road trip", artist: "x", server: "other"), PlaylistToAlbum(title: "Road trip", artist: "x", tracks: [2, 1]))
    }
}
