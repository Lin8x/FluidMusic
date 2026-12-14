import XCTest
@testable import FluidMusic

/// Same expectations as PluginsTest.kt (Android) and plugins.test.ts (desktop).
final class PluginsTests: XCTestCase {
    func testStatus() {
        XCTAssertEqual(pluginStatus(PluginView(id: "demo", name: "Demo", on: true)).1, .on)
        XCTAssertEqual(pluginStatus(PluginView(id: "demo", name: "Demo")).0, "Off")
        XCTAssertEqual(pluginStatus(PluginView(id: "demo", name: "Demo", crashes: 3, error: "took too long")).1, .stopped)
        let needs = PluginView(id: "demo", name: "Demo", on: true, settings: [PluginField(key: "url", label: "Address")])
        XCTAssertEqual(pluginStatus(needs).1, .waiting)
    }

    func testOnlySendsKeysThatAreOnAndComplete() {
        var s = Settings()
        XCTAssertNil(s.importRequest("https://www.deezer.com/playlist/1").spotify)
        XCTAssertEqual(s.importRequest(" https://www.deezer.com/playlist/1 ").url, "https://www.deezer.com/playlist/1")
        s.setService(ServiceIds.spotify) { $0.added = true; $0.on = true; $0.clientId = " id "; $0.clientSecret = "secret" }
        XCTAssertEqual(s.importRequest("https://open.spotify.com/playlist/x").spotify, ExternalKey(client_id: "id", client_secret: "secret"))
        s.setService(ServiceIds.spotify) { $0.on = false }
        XCTAssertNil(s.importRequest("https://open.spotify.com/playlist/x").spotify)
    }

    func testLinks() {
        XCTAssertTrue(isLink("https://www.deezer.com/playlist/123"))
        XCTAssertFalse(isLink("http://example.org/x"))
        XCTAssertFalse(isLink("harbor lights"))
    }

    func testReadsTheServersList() throws {
        let text = ##"{"installed":[{"id":"links","name":"Playlist links","by":"FluidMusic","version":"1.0.0","kind":"Import","about":"x","perms":["Network: deezer.com"],"reviewed":true,"installed":true,"on":true,"crashes":0,"error":null,"settings":[],"color":"#FF3B30"}],"catalog":[]}"##
        let l = try JSONDecoder().decode(PluginList.self, from: Data(text.utf8))
        XCTAssertEqual(l.installed.first?.kind, "Import")
        XCTAssertEqual(l.installed.first?.on, true)
    }
}
