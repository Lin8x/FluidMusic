import XCTest
@testable import FluidMusic

/// Same expectations as ServicesTest.kt (Android) and services.test.ts (desktop).
final class ServicesTests: XCTestCase {
    func testDefaultsAndOptInServices() {
        let s = Settings()
        XCTAssertTrue(s.usable(ServiceIds.radio))
        XCTAssertTrue(s.usable(ServiceIds.free))
        XCTAssertFalse(s.usable(ServiceIds.youtube))
        XCTAssertEqual(s.servicesToAdd.map(\.id), [ServiceIds.youtube, ServiceIds.spotify, ServiceIds.soundcloud])
    }

    func testOlderSwitchesStayInStep() {
        var s = Settings()
        s.setService(ServiceIds.free) { $0.on = false }
        XCTAssertFalse(s.discover)
        s.lyricsOnline = false
        XCTAssertFalse(s.usable(ServiceIds.lyrics))
    }

    func testKeysAndExternalRequest() {
        var s = Settings()
        XCTAssertNil(s.externalRequest("harbor lights"))
        s.setService(ServiceIds.youtube) { $0.added = true; $0.on = true }
        s.setService(ServiceIds.spotify) { $0.added = true; $0.on = true }
        XCTAssertFalse(s.usable(ServiceIds.spotify))
        s.setService(ServiceIds.spotify) { $0.clientId = "id"; $0.clientSecret = "secret" }
        let r = s.externalRequest(" harbor lights ")
        XCTAssertEqual(r?.q, "harbor lights")
        XCTAssertEqual(r?.youtube, true)
        XCTAssertEqual(r?.spotify, ExternalKey(client_id: "id", client_secret: "secret"))
        XCTAssertNil(r?.soundcloud)
        XCTAssertNil(s.externalRequest("h"))
    }

    func testServicesSurviveSyncFromOtherApps() {
        let fromAndroid = #"{"services":{"radio":{"home":false},"youtube":{"added":true,"on":true}}}"#
        let s = JSON.decode(Settings.self, fromAndroid)!
        XCTAssertFalse(s.onHome(ServiceIds.radio))
        XCTAssertTrue(s.usable(ServiceIds.radio))
        XCTAssertTrue(s.inSearch(ServiceIds.youtube))
        let again = JSON.decode(Settings.self, JSON.encode(s))!
        XCTAssertEqual(again, s)
    }

    func testCopyQuery() {
        let h = ExternalHit(service: "youtube", id: "x", title: "Harbor Lights (2023 Remaster)", artist: "Mira Vale, Juniper", url: "https://example.org")
        XCTAssertEqual(h.copyQuery, "Mira Vale Harbor Lights")
    }
}
