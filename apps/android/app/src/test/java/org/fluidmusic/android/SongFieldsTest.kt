package org.fluidmusic.android

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import org.fluidmusic.android.data.FoundSong
import org.fluidmusic.android.data.SongLookup
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.json
import org.fluidmusic.android.data.sourceName
import org.fluidmusic.android.ui.SongFields
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SongFieldsTest {
    private val untagged = Track(id = 1, title = "Harbor Lights", artist = "Night Drive", codec = "MP3")

    @Test
    fun onlyChangedFieldsAreSent() {
        val before = SongFields.of(untagged)
        assertTrue(before.changes(before).isEmpty())
        val after = before.copy(title = "  Harbor Lights (Live) ", artist = "", year = "2019")
        val c = after.changes(before)
        assertEquals(JsonPrimitive("Harbor Lights (Live)"), c["title"])
        assertEquals(JsonNull, c["artist"])
        assertEquals(JsonPrimitive(2019), c["year"])
        assertEquals(3, c.size)
    }

    @Test
    fun aLookupFillsWhatItKnows() {
        val found = FoundSong(source = "iTunes", title = "Low Tide", artist = "Harbor Lights", album = "Salt", year = 2019)
        val f = SongFields.of(untagged).copy(genre = "Indie").with(found)
        assertEquals("Low Tide", f.title)
        assertEquals("Salt", f.album)
        assertEquals("2019", f.year)
        assertEquals("Indie", f.genre)
    }

    @Test
    fun readsTheLookupAnswer() {
        val body = """{"query":"x","results":[{"source":"Deezer","title":"Low Tide","artist":"Harbor Lights","cover":"abc","score":88,"extra":1}],
            "sources":[{"source":"Deezer","found":1,"error":null},{"source":"LRCLIB","found":0,"error":"didn't answer"}],"lookups":[]}"""
        val r = json.decodeFromString(SongLookup.serializer(), body)
        assertEquals(88, r.results[0].score)
        assertEquals("didn't answer", r.sources[1].error)
    }

    @Test
    fun pickingFieldByField() {
        val results = listOf(
            FoundSong(source = "YouTube", title = "Low Tide", artist = "Harbor Lights VEVO", link = "https://youtu.be/dQw4w9WgXcQ", from_source = true),
            FoundSong(source = "iTunes", title = "Low Tide", artist = "Harbor Lights", album = "Salt"),
            FoundSong(source = "Deezer", title = "Low tide", artist = "harbor lights", album = "Salt (Deluxe)"),
        )
        assertEquals(listOf("Low Tide" to listOf("YouTube", "iTunes", "Deezer")), SongFields.choices(results, "Harbor Lights") { it.title })
        assertEquals(listOf("Harbor Lights VEVO" to listOf("YouTube")), SongFields.choices(results, "Harbor Lights") { it.artist })
        assertEquals(listOf("Salt", "Salt (Deluxe)"), SongFields.choices(results, "") { it.album }.map { it.first })
        // The source link travels with the rest.
        val f = SongFields.of(untagged).with(results[0])
        assertEquals("https://youtu.be/dQw4w9WgXcQ", f.source)
        assertEquals(JsonPrimitive("https://youtu.be/dQw4w9WgXcQ"), f.changes(SongFields.of(untagged))["source"])
    }

    @Test
    fun namesTheSourceSite() {
        assertEquals("YouTube", sourceName("https://www.youtube.com/watch?v=x"))
        assertEquals("YouTube Music", sourceName("https://music.youtube.com/watch?v=x"))
        assertEquals("SoundCloud", sourceName("https://m.soundcloud.com/a/b"))
        assertEquals("example.org", sourceName("https://example.org/x"))
    }
}
