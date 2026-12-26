package org.fluidmusic.android

import org.fluidmusic.android.data.DeletedBatch
import org.fluidmusic.android.data.DeletedSong
import org.fluidmusic.android.ui.deletedGroups
import org.junit.Assert.assertEquals
import org.junit.Test

/** Recently deleted. The same cases as the desktop app's DeleteSong.test.tsx. */
class DeletedSongsTest {
    private fun song(id: String, batch: String?) = DeletedSong(id, batch = batch?.let { DeletedBatch(it, "Harbor Lights") })

    @Test
    fun listsSongsDeletedTogetherUnderOneName() = assertEquals(
        listOf("Harbor Lights" to listOf("a", "c"), null to listOf("b"), null to listOf("e")),
        deletedGroups(listOf(song("a", "x"), song("b", null), song("c", "x"), song("e", "y"))).map { (name, songs) -> name to songs.map { it.id } },
    )

    @Test
    fun countsTheDaysLeft() {
        val d = DeletedSong("a", expires_at = 1_000_000)
        assertEquals(30, d.daysLeft(1_000_000 - 30 * 86_400))
        assertEquals(1, d.daysLeft(1_000_000 - 60))
        assertEquals(1, d.daysLeft(1_000_001))
    }
}
