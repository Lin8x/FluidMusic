import XCTest
@testable import FluidMusic

/// Same expectations as the Android and desktop download tests.
final class SiteDownloadsTests: XCTestCase {
    private func job(_ id: String, _ state: String, progress: Double = 0, error: String? = nil) -> SiteJob {
        SiteJob(id: id, url: "https://x.example/\(id)", video: false, state: state, progress: progress, title: nil, error: error)
    }

    func testListsWhatIsOnItsWayInTheOrderItRuns() {
        // Newest first, as the server sends them.
        let jobs = [job("third", "queued"), job("second", "queued"), job("bad", "failed"), job("now", "running"), job("old", "done")]
        XCTAssertEqual(pendingJobs(jobs).map(\.id), ["now", "second", "third", "bad"])
    }

    func testSaysHowADownloadIsGoing() {
        XCTAssertEqual(job("a", "queued").line, "Waiting…")
        XCTAssertEqual(job("a", "running", progress: 41.6).line, "41%")
        XCTAssertEqual(job("a", "failed", error: "nope").line, "nope")
    }

    func testReadsTheServersList() throws {
        let text = #"{"tool":{"on":true},"jobs":[{"id":"a","url":"https://x.example/v","video":false,"state":"running","progress":12.5,"title":"New Song","error":null,"path":null,"duplicate":false}]}"#
        let r = try JSONDecoder().decode(SiteJobs.self, from: Data(text.utf8))
        let jobs = r.jobs
        // This one can't stop them for a while.
        XCTAssertNil(r.paused)
        XCTAssertEqual(try JSONDecoder().decode(SiteJobs.self, from: Data(#"{"jobs":[],"paused":true}"#.utf8)).paused, true)
        XCTAssertEqual(jobs.first?.name, "New Song")
        XCTAssertEqual(jobs.first?.live, true)
    }
}
