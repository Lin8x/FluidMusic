import XCTest
@testable import FluidMusic

/// The same expectations as the Android (JUnit) tests.
final class KeptLibraryTests: XCTestCase {
    private let url = FileManager.default.temporaryDirectory.appendingPathComponent("kept-\(UUID().uuidString).json")

    override func tearDown() { try? FileManager.default.removeItem(at: url) }

    private func track(_ id: Int64, album: Int64?, no: Int?) -> Track {
        JSON.decode(Track.self, #"{"id":\#(id),"title":"Song \#(id)","artist":"Harbor Lights","artist_id":7,"duration_ms":1000,"codec":"FLAC""#
            + (album.map { #","album_id":\#($0)"# } ?? "") + (no.map { #","track_no":\#($0)"# } ?? "") + "}")!
    }

    private var lib: KeptLibrary {
        KeptLibrary(server: "https://music.example",
                    health: Health(ok: true, id: "srv", name: "Home", version: "1", onion_address: nil, transcoding: false),
                    me: Me(id: 1, name: "sam", role: "admin"),
                    albums: [Album(id: 1, title: "Low Tide", album_artist_id: 7, track_count: 2, duration_ms: 2000)],
                    artists: [Artist(id: 7, name: "Harbor Lights", album_count: 1, track_count: 3)],
                    tracks: [track(12, album: 1, no: 2), track(11, album: 1, no: 1), track(13, album: nil, no: nil)])
    }

    func testOpensAsItWasLastSeenOnlyForItsServer() throws {
        XCTAssertNil(KeptLibrary.read(url, server: "https://music.example"))
        try lib.write(url)
        let k = KeptLibrary.read(url, server: "https://music.example")
        XCTAssertEqual(k?.tracks, lib.tracks)
        XCTAssertEqual(k?.health.id, "srv")
        XCTAssertNil(KeptLibrary.read(url, server: "https://other.example"))
    }

    func testThisDevicesLibraryKeepsItsPlaceWhenItsAddressChanges() {
        XCTAssertEqual(KeptLibrary.key(ServerConn(url: "http://127.0.0.1:4001", token: "a", local: true)), KeptLibrary.thisDevice)
        XCTAssertEqual(KeptLibrary.key(ServerConn(url: "https://music.example", token: "a")), "https://music.example")
    }

    func testPagesFromTheLibraryHere() {
        let l = lib
        XCTAssertEqual(albumIn(1, albums: l.albums, tracks: l.tracks)?.tracks.map(\.id), [11, 12])
        XCTAssertNil(albumIn(2, albums: l.albums, tracks: l.tracks))
        XCTAssertEqual(artistIn(7, artists: l.artists, albums: l.albums, tracks: l.tracks)?.tracks.count, 3)
        XCTAssertNil(artistIn(8, artists: l.artists, albums: l.albums, tracks: l.tracks))
    }

    func testTriesTheServerAgainLessOften() {
        XCTAssertEqual([0, 1, 9].map(retryWait), [3, 6, 60])
    }
}
