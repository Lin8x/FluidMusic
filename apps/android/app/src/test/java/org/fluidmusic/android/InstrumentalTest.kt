package org.fluidmusic.android

import org.fluidmusic.android.data.Facet
import org.fluidmusic.android.data.Filters
import org.fluidmusic.android.data.Hit
import org.fluidmusic.android.data.Kind
import org.fluidmusic.android.data.RadioRef
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.Vocals
import org.fluidmusic.android.data.filtered
import org.fluidmusic.android.data.isInstrumental
import org.fluidmusic.android.data.options
import org.fluidmusic.android.data.pickVocals
import org.fluidmusic.android.data.toggle
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The same names as the desktop app's instrumental.test.ts. */
class InstrumentalTest {
    private val yes = listOf(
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
    )
    private val no = listOf(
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
    )

    @Test
    fun knowsThemByTheirName() {
        assertEquals(emptyList<String>(), yes.filter { !isInstrumental(it) })
        assertEquals(emptyList<String>(), no.filter { isInstrumental(it) })
    }

    @Test
    fun aSongCalledKaraokeIsNotOne() {
        assertFalse(isInstrumental("Okon - Karaoke", "Okon"))
        assertTrue(isInstrumental("Low Tide - Karaoke", "Okon"))
        assertTrue(isInstrumental("Okon - Low Tide (Karaoke)", "Okon"))
    }

    @Test
    fun goesByGenreAndAlbumToo() {
        assertTrue(isInstrumental("Low Tide", genre = "Instrumental Rock"))
        assertFalse(isInstrumental("Low Tide", genre = "Folk"))
        assertTrue(isInstrumental("Low Tide", album = "Harbour (Instrumentals)"))
        assertTrue(isInstrumental("Low Tide", album = "Harbour - Instrumental Version"))
        assertTrue(isInstrumental("Low Tide", album = "Harbour Instrumentals"))
        assertFalse(isInstrumental("Low Tide", album = "Harbour + Instrumentals"))
        assertFalse(isInstrumental("Low Tide", album = "Harbour (With Instrumentals)"))
        assertFalse(isInstrumental("Low Tide (Acapella)", album = "Harbour (Instrumentals)"))
    }

    @Test
    fun filtersForAndAgainstThem() {
        val list = listOf(Track(1, title = "Low Tide"), Track(2, title = "Low Tide (Instrumental)"))
        assertEquals(list, list.pickVocals(null))
        assertEquals(listOf(2L), list.pickVocals(Vocals.Only).map { it.id })
        assertEquals(listOf(1L), list.pickVocals(Vocals.None).map { it.id })
    }

    @Test
    fun searchOffersTheFilterOnlyWhenThereAreSome() {
        val hits = listOf(
            Hit("sung", Kind.Song, "Your library"),
            Hit("inst", Kind.Song, "YouTube", instrumental = true),
            Hit("album", Kind.Album, "Your library"),
        )
        assertEquals(listOf("Only instrumentals 1", "No instrumentals 1"), hits.options(Filters(), Facet.Instrumentals).map { "${it.value} ${it.count}" })
        assertEquals(listOf("inst"), hits.filtered(Filters().toggle(Facet.Instrumentals, "Only instrumentals")).map { it.ref })
        // Albums and artists stay when instrumentals are left out.
        assertEquals(listOf("sung", "album"), hits.filtered(Filters().toggle(Facet.Instrumentals, "No instrumentals")).map { it.ref })
        assertTrue(hits.filter { !it.instrumental }.options(Filters(), Facet.Instrumentals).isEmpty())
    }
}
