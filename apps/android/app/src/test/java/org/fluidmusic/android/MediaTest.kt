package org.fluidmusic.android

import org.fluidmusic.android.data.Clock
import org.fluidmusic.android.data.EpisodeProgress
import org.fluidmusic.android.data.ImportItem
import org.fluidmusic.android.data.ImportPlaylist
import org.fluidmusic.android.data.ImportResult
import org.fluidmusic.android.data.EditLine
import org.fluidmusic.android.data.LrcLine
import org.fluidmusic.android.data.Playlist
import org.fluidmusic.android.data.PodcastSub
import org.fluidmusic.android.data.ProfileData
import org.fluidmusic.android.data.SavedStation
import org.fluidmusic.android.data.Settings
import org.fluidmusic.android.data.SyncedData
import org.fluidmusic.android.data.SyncedProfile
import org.fluidmusic.android.data.TransitionInput
import org.fluidmusic.android.data.TransitionPlan
import org.fluidmusic.android.data.activeLine
import org.fluidmusic.android.data.applyImport
import org.fluidmusic.android.data.PICK_FADE_IN_MAX
import org.fluidmusic.android.data.crossfadeGain
import org.fluidmusic.android.data.deckVolume
import org.fluidmusic.android.data.fadeGains
import org.fluidmusic.android.data.fadeLength
import org.fluidmusic.android.data.gainFactor
import org.fluidmusic.android.data.json
import org.fluidmusic.android.data.lanHint
import org.fluidmusic.android.data.LanHint
import org.fluidmusic.android.data.matched
import org.fluidmusic.android.data.merge
import org.fluidmusic.android.data.mergeEpisodes
import org.fluidmusic.android.data.negId
import org.fluidmusic.android.data.nextSpeed
import org.fluidmusic.android.data.fromEditLines
import org.fluidmusic.android.data.lrcTime
import org.fluidmusic.android.data.parseLrc
import org.fluidmusic.android.data.toEditLines
import org.fluidmusic.android.data.plainLines
import org.fluidmusic.android.data.planTransition
import org.fluidmusic.android.data.progressEntry
import org.fluidmusic.android.data.resumeAt
import org.fluidmusic.android.data.speedLabel
import org.fluidmusic.android.data.stamp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.pow
import kotlin.math.sqrt

/** Same cases as apps/desktop/src/lib/merge.test.ts, playback.test.ts and lrc.test.ts. */
class MediaTest {
    private fun base() = SyncedData(profile = SyncedProfile("Sam", "#5E5CE6"))

    private fun station(uuid: String, name: String, addedAt: Long) =
        SavedStation(uuid, name, listOf("jazz"), "Nowhere", "MP3", 128, null, addedAt)

    private fun show(feed: String, title: String, addedAt: Long) = PodcastSub(feed, title, "Made-up Media", addedAt)

    // ---------- merge: radio, podcasts and episodes ----------

    @Test
    fun unionsStationsNewestAddedFirst() {
        val a = base().copy(stations = listOf(station("u1", "Harbor FM", 10)), clock = Clock(stations = mapOf("u1" to 10.0)))
        val b = base().copy(stations = listOf(station("u2", "Lantern Jazz", 20)), clock = Clock(stations = mapOf("u2" to 20.0)))
        assertEquals(listOf("u2", "u1"), merge(a, b).stations!!.map { it.uuid })
        assertEquals(listOf("u2", "u1"), merge(b, a).stations!!.map { it.uuid })
    }

    @Test
    fun keepsARemovalUnlessAddedAgainLater() {
        var a = base().copy(stations = listOf(station("u1", "Harbor FM", 10)), clock = Clock(stations = mapOf("u1" to 10.0)))
        val b = base().copy(stations = emptyList(), clock = Clock(stations = mapOf("u1" to -15.0)))
        assertEquals(emptyList<SavedStation>(), merge(a, b).stations)
        assertEquals(emptyList<SavedStation>(), merge(b, a).stations)
        assertEquals(mapOf("u1" to -15.0), merge(a, b).clock.stations)
        // Added again later on device A.
        a = a.copy(stations = listOf(station("u1", "Harbor FM", 30)), clock = Clock(stations = mapOf("u1" to 30.0)))
        assertEquals(listOf("u1"), merge(a, b).stations!!.map { it.uuid })
        assertEquals(listOf("u1"), merge(b, a).stations!!.map { it.uuid })
    }

    @Test
    fun aRemovalWinsATieAndTheNewerCopyOfAnEditWins() {
        val a = base().copy(stations = listOf(station("u1", "Harbor FM", 10)), clock = Clock(stations = mapOf("u1" to 15.0)))
        var b = base().copy(clock = Clock(stations = mapOf("u1" to -15.0)))
        assertEquals(emptyList<SavedStation>(), merge(a, b).stations)
        assertEquals(emptyList<SavedStation>(), merge(b, a).stations)
        b = b.copy(stations = listOf(station("u1", "Harbor FM 2", 10)), clock = Clock(stations = mapOf("u1" to 16.0)))
        assertEquals("Harbor FM 2", merge(a, b).stations!![0].name)
        assertEquals("Harbor FM 2", merge(b, a).stations!![0].name)
    }

    @Test
    fun onATieTheCopyWhoseJsonSortsLastWins() {
        val a = base().copy(stations = listOf(station("u1", "Alpha", 10)), clock = Clock(stations = mapOf("u1" to 10.0)))
        val b = base().copy(stations = listOf(station("u1", "Beta", 10)), clock = Clock(stations = mapOf("u1" to 10.0)))
        assertEquals("Beta", merge(a, b).stations!![0].name)
        assertEquals("Beta", merge(b, a).stations!![0].name)
    }

    @Test
    fun mergesFollowedPodcastsByFeedLikeStations() {
        val a = base().copy(
            podcasts = listOf(show("https://feeds.example/one", "Tide Tables", 5), show("https://feeds.example/two", "Night Shift", 6)),
            clock = Clock(podcasts = mapOf("https://feeds.example/one" to 5.0, "https://feeds.example/two" to 6.0)),
        )
        val b = base().copy(
            podcasts = listOf(show("https://feeds.example/three", "Copper Wire Talks", 7)),
            clock = Clock(podcasts = mapOf("https://feeds.example/three" to 7.0, "https://feeds.example/two" to -8.0)),
        )
        assertEquals(listOf("Copper Wire Talks", "Tide Tables"), merge(a, b).podcasts!!.map { it.title })
        assertEquals(listOf("Copper Wire Talks", "Tide Tables"), merge(b, a).podcasts!!.map { it.title })
    }

    @Test
    fun worksWithDataFromVersionsWithoutRadioOrPodcasts() {
        val a = base().copy(stations = listOf(station("u1", "Harbor FM", 10)), clock = Clock(stations = mapOf("u1" to 10.0)))
        val m = merge(a, base())
        assertEquals(listOf("u1"), m.stations!!.map { it.uuid })
        assertEquals(emptyList<PodcastSub>(), m.podcasts)
        assertEquals(emptyMap<String, EpisodeProgress>(), m.episodes)
        // Older JSON (no stations, podcasts or episodes) still reads and merges.
        val old = json.decodeFromString(
            SyncedData.serializer(),
            """{"v":1,"settings":{},"likes":["s|1"],"playlists":[],"clock":{"likes":{"s|1":5},"playlists":{},"settings":0},"profile":{"name":"Sam","color":"#5E5CE6","photo":null,"t":0}}""",
        )
        assertEquals(listOf("u1"), merge(old, a).stations!!.map { it.uuid })
        assertEquals(listOf("s|1"), merge(old, a).likes)
    }

    @Test
    fun takesTheNewestEpisodeProgress() {
        val k1 = "https://feeds.example/one|ep-1"
        val k2 = "https://feeds.example/one|ep-2"
        val k3 = "https://feeds.example/one|ep-3"
        val a = mapOf(k1 to EpisodeProgress(120.0, false, 100.0), k2 to EpisodeProgress(50.0, false, 300.0))
        val b = mapOf(k1 to EpisodeProgress(600.0, true, 200.0), k2 to EpisodeProgress(900.0, false, 250.0), k3 to EpisodeProgress(5.0, false, 1.0))
        val m = mergeEpisodes(a, b)
        assertEquals(EpisodeProgress(600.0, true, 200.0), m[k1])
        assertEquals(EpisodeProgress(50.0, false, 300.0), m[k2])
        assertEquals(EpisodeProgress(5.0, false, 1.0), m[k3])
        assertEquals(m, mergeEpisodes(b, a))
        // Ties: done first, then the furthest position.
        assertTrue(mergeEpisodes(mapOf(k1 to EpisodeProgress(10.0, true, 5.0)), mapOf(k1 to EpisodeProgress(90.0, false, 5.0)))[k1]!!.done)
        assertEquals(90.0, mergeEpisodes(mapOf(k1 to EpisodeProgress(10.0, false, 5.0)), mapOf(k1 to EpisodeProgress(90.0, false, 5.0)))[k1]!!.pos_s, 0.0)
    }

    @Test
    fun stampsAddedAndRemovedStationsAndPodcasts() {
        val before = ProfileData()
        val after = ProfileData(stations = listOf(station("u1", "Harbor FM", 1)), podcasts = listOf(show("https://feeds.example/one", "Tide Tables", 1)))
        var c = stamp(Clock(), before, after, 100.0)
        assertEquals(mapOf("u1" to 100.0), c.stations)
        assertEquals(mapOf("https://feeds.example/one" to 100.0), c.podcasts)
        c = stamp(c, after, after.copy(stations = emptyList()), 200.0)
        assertEquals(mapOf("u1" to -200.0), c.stations)
        assertEquals(mapOf("https://feeds.example/one" to 100.0), c.podcasts)
        // Untouched by older changes: nothing new appears in the clock.
        assertNull(stamp(Clock(), ProfileData(), ProfileData(likes = listOf("s|1")), 5.0).stations)
    }

    @Test
    fun takesTheNewerSettingsAndProfileAndStampsPlaylists() {
        val a = base().copy(settings = Settings(theme = "rose"), clock = Clock(settings = 3.0), profile = SyncedProfile("Sam", "#5E5CE6", t = 1.0))
        val b = base().copy(settings = Settings(theme = "ember"), clock = Clock(settings = 4.0), profile = SyncedProfile("Sam K", "#5E5CE6", t = 2.0))
        val m = merge(a, b)
        assertEquals("ember", m.settings.theme)
        assertEquals("Sam K", m.profile.name)
        val after = ProfileData(likes = listOf("s|1"), playlists = listOf(Playlist("p", "x")))
        var c = stamp(Clock(), ProfileData(), after, 100.0)
        assertEquals(100.0, c.playlists["p"]!!, 0.0)
        c = stamp(c, after, ProfileData(), 200.0)
        assertEquals(-200.0, c.likes["s|1"]!!, 0.0)
        assertEquals(-200.0, c.playlists["p"]!!, 0.0)
    }

    @Test
    fun profileJsonRoundTripsTheWebShape() {
        val text = """{"v":1,"settings":{"crossfade":6,"podcastSpeed":1.5,"gapless":false,"lyricsOnline":false},"likes":[],"playlists":[],
            "stations":[{"uuid":"u1","name":"Harbor FM","tags":["jazz"],"country":null,"codec":"MP3","bitrate":128,"homepage":null,"added_at":1700000000000}],
            "podcasts":[{"feed":"https://feeds.example/one","title":"Tide Tables","author":null,"added_at":1700000000001}],
            "episodes":{"https://feeds.example/one|ep-1":{"pos_s":120,"done":false,"at":1700000000002}},
            "clock":{"likes":{},"playlists":{},"settings":0,"stations":{"u1":1700000000000},"podcasts":{"https://feeds.example/one":-5}}}"""
        val d = json.decodeFromString(ProfileData.serializer(), text)
        assertEquals(6, d.settings.crossfade)
        assertEquals(1.5, d.settings.podcastSpeed, 0.0)
        assertEquals("Harbor FM", d.stations!![0].name)
        assertEquals(120.0, d.episodes!!["https://feeds.example/one|ep-1"]!!.pos_s, 0.0)
        assertEquals(-5.0, d.clock!!.podcasts!!["https://feeds.example/one"]!!, 0.0)
        val back = json.decodeFromString(ProfileData.serializer(), json.encodeToString(ProfileData.serializer(), d))
        assertEquals(d, back)
    }

    @Test
    fun negativeIdsMatchTheWebHash() {
        // JS: negId('radio:u1') with Math.imul(h, 31) + charCode.
        var h = 0
        for (c in "radio:u1") h = h * 31 + c.code
        assertEquals(-kotlin.math.abs(h.toLong()), negId("radio:u1"))
        assertTrue(negId("") < 0)
    }

    // ---------- ReplayGain ----------

    @Test
    fun replayGainTurnsHundredthsOfADbIntoAFactor() {
        assertEquals(10.0.pow(-6 / 20.0), gainFactor(-600, -200, true), 1e-6)
        assertEquals(10.0.pow(-2 / 20.0), gainFactor(null, -200, true), 1e-6)
        assertEquals(1.0, gainFactor(0, -200, true), 0.0)
        assertEquals(1.0, gainFactor(null, null, true), 0.0)
        assertEquals(1.0, gainFactor(-600, null, false), 0.0)
    }

    @Test
    fun volumeNeverGoesAboveOne() {
        val loud = gainFactor(600, null, true)
        assertTrue(loud > 1)
        assertEquals(1.0, deckVolume(0.9, loud), 0.0)
        assertEquals(0.2506, deckVolume(0.5, gainFactor(-600, null, true)), 1e-3)
        assertEquals(0.4, deckVolume(0.8, 1.0, 0.5), 1e-6)
        assertEquals(0.0, deckVolume(-1.0, 1.0), 0.0)
        assertEquals(0.0, deckVolume(1.0, Double.NaN), 0.0)
    }

    // ---------- crossfade and gapless ----------

    private fun at(position: Double = 0.0, duration: Double = 200.0, rate: Double = 1.0, crossfade: Int = 0, gapless: Boolean = true, hasNext: Boolean = true, canFade: Boolean = true) =
        TransitionInput(position, duration, rate, crossfade, gapless, hasNext, canFade)

    @Test
    fun doesNothingWithoutANextItemOrALength() {
        assertEquals(TransitionPlan.None, planTransition(at(hasNext = false, position = 199.9)))
        assertEquals(TransitionPlan.None, planTransition(at(duration = 0.0)))
        assertEquals(TransitionPlan.None, planTransition(at(duration = Double.POSITIVE_INFINITY)))
    }

    @Test
    fun preloadsAndSchedulesAGaplessStart() {
        assertEquals(TransitionPlan.None, planTransition(at(position = 100.0)))
        assertEquals(TransitionPlan.Preload, planTransition(at(position = 185.0)))
        val p = planTransition(at(position = 199.5))
        assertTrue(p is TransitionPlan.Schedule)
        assertEquals(0.46, (p as TransitionPlan.Schedule).wait, 1e-5)
        assertEquals(TransitionPlan.Schedule(0.0), planTransition(at(position = 200.0)))
        assertEquals(TransitionPlan.Preload, planTransition(at(gapless = false, position = 199.9)))
    }

    @Test
    fun fadesOverTheCrossfadeLength() {
        assertEquals(TransitionPlan.None, planTransition(at(crossfade = 6, position = 170.0)))
        assertEquals(TransitionPlan.Preload, planTransition(at(crossfade = 6, position = 180.0)))
        assertEquals(TransitionPlan.Fade(6.0), planTransition(at(crossfade = 6, position = 194.0)))
        assertEquals(TransitionPlan.Fade(2.0), planTransition(at(crossfade = 6, position = 198.0)))
        assertEquals(12.0, fadeLength(12, 30.0), 0.0)
        assertEquals(5.0, fadeLength(12, 10.0), 0.0)
        assertEquals(0.0, fadeLength(0, 300.0), 0.0)
        assertEquals(TransitionPlan.Fade(5.0), planTransition(at(crossfade = 12, duration = 10.0, position = 5.0)))
        // Podcasts never crossfade, but can still go gapless.
        assertEquals(TransitionPlan.Preload, planTransition(at(crossfade = 6, canFade = false, position = 194.0)))
        assertTrue(planTransition(at(crossfade = 6, canFade = false, position = 199.8)) is TransitionPlan.Schedule)
        // 10 media seconds left at 2× = 5 real seconds: inside a 6 s fade.
        assertEquals(TransitionPlan.Fade(5.0), planTransition(at(crossfade = 6, rate = 2.0, position = 190.0)))
    }

    @Test
    fun equalPowerCurvesAndTheAndroidFadeVolume() {
        assertEquals(1.0, fadeGains(0.0).out, 0.0)
        assertEquals(0.0, fadeGains(0.0).into, 0.0)
        assertEquals(sqrt(0.5), fadeGains(0.5).out, 1e-6)
        assertEquals(sqrt(0.5), fadeGains(0.5).into, 1e-6)
        assertEquals(1.0, fadeGains(2.0).into, 0.0)
        // Off, or a podcast: full volume.
        assertEquals(1.0, crossfadeGain(197.0, 200.0, 1.0, 0, true, true, false), 0.0)
        assertEquals(1.0, crossfadeGain(197.0, 200.0, 1.0, 6, true, false, false), 0.0)
        // Before the fade window, full; half way through it, cos(π/4); at the end, silent.
        assertEquals(1.0, crossfadeGain(100.0, 200.0, 1.0, 6, true, true, false), 0.0)
        assertEquals(kotlin.math.cos(PI / 4), crossfadeGain(197.0, 200.0, 1.0, 6, true, true, false), 1e-6)
        assertEquals(0.0, crossfadeGain(200.0, 200.0, 1.0, 6, true, true, false), 1e-6)
        // The last song in the queue doesn't fade out.
        assertEquals(1.0, crossfadeGain(199.0, 200.0, 1.0, 6, false, true, false), 0.0)
        // The next song fades in over the same length.
        assertEquals(0.0, crossfadeGain(0.0, 200.0, 1.0, 6, true, true, true), 1e-6)
        assertEquals(kotlin.math.sin(PI / 4), crossfadeGain(3.0, 200.0, 1.0, 6, true, true, true), 1e-6)
        assertEquals(1.0, crossfadeGain(7.0, 200.0, 1.0, 6, true, true, true), 0.0)
        // A song you pressed fades in faster.
        assertEquals(0.0, crossfadeGain(0.0, 200.0, 1.0, 6, true, true, true, PICK_FADE_IN_MAX), 1e-6)
        assertEquals(kotlin.math.sin(PI / 4), crossfadeGain(0.75, 200.0, 1.0, 6, true, true, true, PICK_FADE_IN_MAX), 1e-6)
        assertEquals(1.0, crossfadeGain(2.0, 200.0, 1.0, 6, true, true, true, PICK_FADE_IN_MAX), 0.0)
    }

    @Test
    fun podcastSpeedAndProgress() {
        assertEquals(1.25, nextSpeed(1.0), 0.0)
        assertEquals(1.5, nextSpeed(1.25), 0.0)
        assertEquals(2.0, nextSpeed(1.5), 0.0)
        assertEquals(1.0, nextSpeed(2.0), 0.0)
        assertEquals(1.0, nextSpeed(3.0), 0.0)
        assertEquals("1×", speedLabel(1.0))
        assertEquals("1.25×", speedLabel(1.25))
        assertEquals(0.0, resumeAt(null, 600.0), 0.0)
        assertEquals(120.0, resumeAt(EpisodeProgress(120.0, false, 1.0), 600.0), 0.0)
        assertEquals(0.0, resumeAt(EpisodeProgress(120.0, true, 1.0), 600.0), 0.0)
        assertEquals(0.0, resumeAt(EpisodeProgress(3.0, false, 1.0), 600.0), 0.0)
        assertEquals(0.0, resumeAt(EpisodeProgress(595.0, false, 1.0), 600.0), 0.0)
        assertNull(progressEntry(null, 0.5, 600.0, false, 9.0))
        assertEquals(EpisodeProgress(100.0, false, 9.0), progressEntry(null, 100.4, 600.0, false, 9.0))
        assertNull(progressEntry(EpisodeProgress(100.0, false, 1.0), 101.0, 600.0, false, 9.0))
        assertEquals(EpisodeProgress(600.0, true, 9.0), progressEntry(null, 580.0, 600.0, false, 9.0))
        assertEquals(EpisodeProgress(600.0, true, 9.0), progressEntry(null, 10.0, 600.0, true, 9.0))
    }

    // ---------- LRC ----------

    private val song = """[ar:Harbor Lights]
[ti:Low Tide Letters]
[00:01.50]Paper boats along the pier
[00:05.20][00:20.00]Salt in the radio
[00:09.75]<00:09.75>Static <00:10.30>bloom
[00:14]
[01:02.345]Long way home"""

    @Test
    fun parsesTimesRepeatsWordTimingsAndBlankLines() {
        val l = parseLrc(song)
        assertEquals(listOf(1.5, 5.2, 9.75, 14.0, 20.0, 62.345), l.map { it.t })
        assertEquals(listOf("Paper boats along the pier", "Salt in the radio", "Static bloom", "", "Salt in the radio", "Long way home"), l.map { it.text })
    }

    @Test
    fun appliesAnOffsetAndIgnoresUntimedText() {
        val l = parseLrc("[offset:+500]\nnot a lyric\n[00:02.00]First\n[00:00.20]Zero")
        assertEquals(listOf(LrcLine(0.0, "Zero"), LrcLine(1.5, "First")), l)
        assertEquals(emptyList<LrcLine>(), parseLrc(""))
        assertEquals(emptyList<LrcLine>(), parseLrc("just plain words"))
    }

    @Test
    fun lyricsEditorLines() {
        val text = "[ar:Made Up]\n[00:01.50]First line\n[00:05.20][00:20.00]Second <00:05.30>line\n[00:14]\n\nNot timed"
        assertEquals(
            listOf(EditLine(1.5, "First line"), EditLine(5.2, "Second line"), EditLine(14.0, ""), EditLine(null, "Not timed")),
            toEditLines(text),
        )
        assertEquals("[01:02.35]", lrcTime(62.345))
        assertEquals("[00:00.00]", lrcTime(0.0))
        assertEquals("[00:01.50]First line\n[00:05.20]Second line\n[00:14.00]\nNot timed", fromEditLines(toEditLines(text)))
        assertEquals("One\nTwo", fromEditLines(listOf(EditLine(null, "One"), EditLine(null, "Two"))))
    }

    @Test
    fun findsTheActiveLine() {
        val l = parseLrc(song)
        assertEquals(-1, activeLine(l, 0.0))
        assertEquals(0, activeLine(l, 1.5))
        assertEquals(0, activeLine(l, 5.1))
        // Lines light up 50 ms early, so they never feel late.
        assertEquals(1, activeLine(l, 5.16))
        assertEquals(1, activeLine(l, 5.2))
        assertEquals(3, activeLine(l, 19.9))
        assertEquals(5, activeLine(l, 600.0))
        assertEquals(-1, activeLine(emptyList(), 3.0))
        assertEquals(listOf("One", "", "Two"), plainLines("One\r\n\r\nTwo "))
    }

    // ---------- import ----------

    private val imported = ImportResult(
        format = "Exportify CSV",
        playlists = listOf(
            ImportPlaylist("Road Trip", listOf(ImportItem("Static Bloom", "Harbor Lights", track_id = 7, how = "exact"), ImportItem("Not Here", "Nobody"), ImportItem("Paper Boats", "Harbor Lights", track_id = 9, how = "good"), ImportItem("Static Bloom (again)", track_id = 7))),
            ImportPlaylist("Nothing Matches", listOf(ImportItem("Gone", "Nobody"))),
            ImportPlaylist("  ", listOf(ImportItem("Low Tide", "Harbor Lights", track_id = 3, how = "title"))),
        ),
        likes = listOf(ImportItem("A", track_id = 1), ImportItem("B"), ImportItem("C", track_id = 2), ImportItem("A again", track_id = 1)),
    )

    @Test
    fun importMakesPlaylistsAndLikesFromMatchesOnly() {
        assertEquals(3, matched(imported.playlists[0].items))
        var n = 0
        val d = ProfileData(likes = listOf("SID|2", "other|5"), playlists = listOf(Playlist("old", "Mine")))
        val o = applyImport(d, imported, "SID", setOf(0, 1, 2), likes = true) { "new${n++}" }
        assertEquals(listOf("Mine", "Road Trip", "Imported playlist"), o.data.playlists.map { it.name })
        assertEquals(listOf("SID|7", "SID|9"), o.data.playlists[1].tracks)
        assertEquals("new0", o.data.playlists[1].id)
        assertEquals(2, o.playlists)
        assertEquals(3, o.songs)
        // Already liked songs aren't added twice; new likes come first.
        assertEquals(listOf("SID|1", "SID|2", "other|5"), o.data.likes)
        assertEquals(1, o.likes)
        // Only what was picked.
        val only = applyImport(d, imported, "SID", setOf(0), likes = false) { "x" }
        assertEquals(listOf("Mine", "Road Trip"), only.data.playlists.map { it.name })
        assertEquals(d.likes, only.data.likes)
        // Import goes through stamping like any change, so it syncs.
        val c = stamp(Clock(), d, o.data, 50.0)
        assertEquals(50.0, c.playlists["new0"]!!, 0.0)
        assertEquals(50.0, c.likes["SID|1"]!!, 0.0)
    }

    @Test
    fun readsTheServersImportAnswer() {
        val r = json.decodeFromString(
            ImportResult.serializer(),
            """{"format":"csv","playlists":[{"name":"Road Trip","items":[{"title":"Static Bloom","artist":"Harbor Lights","album":null,"track_id":4,"how":"exact"},{"title":"Not Here","artist":"Nobody","album":"Nothing","track_id":null,"how":null}]}],"likes":[]}""",
        )
        assertEquals(1, matched(r.playlists[0].items))
    }

    // ---------- servers on the network ----------

    @Test
    fun readsTheServersTxtRecord() {
        val txt = mapOf("id" to "abc123".encodeToByteArray(), "name" to "Den Shelf".encodeToByteArray(), "version" to "0.9.0".encodeToByteArray())
        // Every address, because the first one can be a container's that nobody else reaches.
        assertEquals(
            LanHint("abc123", "Den Shelf", "0.9.0", false, listOf("http://172.17.0.1:8920", "http://192.168.1.20:8920")),
            lanHint(txt, "Den Shelf abc1", listOf("172.17.0.1", "192.168.1.20"), 8920),
        )
        assertEquals(listOf("http://[fe80::1]:8920"), lanHint(emptyMap(), "x", listOf("fe80::1%wlan0"), 8920)!!.urls)
        assertEquals("x", lanHint(mapOf("name" to null), "x", listOf("10.0.0.2"), 1)!!.name)
        assertTrue(lanHint(mapOf("app" to "1".encodeToByteArray()), "x", listOf("10.0.0.2"), 1)!!.app)
        assertNull(lanHint(txt, "x", listOf(""), 8920))
    }
}
