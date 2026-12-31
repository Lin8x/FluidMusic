import XCTest
@testable import FluidMusic

/// The same expectations as the Android (LinkingTest.kt) and desktop tests.
final class LinkingTests: XCTestCase {
    private func request(_ id: String) -> LinkRequest { LinkRequest(id: id, name: "Test phone", kind: "phone", wants: "full", digits: "417 902") }

    func testARequestFromBeforeTheCodeIsNotOffered() {
        XCTAssertNil(newRequest(before: ["old"], now: [request("old")]))
        XCTAssertEqual(newRequest(before: ["old"], now: [request("old"), request("new")])?.id, "new")
    }

    func testAsksForThePinAgainOnlyAfterTheTimeSet() {
        XCTAssertFalse(asksAgain(away: .seconds(299), minutes: 5))
        XCTAssertTrue(asksAgain(away: .seconds(300), minutes: 5))
        XCTAssertFalse(asksAgain(away: .seconds(1_000_000), minutes: 0))
    }

    func testDownloadsStayFiledWhenTheAddressChanges() {
        let c = ServerConn(url: "http://127.0.0.1:5000", token: "t", linked: true, key: "http://192.168.1.20:8920")
        XCTAssertEqual(KeptLibrary.key(c), "http://192.168.1.20:8920")
        XCTAssertEqual(KeptLibrary.key(ServerConn(url: "http://192.168.1.20:8920", token: "t")), "http://192.168.1.20:8920")
    }

    func testASavedConnectionFromBeforeLinkingStillOpens() throws {
        let c = try JSONDecoder().decode(ServerConn.self, from: Data(#"{"url":"http://192.168.1.20:8920","token":"t"}"#.utf8))
        XCTAssertNil(c.linked)
        XCTAssertEqual(c.filed, "http://192.168.1.20:8920")
    }

    func testOnlyAServersCodeCounts() {
        XCTAssertTrue(isInvite("fluidmusic://link?v=1&k=1"))
        XCTAssertFalse(isInvite("https://example.com"))
    }

    func testReadsAnAnnouncementAndWhatWasFound() throws {
        let h = LanBrowser.hint(["id": "abc", "name": "Den Shelf", "version": "1.0", "app": "1"], service: "x")
        XCTAssertEqual(h, LanHint(id: "abc", name: "Den Shelf", version: "1.0", app: true, urls: []))
        XCTAssertEqual(LanBrowser.hint(["id": ""], service: "x").id, "x")
        let d = try JSONDecoder().decode([NearbyDevice].self, from: Data(#"[{"id":"abc","name":"Den Shelf","url":"","version":"1.0","app":true,"reachable":false}]"#.utf8))
        XCTAssertEqual(d.first?.reachable, false)
    }

    func testReadsWhatTheServerSends() throws {
        let d = try JSONDecoder().decode([LinkedDevice].self, from: Data(#"[{"id":"d1","name":"Test tablet","kind":"tablet","permission":"full","key":"Software key","approved_by":"this server","added_at":1,"last_seen":null,"route":null}]"#.utf8))
        XCTAssertEqual(d.first?.name, "Test tablet")
        XCTAssertNil(d.first?.route)
        let t = try JSONDecoder().decode([LinkTest].self, from: Data(#"[{"ok":null,"what":"VPN","note":"Not set up. That’s fine."}]"#.utf8))
        XCTAssertNil(t.first?.ok)
    }
}
