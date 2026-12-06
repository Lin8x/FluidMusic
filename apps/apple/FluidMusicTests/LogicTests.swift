import XCTest
@testable import FluidMusic

/// The same expectations as the desktop (Vitest) and Android (JUnit) tests,
/// so all three apps merge and theme identically.
final class LogicTests: XCTestCase {
    private func base() -> SyncedData { SyncedData(profile: SyncedProfile(name: "Sam", color: "#5E5CE6")) }

    func testThemeMathMatchesTheOtherApps() {
        XCTAssertEqual(mix("#5E5CE6", "#FFFFFF", 0.45), "#A6A5F1")
        XCTAssertEqual(mix("#000000", "#FFFFFF", 0.5), "#808080")
        XCTAssertEqual(palette("fluid", [:], light: false).bg, "#141416")
        XCTAssertEqual(palette("fluid", [:], light: true).bg, "#F2F2F7")
        XCTAssertEqual(palette("ember", ["accent": "#112233", "bg": "red"], light: false).accent, "#112233")
        XCTAssertGreaterThan(contrast("#000000", "#FFFFFF"), 20.9)
        let (h, s, l) = hexToHsl("#5E5CE6")
        XCTAssertEqual(hslToHex(h, s, l).count, 7)
    }

    func testLikesMerge() {
        var a = base(), b = base()
        a.likes = ["s|1", "s|2"]
        a.clock = Clock(likes: ["s|1": 10, "s|2": 11], playlists: [:], settings: 0)
        b.likes = ["s|3"]
        b.clock = Clock(likes: ["s|3": 12, "s|2": -20], playlists: [:], settings: 0)
        XCTAssertEqual(merge(a, b).likes.sorted(), ["s|1", "s|3"])
        XCTAssertEqual(merge(b, a).likes.sorted(), ["s|1", "s|3"])
    }

    func testPlaylistsMerge() {
        var a = base(), b = base()
        a.playlists = [Playlist(id: "p1", name: "Old name"), Playlist(id: "p2", name: "Keep")]
        a.clock = Clock(likes: [:], playlists: ["p1": 5, "p2": 5], settings: 0)
        b.playlists = [Playlist(id: "p1", name: "New name", tracks: ["s|1"]), Playlist(id: "p3", name: "From B")]
        b.clock = Clock(likes: [:], playlists: ["p1": 9, "p2": -8, "p3": 7], settings: 0)
        XCTAssertEqual(merge(a, b).playlists.map(\.name), ["New name", "From B"])
    }

    func testReadsDesktopProfileJson() {
        let json = #"{"v":1,"settings":{"theme":"rose","appear":"Light","newThing":1},"likes":["x|1"],"playlists":[]}"#
        let d = JSON.decode(ProfileData.self, json)
        XCTAssertEqual(d?.settings.theme, "rose")
        XCTAssertEqual(d?.settings.streamQ, "Original")
        XCTAssertEqual(d?.likes, ["x|1"])
    }

    @MainActor
    func testAddresses() {
        XCTAssertEqual(normaliseUrl("fluid.home.lan:8920/"), "http://fluid.home.lan:8920")
        XCTAssertEqual(normaliseUrl("  "), "")
        XCTAssertTrue(validToken("fm_" + String(repeating: "a", count: 64)))
        XCTAssertFalse(validToken("fm_short"))
        XCTAssertEqual(formatTime(257), "4:17")
        XCTAssertEqual(SyncEngine.linkDeviceId(code: "K7Q2-M9XD", publicKey: "pk").count, 32)
    }

    func testUpdateChoiceFollowsTheChannel() {
        let list: [(tag: String, draft: Bool, pre: Bool, notes: String)] = [
            ("v0.3.0-beta.1", false, true, "beta"),
            ("v0.2.0", false, false, "stable"),
            ("v0.9.0", true, false, "draft"),
            ("v0.1.0", false, false, "old"),
        ]
        XCTAssertEqual(UpdateEngine.pick(list, current: "0.1.0", beta: false)?.version, "0.2.0")
        XCTAssertEqual(UpdateEngine.pick(list, current: "0.1.0", beta: true)?.version, "0.3.0-beta.1")
        XCTAssertNil(UpdateEngine.pick(list, current: "0.2.0", beta: false))
    }
}
