package org.fluidmusic.android

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import org.fluidmusic.android.data.FoundSong
import org.fluidmusic.android.data.SongLookup
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.json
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
}
