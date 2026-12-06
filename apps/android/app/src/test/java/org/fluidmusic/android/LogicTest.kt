package org.fluidmusic.android

import org.fluidmusic.android.data.Clock
import org.fluidmusic.android.data.Playlist
import org.fluidmusic.android.data.ProfileData
import org.fluidmusic.android.data.Settings
import org.fluidmusic.android.data.SyncedData
import org.fluidmusic.android.data.SyncedProfile
import org.fluidmusic.android.data.contrast
import org.fluidmusic.android.data.formatTime
import org.fluidmusic.android.data.hexToHsl
import org.fluidmusic.android.data.hslToHex
import org.fluidmusic.android.data.json
import org.fluidmusic.android.data.merge
import org.fluidmusic.android.data.mix
import org.fluidmusic.android.data.normaliseUrl
import org.fluidmusic.android.data.palette
import org.fluidmusic.android.data.stamp
import org.fluidmusic.android.data.validToken
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LogicTest {
    private fun base() = SyncedData(profile = SyncedProfile("Sam", "#5E5CE6"))

    @Test
    fun themeMathMatchesTheDesktopApp() {
        assertEquals("#A6A5F1", mix("#5E5CE6", "#FFFFFF", .45))
        assertEquals("#808080", mix("#000000", "#FFFFFF", .5))
        assertEquals("#141416", palette("fluid", emptyMap(), false).bg)
        assertEquals("#F2F2F7", palette("fluid", emptyMap(), true).bg)
        assertEquals("#112233", palette("ember", mapOf("accent" to "#112233", "bg" to "red"), false).accent)
        for (hex in listOf("#5E5CE6", "#1FA88F", "#E0582B")) {
            val (h, s, l) = hexToHsl(hex)
            val back = hslToHex(h, s, l).removePrefix("#").toInt(16)
            val orig = hex.removePrefix("#").toInt(16)
            for (shift in listOf(16, 8, 0)) assertTrue(kotlin.math.abs(((back shr shift) and 255) - ((orig shr shift) and 255)) <= 3)
        }
        assertTrue(contrast("#000000", "#FFFFFF") > 20.9)
    }

    @Test
    fun likesMergeLikeTheDesktopApp() {
        val a = base().copy(likes = listOf("s|1", "s|2"), clock = Clock(likes = mapOf("s|1" to 10.0, "s|2" to 11.0)))
        val b = base().copy(likes = listOf("s|3"), clock = Clock(likes = mapOf("s|3" to 12.0, "s|2" to -20.0)))
        assertEquals(listOf("s|1", "s|3"), merge(a, b).likes.sorted())
        assertEquals(listOf("s|1", "s|3"), merge(b, a).likes.sorted())
    }

    @Test
    fun playlistsMergeByIdWithDeletesAndLaterEdits() {
        val a = base().copy(
            playlists = listOf(Playlist("p1", "Old name"), Playlist("p2", "Keep")),
            clock = Clock(playlists = mapOf("p1" to 5.0, "p2" to 5.0)),
        )
        val b = base().copy(
            playlists = listOf(Playlist("p1", "New name", listOf("s|1")), Playlist("p3", "From B")),
            clock = Clock(playlists = mapOf("p1" to 9.0, "p2" to -8.0, "p3" to 7.0)),
        )
        assertEquals(listOf("New name", "From B"), merge(a, b).playlists.map { it.name })
    }

    @Test
    fun stampRecordsChanges() {
        val before = ProfileData()
        val after = ProfileData(likes = listOf("s|1"), settings = Settings(theme = "rose"))
        val c = stamp(Clock(), before, after, 100.0)
        assertEquals(100.0, c.likes["s|1"]!!, 0.0)
        assertEquals(100.0, c.settings, 0.0)
        assertEquals(-200.0, stamp(c, after, before, 200.0).likes["s|1"]!!, 0.0)
    }

    @Test
    fun readsDesktopProfileJson() {
        // The desktop app writes this shape; Android must read it (and ignore extras).
        val d = json.decodeFromString(
            ProfileData.serializer(),
            """{"v":1,"settings":{"theme":"rose","appear":"Light","volume":0.5,"newThing":1},"likes":["x|1"],"playlists":[],"clock":{"likes":{"x|1":1700000000000},"playlists":{},"settings":0}}""",
        )
        assertEquals("rose", d.settings.theme)
        assertEquals(listOf("x|1"), d.likes)
    }

    @Test
    fun addressesAndTokens() {
        assertEquals("http://fluid.home.lan:8920", normaliseUrl("fluid.home.lan:8920/"))
        assertEquals("https://x.example/music", normaliseUrl("https://x.example/music//"))
        assertEquals("", normaliseUrl("  "))
        assertTrue(validToken("fm_" + "a".repeat(64)))
        assertFalse(validToken("fm_short"))
        assertEquals("4:17", formatTime(257))
        assertEquals("1:02:05", formatTime(3725))
    }
}
