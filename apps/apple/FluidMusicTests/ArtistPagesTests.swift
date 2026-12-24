import XCTest
@testable import FluidMusic

/// Same expectations as ArtistPagesTest.kt (Android) and artistPages.test.ts (desktop).
final class ArtistPagesTests: XCTestCase {
    private func names(_ parts: [NamePart]) -> [String] { parts.compactMap { $0.to?.name } }
    private func text(_ parts: [NamePart]) -> String { parts.map(\.text).joined() }

    func testLeavesOutWhatYouTubeAdds() {
        XCTAssertEqual(plainName("Tide Pool - Topic"), "Tide Pool")
        XCTAssertEqual(plainName("OkonVEVO"), "Okon")
        XCTAssertEqual(plainName("Vevo"), "Vevo")
        XCTAssertEqual(artistNameKey("Okon - Topic"), artistNameKey("okon"))
        XCTAssertEqual(artistNameKey("Salt & Flats"), artistNameKey("Sált and Flats"))
        XCTAssertNotEqual(artistNameKey("!!!"), artistNameKey("???"))
    }

    func testOpensEachNameOnItsOwn() {
        let parts = nameParts("Tide Pool, Okon feat. Salt Flats")
        XCTAssertEqual(names(parts), ["Tide Pool", "Okon", "Salt Flats"])
        XCTAssertEqual(text(parts), "Tide Pool, Okon feat. Salt Flats")
        XCTAssertEqual(names(nameParts("Low Tide (feat. Okon)")), ["Low Tide", "Okon"])
        // One artist with a comma in the name.
        XCTAssertEqual(names(nameParts("Tyler, the Creator")), ["Tyler, the Creator"])
        // "&" tells two artists apart only when you have one of them.
        XCTAssertEqual(names(nameParts("Okon & Tide Pool")), ["Okon & Tide Pool"])
        XCTAssertEqual(names(nameParts("Okon & Tide Pool", known: ["okon"])), ["Okon", "Tide Pool"])
        XCTAssertEqual(names(nameParts("Mira Vale, Okon & Tide Pool")), ["Mira Vale", "Okon", "Tide Pool"])
    }

    func testASongsArtistsOpenById() {
        var t = Track(id: 1, artist_id: 2, title: "Low Tide", artist: "Okon, Tide Pool", duration_ms: 1000, codec: "FLAC")
        t.artists = [ArtistRef(id: 2, name: "Okon"), ArtistRef(id: 5, name: "Tide Pool")]
        XCTAssertEqual(t.nameParts().compactMap { $0.to?.id }, [2, 5])
        // Known by another name since a merge.
        t.artist = "Okn, Tide Pool"
        XCTAssertEqual(text(t.nameParts()), "Okon, Tide Pool")
    }

    func testNobodyHasNoPage() {
        XCTAssertEqual(names(nameParts("YouTube")), [])
        XCTAssertEqual(names(nameParts("Unknown artist")), [])
        XCTAssertEqual(nameParts(nil), [])
        let t = Track(id: 1, title: "Low Tide", duration_ms: 1000, codec: "FLAC")
        XCTAssertEqual(names(t.nameParts()), [])
    }

    func testFindsTheirSongsOnline() {
        XCTAssertTrue(foundIsBy("Okon", artist: "Tide Pool, Okon", title: "Low Tide"))
        XCTAssertTrue(foundIsBy("Okon", artist: "Some Uploads", title: "Okon - Low Tide"))
        XCTAssertFalse(foundIsBy("Okon", artist: "Okonedo", title: "Low Tide"))
        XCTAssertFalse(foundIsBy("Okon", artist: nil, title: "Low Tide by the Okon river"))
    }
}
