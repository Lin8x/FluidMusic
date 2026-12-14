package org.fluidmusic.android

import org.fluidmusic.android.data.ExternalKey
import org.fluidmusic.android.data.PluginField
import org.fluidmusic.android.data.PluginList
import org.fluidmusic.android.data.PluginState
import org.fluidmusic.android.data.PluginView
import org.fluidmusic.android.data.ServiceIds
import org.fluidmusic.android.data.Settings
import org.fluidmusic.android.data.importRequest
import org.fluidmusic.android.data.isLink
import org.fluidmusic.android.data.json
import org.fluidmusic.android.data.pluginStatus
import org.fluidmusic.android.data.withService
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PluginsTest {
    private fun plugin(on: Boolean = true, error: String? = null, settings: List<PluginField> = emptyList()) =
        PluginView(id = "demo", name = "Demo", on = on, crashes = if (error != null) 3 else 0, error = error, settings = settings)

    @Test
    fun saysWhyAPluginIsOffWaitingOrOn() {
        assertEquals(PluginState.On, pluginStatus(plugin()).second)
        assertEquals("Off", pluginStatus(plugin(on = false)).first)
        assertEquals(PluginState.Stopped, pluginStatus(plugin(on = false, error = "took too long")).second)
        assertEquals(PluginState.Waiting, pluginStatus(plugin(settings = listOf(PluginField("url", "Address")))).second)
    }

    @Test
    fun onlySendsKeysThatAreOnAndComplete() {
        val none = Settings().importRequest(" https://www.deezer.com/playlist/1 ")
        assertEquals("https://www.deezer.com/playlist/1", none.url)
        assertNull(none.spotify)
        val s = Settings().withService(ServiceIds.SPOTIFY) { it.copy(added = true, on = true, clientId = " id ", clientSecret = "secret") }
        assertEquals(ExternalKey("id", "secret"), s.importRequest("https://open.spotify.com/playlist/x").spotify)
        val off = s.withService(ServiceIds.SPOTIFY) { it.copy(on = false) }
        assertNull(off.importRequest("https://open.spotify.com/playlist/x").spotify)
    }

    @Test
    fun knowsAPastedLink() {
        assertTrue(isLink("https://www.deezer.com/playlist/123"))
        assertFalse(isLink("http://example.org/x"))
        assertFalse(isLink("harbor lights"))
    }

    @Test
    fun readsTheServersList() {
        val text = """{"installed":[{"id":"links","name":"Playlist links","by":"FluidMusic","version":"1.0.0","kind":"Import","about":"x","perms":["Network: deezer.com"],"reviewed":true,"installed":true,"on":true,"crashes":0,"error":null,"settings":[],"color":"#FF3B30"}],"catalog":[]}"""
        val l = json.decodeFromString(PluginList.serializer(), text)
        assertEquals("Import", l.installed.single().kind)
        assertTrue(l.installed.single().on)
    }
}
