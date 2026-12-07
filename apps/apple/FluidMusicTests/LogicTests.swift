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

    // MARK: - Radio, podcasts and episodes (same cases as apps/desktop/src/lib/merge.test.ts)

    private func station(_ uuid: String, _ name: String, _ added: Double) -> SavedStation {
        SavedStation(uuid: uuid, name: name, tags: ["jazz"], country: "Nowhere", codec: "MP3", bitrate: 128, homepage: nil, added_at: added)
    }

    private func show(_ feed: String, _ title: String, _ added: Double) -> PodcastSub {
        PodcastSub(feed: feed, title: title, author: "Made-up Media", added_at: added)
    }

    func testStationsUnionNewestFirst() {
        var a = base(), b = base()
        a.stations = [station("u1", "Harbor FM", 10)]
        a.clock.stations = ["u1": 10]
        b.stations = [station("u2", "Lantern Jazz", 20)]
        b.clock.stations = ["u2": 20]
        XCTAssertEqual(merge(a, b).stations?.map(\.uuid), ["u2", "u1"])
        XCTAssertEqual(merge(b, a).stations?.map(\.uuid), ["u2", "u1"])
    }

    func testStationRemovalSticksUntilAddedAgain() {
        var a = base(), b = base()
        a.stations = [station("u1", "Harbor FM", 10)]
        a.clock.stations = ["u1": 10]
        b.stations = []
        b.clock.stations = ["u1": -15]
        XCTAssertEqual(merge(a, b).stations, [])
        XCTAssertEqual(merge(b, a).stations, [])
        XCTAssertEqual(merge(a, b).clock.stations, ["u1": -15])
        a.stations = [station("u1", "Harbor FM", 30)]
        a.clock.stations = ["u1": 30]
        XCTAssertEqual(merge(a, b).stations?.map(\.uuid), ["u1"])
        XCTAssertEqual(merge(b, a).stations?.map(\.uuid), ["u1"])
    }

    func testRemovalWinsATieAndNewerCopyWins() {
        var a = base(), b = base()
        a.stations = [station("u1", "Harbor FM", 10)]
        a.clock.stations = ["u1": 15]
        b.clock.stations = ["u1": -15]
        XCTAssertEqual(merge(a, b).stations, [])
        XCTAssertEqual(merge(b, a).stations, [])
        b.stations = [station("u1", "Harbor FM 2", 10)]
        b.clock.stations = ["u1": 16]
        XCTAssertEqual(merge(a, b).stations?.first?.name, "Harbor FM 2")
        XCTAssertEqual(merge(b, a).stations?.first?.name, "Harbor FM 2")
    }

    func testTieBetweenCopiesPicksTheSameOneEitherWay() {
        var a = base(), b = base()
        a.stations = [station("u1", "Alpha", 10)]
        b.stations = [station("u1", "Beta", 10)]
        a.clock.stations = ["u1": 12]
        b.clock.stations = ["u1": 12]
        // The JSON that sorts last wins: "Beta" > "Alpha".
        XCTAssertEqual(merge(a, b).stations?.first?.name, "Beta")
        XCTAssertEqual(merge(b, a).stations?.first?.name, "Beta")
    }

    func testPodcastsMergeByFeed() {
        var a = base(), b = base()
        a.podcasts = [show("https://feeds.example/one", "Tide Tables", 5), show("https://feeds.example/two", "Night Shift", 6)]
        a.clock.podcasts = ["https://feeds.example/one": 5, "https://feeds.example/two": 6]
        b.podcasts = [show("https://feeds.example/three", "Copper Wire Talks", 7)]
        b.clock.podcasts = ["https://feeds.example/three": 7, "https://feeds.example/two": -8]
        XCTAssertEqual(merge(a, b).podcasts?.map(\.title), ["Copper Wire Talks", "Tide Tables"])
        XCTAssertEqual(merge(b, a).podcasts?.map(\.title), ["Copper Wire Talks", "Tide Tables"])
    }

    func testDataWithoutRadioOrPodcasts() {
        var a = base()
        let b = base()
        a.stations = [station("u1", "Harbor FM", 10)]
        a.clock.stations = ["u1": 10]
        let m = merge(a, b)
        XCTAssertEqual(m.stations?.map(\.uuid), ["u1"])
        XCTAssertEqual(m.podcasts, [])
        XCTAssertEqual(m.episodes, [:])
        // Old JSON without the new keys still reads.
        XCTAssertNotNil(JSON.decode(SyncedData.self, JSON.encode(base())))
    }

    func testEpisodeProgressMerge() {
        let k1 = "https://feeds.example/one|ep-1", k2 = "https://feeds.example/one|ep-2", k3 = "https://feeds.example/one|ep-3"
        let a = [k1: EpisodeProgress(pos_s: 120, done: false, at: 100), k2: EpisodeProgress(pos_s: 50, done: false, at: 300)]
        let b = [k1: EpisodeProgress(pos_s: 600, done: true, at: 200), k2: EpisodeProgress(pos_s: 900, done: false, at: 250),
                 k3: EpisodeProgress(pos_s: 5, done: false, at: 1)]
        let m = mergeEpisodes(a, b)
        XCTAssertEqual(m[k1], EpisodeProgress(pos_s: 600, done: true, at: 200))
        XCTAssertEqual(m[k2], EpisodeProgress(pos_s: 50, done: false, at: 300))
        XCTAssertEqual(m[k3], EpisodeProgress(pos_s: 5, done: false, at: 1))
        XCTAssertEqual(mergeEpisodes(b, a), m)
        // Ties: done first, then the furthest position.
        XCTAssertEqual(mergeEpisodes([k1: EpisodeProgress(pos_s: 10, done: true, at: 5)], [k1: EpisodeProgress(pos_s: 90, done: false, at: 5)])[k1]?.done, true)
        XCTAssertEqual(mergeEpisodes([k1: EpisodeProgress(pos_s: 10, done: false, at: 5)], [k1: EpisodeProgress(pos_s: 90, done: false, at: 5)])[k1]?.pos_s, 90)
    }

    func testStampsStationsAndPodcasts() {
        let before = ProfileData()
        var after = ProfileData()
        after.stations = [station("u1", "Harbor FM", 1)]
        after.podcasts = [show("https://feeds.example/one", "Tide Tables", 1)]
        var c = stamp(Clock(), before: before, after: after, t: 100)
        XCTAssertEqual(c.stations, ["u1": 100])
        XCTAssertEqual(c.podcasts, ["https://feeds.example/one": 100])
        var none = after
        none.stations = []
        c = stamp(c, before: after, after: none, t: 200)
        XCTAssertEqual(c.stations, ["u1": -200])
        XCTAssertEqual(c.podcasts, ["https://feeds.example/one": 100])
    }

    func testStationJsonLikeTheWebApp() {
        XCTAssertEqual(canonicalJSON(station("u1", "Harbor \"FM\"", 10)),
                       #"{"uuid":"u1","name":"Harbor \"FM\"","tags":["jazz"],"country":"Nowhere","codec":"MP3","bitrate":128,"homepage":null,"added_at":10}"#)
        let json = #"{"v":1,"settings":{"crossfade":6,"podcastSpeed":1.5,"gapless":false},"likes":[],"playlists":[],"#
            + #""stations":[{"uuid":"u9","name":"Made-up FM","tags":[],"country":null,"codec":null,"bitrate":null,"homepage":null,"added_at":3}],"#
            + #""episodes":{"f|g":{"pos_s":12,"done":false,"at":4}}}"#
        let d = JSON.decode(ProfileData.self, json)
        XCTAssertEqual(d?.settings.crossfade, 6)
        XCTAssertEqual(d?.settings.podcastSpeed, 1.5)
        XCTAssertEqual(d?.settings.gapless, false)
        XCTAssertEqual(d?.settings.lyricsOnline, true)
        XCTAssertEqual(d?.stations?.first?.name, "Made-up FM")
        XCTAssertEqual(d?.episodes?["f|g"]?.pos_s, 12)
    }

    // MARK: - ReplayGain (same cases as playback.test.ts)

    func testReplayGain() {
        XCTAssertEqual(gainFactor(track: -600, album: -200), pow(10, -6.0 / 20), accuracy: 1e-6)
        XCTAssertEqual(gainFactor(track: nil, album: -200), pow(10, -2.0 / 20), accuracy: 1e-6)
        XCTAssertEqual(gainFactor(track: 0, album: -200), 1)
        XCTAssertEqual(gainFactor(track: nil, album: nil), 1)
        var t = Suggestion(id: "x", title: "Made up", artist: "Nobody", source: "s", license: "l", duration_ms: 1000, page: nil,
                           genres: [], because: "", has_cover: false).track
        t.gain_track = -600
        XCTAssertEqual(gainFactor(t, on: false), 1)
        XCTAssertEqual(gainFactor(t, on: true), pow(10, -6.0 / 20), accuracy: 1e-6)
        XCTAssertEqual(gainFactor(nil, on: true), 1)
    }

    func testVolumeNeverAboveOne() {
        let loud = gainFactor(track: 600, album: nil)
        XCTAssertGreaterThan(loud, 1)
        XCTAssertEqual(deckVolume(0.9, loud), 1)
        XCTAssertEqual(deckVolume(0.5, gainFactor(track: -600, album: nil)), 0.2506, accuracy: 1e-3)
        XCTAssertEqual(deckVolume(0.8, 1, 0.5), 0.4, accuracy: 1e-6)
        XCTAssertEqual(deckVolume(-1, 1), 0)
        XCTAssertEqual(deckVolume(1, .nan), 0)
    }

    // MARK: - Crossfade and gapless scheduling

    private func at(position: Double = 0, duration: Double = 200, rate: Double = 1, crossfade: Double = 0,
                    gapless: Bool = true, hasNext: Bool = true, canFade: Bool = true) -> TransitionInput {
        TransitionInput(position: position, duration: duration, rate: rate, crossfade: crossfade, gapless: gapless, hasNext: hasNext, canFade: canFade)
    }

    func testNothingWithoutNextOrLength() {
        XCTAssertEqual(planTransition(at(position: 199.9, hasNext: false)), .idle)
        XCTAssertEqual(planTransition(at(duration: 0)), .idle)
        XCTAssertEqual(planTransition(at(duration: .infinity)), .idle)
    }

    func testPreloadsAndSchedulesGapless() {
        XCTAssertEqual(planTransition(at(position: 100)), .idle)
        XCTAssertEqual(planTransition(at(position: 185)), .preload)
        guard case let .schedule(wait) = planTransition(at(position: 199.5)) else { return XCTFail("expected schedule") }
        XCTAssertEqual(wait, 0.46, accuracy: 1e-5)
        XCTAssertEqual(planTransition(at(position: 200)), .schedule(0))
        XCTAssertEqual(planTransition(at(position: 199.9, gapless: false)), .preload)
    }

    func testFadesOverTheCrossfadeLength() {
        XCTAssertEqual(planTransition(at(position: 170, crossfade: 6)), .idle)
        XCTAssertEqual(planTransition(at(position: 180, crossfade: 6)), .preload)
        XCTAssertEqual(planTransition(at(position: 194, crossfade: 6)), .fade(6))
        XCTAssertEqual(planTransition(at(position: 198, crossfade: 6)), .fade(2))
        XCTAssertEqual(fadeLength(12, 30), 12)
        XCTAssertEqual(fadeLength(12, 10), 5)
        XCTAssertEqual(fadeLength(0, 300), 0)
        XCTAssertEqual(planTransition(at(position: 5, duration: 10, crossfade: 12)), .fade(5))
    }

    func testPodcastsNeverCrossfadeAndSpeedCountsRealTime() {
        XCTAssertEqual(planTransition(at(position: 194, crossfade: 6, canFade: false)), .preload)
        guard case .schedule = planTransition(at(position: 199.8, crossfade: 6, canFade: false)) else { return XCTFail("expected schedule") }
        // 10 media seconds left at 2× = 5 real seconds: inside a 6 s fade.
        XCTAssertEqual(planTransition(at(position: 190, rate: 2, crossfade: 6)), .fade(5))
    }

    func testFadeCurvesAndQueueing() {
        XCTAssertEqual(fadeGains(0).out, 1)
        XCTAssertEqual(fadeGains(0).incoming, 0)
        XCTAssertEqual(fadeGains(0.5).out, 0.5.squareRoot(), accuracy: 1e-6)
        XCTAssertEqual(fadeGains(0.5).incoming, 0.5.squareRoot(), accuracy: 1e-6)
        XCTAssertEqual(fadeGains(1).out, 0, accuracy: 1e-6)
        XCTAssertEqual(fadeGains(2).incoming, 1)
        XCTAssertTrue(shouldQueueNext(.preload, gapless: true))
        XCTAssertFalse(shouldQueueNext(.preload, gapless: false))
        XCTAssertTrue(shouldQueueNext(.fade(3), gapless: false))
        XCTAssertTrue(shouldQueueNext(.schedule(0.1), gapless: true))
        XCTAssertFalse(shouldQueueNext(.idle, gapless: true))
    }

    func testPodcastSpeeds() {
        XCTAssertEqual(nextSpeed(1), 1.25)
        XCTAssertEqual(nextSpeed(1.25), 1.5)
        XCTAssertEqual(nextSpeed(1.5), 2)
        XCTAssertEqual(nextSpeed(2), 1)
        XCTAssertEqual(nextSpeed(3), 1)
        XCTAssertEqual(speedLabel(1), "1×")
        XCTAssertEqual(speedLabel(1.25), "1.25×")
    }

    // MARK: - LRC (same cases as lrc.test.ts)

    private let song = """
    [ar:Harbor Lights]
    [ti:Low Tide Letters]
    [00:01.50]Paper boats along the pier
    [00:05.20][00:20.00]Salt in the radio
    [00:09.75]<00:09.75>Static <00:10.30>bloom
    [00:14]
    [01:02.345]Long way home
    """

    func testParsesLrc() {
        let l = parseLrc(song)
        let times: [Double] = [1.5, 5.2, 9.75, 14, 20, 62.345]
        XCTAssertEqual(l.count, times.count)
        for (x, t) in zip(l, times) { XCTAssertEqual(x.t, t, accuracy: 1e-9) }
        XCTAssertEqual(l.map(\.text), ["Paper boats along the pier", "Salt in the radio", "Static bloom", "", "Salt in the radio", "Long way home"])
    }

    func testLrcOffsetAndUntimedText() {
        let l = parseLrc("[offset:+500]\nnot a lyric\n[00:02.00]First\n[00:00.20]Zero")
        XCTAssertEqual(l, [LrcLine(t: 0, text: "Zero"), LrcLine(t: 1.5, text: "First")])
        XCTAssertEqual(parseLrc(""), [])
        XCTAssertEqual(parseLrc("just plain words"), [])
        XCTAssertEqual(parseLrc("[00:01.00]Windows\r\n[00:02.00]Lines").map(\.text), ["Windows", "Lines"])
    }

    func testActiveLine() {
        let l = parseLrc(song)
        XCTAssertEqual(activeLine(l, 0), -1)
        XCTAssertEqual(activeLine(l, 1.5), 0)
        XCTAssertEqual(activeLine(l, 5.1), 0)
        // Lines light up 50 ms early, so they never feel late.
        XCTAssertEqual(activeLine(l, 5.16), 1)
        XCTAssertEqual(activeLine(l, 5.2), 1)
        XCTAssertEqual(activeLine(l, 19.9), 3)
        XCTAssertEqual(activeLine(l, 600), 5)
        XCTAssertEqual(activeLine([], 3), -1)
    }

    func testPlainLyrics() {
        XCTAssertEqual(plainLines("One\r\n\r\nTwo "), ["One", "", "Two"])
    }

    // MARK: - Imports and other helpers

    func testImportPlanSkipsMissingAndKnownLikes() {
        let r = ImportResult(format: "M3U", playlists: [
            ImportPlaylist(name: "Road trip", items: [ImportItem(title: "A", track_id: 1), ImportItem(title: "B", track_id: nil)]),
            ImportPlaylist(name: "Nothing here", items: [ImportItem(title: "C", track_id: nil)]),
        ], likes: [ImportItem(title: "A", track_id: 1), ImportItem(title: "D", track_id: 4), ImportItem(title: "D again", track_id: 4)])
        let p = importPlan(r, serverKey: "S", existingLikes: ["S|1"], playlists: [0, 1], likes: true)
        XCTAssertEqual(p.playlists.map { $0.0 }, ["Road trip"])
        XCTAssertEqual(p.playlists.first?.1, ["S|1"])
        XCTAssertEqual(p.likes, ["S|4"])
    }

    func testFeedLinksAndIds() {
        XCTAssertTrue(looksLikeUrl("https://feeds.example/show.xml"))
        XCTAssertFalse(looksLikeUrl("tide tables"))
        XCTAssertFalse(looksLikeUrl("https://x"))
        XCTAssertLessThan(negId("radio:u1"), 0)
        XCTAssertEqual(negId("radio:u1"), negId("radio:u1"))
        XCTAssertEqual(plainText("<p>Tides &amp; <b>times</b></p>"), "Tides & times")
        XCTAssertEqual(episodeKey("https://feeds.example/one", "ep-1"), "https://feeds.example/one|ep-1")
    }
}

