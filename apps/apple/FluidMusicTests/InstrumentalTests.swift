import XCTest
@testable import FluidMusic

/// The same names as the desktop app's instrumental.test.ts.
final class InstrumentalTests: XCTestCase {
    private let yes = [
        "Low Tide (Instrumental)",
        "Low Tide - Instrumental",
        "Low Tide [Official Instrumental Version]",
        "LOW TIDE INSTRUMENTAL",
        "Instrumental #4",
        "Low Tide (Instrumentals)",
        "Marea (Versione Strumentale)",
        "Ebbe (Instrumentalversion)",
        "Low Tide (Inst.)",
        "Low Tide Inst.",
        "Low Tide (Inst. Ver.)",
        "Low Tide - Inst",
        "Low Tide (Karaoke)",
        "Low Tide - Karaoke",
        "Low Tide Karaoke Version",
        "Low Tide (Off Vocal)",
        "Low Tide ~off vocal ver.~",
        "Low Tide (No Vocals)",
        "Low Tide without vocals",
        "Low Tide (Backing Track)",
        "Low Tide (Minus One)",
        "Low Tide (MR)",
        "Dark Rain Type Beat",
        "Marea (Sin Voz)",
        "潮（カラオケ）",
        "潮 カラオケ",
        "潮 (インスト)",
        "潮 (オフボーカル)",
        "潮 (伴奏)",
        "썰물 (반주)",
        "Отлив (минусовка)",
        "Low Tide (feat. Okon) [Instrumental]",
    ]
    private let no = [
        "Low Tide",
        "Karaoke",
        "Karaoke Queen",
        "Minus One",
        "Institute",
        "Instant Crush",
        "Instructions (Live)",
        "Mr Low Tide",
        "Playback",
        "Sin Voz",
        "Low Tide (Acapella)",
        "Low Tide (Vocals Only, No Instrumental)",
        "Low Tide (with Instrumental)",
        "Low Tide (Non-Instrumental Version)",
        "Low Tide (Karaoke with Vocals)",
        "Low Tide (feat. Instrumental Core)",
        "インストール",
        "Dub Be Good",
        "Low Tide (Piano Version)",
        "",
    ]

    func testKnowsThemByTheirName() {
        XCTAssertEqual(yes.filter { !isInstrumental($0) }, [])
        XCTAssertEqual(no.filter { isInstrumental($0) }, [])
    }

    func testASongCalledKaraokeIsNotOne() {
        XCTAssertFalse(isInstrumental("Okon - Karaoke", artist: "Okon"))
        XCTAssertTrue(isInstrumental("Low Tide - Karaoke", artist: "Okon"))
        XCTAssertTrue(isInstrumental("Okon - Low Tide (Karaoke)", artist: "Okon"))
    }

    func testGoesByGenreAndAlbumToo() {
        XCTAssertTrue(isInstrumental("Low Tide", genre: "Instrumental Rock"))
        XCTAssertFalse(isInstrumental("Low Tide", genre: "Folk"))
        XCTAssertTrue(isInstrumental("Low Tide", album: "Harbour (Instrumentals)"))
        XCTAssertTrue(isInstrumental("Low Tide", album: "Harbour - Instrumental Version"))
        XCTAssertTrue(isInstrumental("Low Tide", album: "Harbour Instrumentals"))
        XCTAssertFalse(isInstrumental("Low Tide", album: "Harbour + Instrumentals"))
        XCTAssertFalse(isInstrumental("Low Tide", album: "Harbour (With Instrumentals)"))
        XCTAssertFalse(isInstrumental("Low Tide (Acapella)", album: "Harbour (Instrumentals)"))
    }

    func testFiltersForAndAgainstThem() {
        XCTAssertTrue(Vocals.all.fits(true) && Vocals.all.fits(false))
        XCTAssertTrue(Vocals.only.fits(true) && !Vocals.only.fits(false))
        XCTAssertTrue(Vocals.without.fits(false) && !Vocals.without.fits(true))
    }
}
