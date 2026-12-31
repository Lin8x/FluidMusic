package org.fluidmusic.android

import org.fluidmusic.android.ui.greetedName
import org.junit.Assert.assertEquals
import org.junit.Test

class WelcomeTest {
    @Test
    fun greetsByNameOnlyOnceTheyChoseOne() {
        assertEquals("", greetedName("Me", "Me"))
        assertEquals("", greetedName(null, "Me"))
        assertEquals(", Sam", greetedName("Sam", "Me"))
    }
}
