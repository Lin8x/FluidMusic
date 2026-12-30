package org.fluidmusic.android

import kotlinx.serialization.json.Json
import org.fluidmusic.android.data.AwayGuide
import org.fluidmusic.android.data.AwayJob
import org.fluidmusic.android.data.AwayMark
import org.fluidmusic.android.data.AwayState
import org.fluidmusic.android.data.awayProgress
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class AwayTest {
    private val json = Json { ignoreUnknownKeys = true }

    @Test fun theGuideCanBeRead() {
        var dir: File? = File("").absoluteFile
        while (dir != null && !File(dir, "guide/away.json").exists()) dir = dir.parentFile
        // The server adds these two links.
        val text = File(dir, "guide/away.json").readText().replace("\"links\": {", "\"links\": { \"setup\": \"s\", \"small\": \"k\",")
        val g = json.decodeFromString<AwayGuide>(text)
        assertEquals(4, g.easy.size)
        assertTrue(g.methods.filter { it.address != null }.all { it.kind != null && it.steps.isNotEmpty() })
        assertTrue(g.methods.flatMap { it.steps }.all { s -> (s.open?.size ?: 2) == 2 && s.copy.all { it.size == 2 } })
    }

    @Test fun theStateCanBeRead() {
        val s = json.decodeFromString<AwayState>("""{"ways":[{"kind":"vpn","name":"VPN","url":"http://100.64.0.7:8920","gate":false,"working":null,"problem":null}],"job":null,"no_easy":null,"container":true,"home":[]}""")
        assertNull(s.ways.single().working)
    }

    @Test fun progressStopsWhereItFailed() {
        val m = { j: AwayJob?, gate: Boolean -> awayProgress(j, gate).map { it.second } }
        assertEquals(listOf(AwayMark.Now, AwayMark.Waiting, AwayMark.Waiting, AwayMark.Waiting), m(null, true))
        assertEquals(listOf(AwayMark.Done, AwayMark.Failed, AwayMark.Waiting), m(AwayJob("address", false, false, "no"), false))
        assertEquals(List(4) { AwayMark.Done }, m(AwayJob("connect", true, true), true))
    }
}
