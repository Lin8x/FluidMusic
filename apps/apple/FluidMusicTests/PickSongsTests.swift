import XCTest
@testable import FluidMusic

/// Downloading several songs, or everything by an artist. The same rules as the desktop app's.
final class PickSongsTests: XCTestCase {
    private func hit(_ service: String, _ id: String, _ title: String) -> ExternalHit {
        ExternalHit(service: service, id: id, title: title, artist: "Harbor Lights", duration_ms: 200_000, image: nil, url: "https://\(service).example/\(id)", embed: nil)
    }
    private func song(_ title: String, _ date: String, hit: ExternalHit? = nil, known: Bool = true) -> ArtistSong {
        let c = CatalogueSong(title: title, artist: "Harbor Lights", release: title, date: date, duration_ms: 200_000, rank: 0, image: "", url: "https://deezer.example/\(title)")
        return ArtistSong(id: title, title: title, artist: "Harbor Lights", release: nil, date: date, duration_ms: 200_000, hit: hit, song: known ? c : nil)
    }

    func testTakesEverythingByAnArtistYouDontHave() {
        let list = [
            song("Low Tide", "2026-01-01", hit: hit("youtube", "a", "Low Tide")),
            song("Breakwater", "2026-01-02", hit: hit("spotify", "b", "Breakwater")),
            song("Undertow (Live)", "2026-01-03"),
            song("Free", "2026-01-05", known: false),
        ]
        let all = allToGet(list, originals: false)
        XCTAssertEqual(all.map(\.title), ["Undertow (Live)", "Breakwater", "Low Tide"])
        // Spotify's can't be saved, so that one is found by name.
        XCTAssertEqual(all.map(\.url), [nil, nil, "https://youtube.example/a"])
        XCTAssertEqual(allToGet(list, originals: true).map(\.title), ["Breakwater", "Low Tide"])
    }

    @MainActor
    func testPicksAndUnpicks() {
        let p = SongPicker()
        let a = SongPick(key: "a", song: SongToGet(title: "Low Tide"))
        let b = SongPick(key: "b", song: SongToGet(title: "Breakwater"))
        p.start { [a, b] }
        p.flip(a.key, a.song)
        XCTAssertEqual(p.picked, [a])
        p.flip(a.key, a.song)
        XCTAssertEqual(p.picked, [])
        p.set(p.pickable)
        XCTAssertEqual(p.picked, [a, b])
        p.stop()
        XCTAssertEqual(p.pickable, [])
    }

    func testSaysWhatStarted() {
        XCTAssertEqual(songsLine(2, already: 1), "Downloading 2 songs (1 you already have is skipped)…")
        XCTAssertEqual(songsLine(0, already: 3), "You already have those songs")
        XCTAssertEqual(songsLine(0, already: 0), "Those songs are already downloading")
    }

    func testReadsADownloadFoundByName() throws {
        let j = try JSONDecoder().decode(SiteJob.self, from: Data(#"{"id":"1","url":"","video":false,"state":"running","progress":0,"wanted":{"title":"Low Tide","artist":"Harbor Lights"}}"#.utf8))
        XCTAssertEqual(j.name, "Low Tide")
        XCTAssertEqual(j.line, "Finding it…")
    }
}
