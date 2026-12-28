import XCTest
@testable import FluidMusic

/// Same expectations as the Android and desktop SaveSong tests.
final class SaveSongTests: XCTestCase {
    private let url = "https://www.youtube.com/watch?v=abcdefghijk"
    private func song(_ id: String, _ page: String?, title: String = "Low Tide") -> Track {
        Suggestion(id: id, title: title, artist: "Harbor Lights", source: "X", license: "", duration_ms: 200_000, page: page, genres: [], because: "", has_cover: false).track
    }
    private func job(_ state: String, video: Bool = false, progress: Double = 0, duplicate: Bool? = nil) -> SiteJob {
        SiteJob(id: "a", url: "https://youtu.be/abcdefghijk", video: video, state: state, progress: progress, title: nil, error: nil, duplicate: duplicate)
    }
    private func state(_ jobs: [SiteJob] = [], have: Bool = false, ready: Bool? = true) -> SaveState? {
        siteSaveState(url, jobs: jobs, have: have, ready: ready)
    }

    func testKnowsHowEachKindIsSaved() {
        XCTAssertEqual(saveWay(song("yt-abcdefghijk", url)), .site(service: "youtube", url: url))
        XCTAssertEqual(saveWay(song("info-soundcloud-1", "https://soundcloud.com/a/b")), .site(service: "soundcloud", url: "https://soundcloud.com/a/b"))
        XCTAssertEqual(saveWay(song("f1", nil)), .free(id: "f1"))
        XCTAssertNil(saveWay(song("info-spotify-1", "https://open.spotify.com/track/1")))
        var mine = song("f1", nil)
        mine.external = nil
        XCTAssertNil(saveWay(mine))
    }

    func testFollowsTheDownloadAndLeavesTheVideoOutOfIt() {
        XCTAssertEqual(state(), .new)
        XCTAssertEqual(state([job("done", video: true)]), .new)
        XCTAssertEqual(state([job("running", progress: 41.6)])?.label, "Saving 41%")
        XCTAssertEqual(state([job("failed")]), .failed)
        XCTAssertEqual(state([job("done")]), .saved)
        XCTAssertEqual(state([job("done", duplicate: true)]), .have)
        XCTAssertEqual(state(have: true), .have)
        XCTAssertEqual(state(ready: false), .off)
        XCTAssertNil(state(ready: nil))
    }

    func testKnowsASongYouAlreadyHave() {
        var mine = song("x", nil)
        mine.external = nil
        XCTAssertNotNil(ownedCopy(song("yt-abcdefghijk", url, title: "Harbor Lights - Low Tide (Official Video)"), in: [mine]))
        XCTAssertNil(ownedCopy(song("yt-abcdefghijk", url, title: "Low Tide (Live)"), in: [mine]))
        mine.title = "Another name"
        XCTAssertNil(ownedCopy(song("yt-abcdefghijk", url), in: [mine]))
        mine.source = "https://youtu.be/abcdefghijk"
        XCTAssertNotNil(ownedCopy(song("yt-abcdefghijk", url), in: [mine]))
    }
}
