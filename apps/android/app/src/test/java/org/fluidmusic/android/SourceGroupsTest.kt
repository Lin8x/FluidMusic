package org.fluidmusic.android

import org.fluidmusic.android.data.GROUPED_PLUGINS
import org.fluidmusic.android.data.SERVICES
import org.fluidmusic.android.data.SOURCE_GROUPS
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SourceGroupsTest {
    @Test
    fun everyServiceIsInExactlyOneGroup() {
        val listed = SOURCE_GROUPS.flatMap { it.services }
        assertEquals(listed.size, listed.toSet().size)
        assertEquals(SERVICES.map { it.id }.toSet(), listed.toSet())
    }

    @Test
    fun pluginsAreInOneGroupEach() {
        val listed = SOURCE_GROUPS.flatMap { it.plugins }
        assertEquals(listed.size, GROUPED_PLUGINS.size)
        assertTrue("links" in GROUPED_PLUGINS)
        assertTrue("fma" in GROUPED_PLUGINS)
    }
}
