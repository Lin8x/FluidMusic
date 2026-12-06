package org.fluidmusic.android

import org.fluidmusic.vault.VaultException
import org.fluidmusic.vault.backupCreate
import org.fluidmusic.vault.backupOpen
import org.fluidmusic.vault.createProfile
import org.fluidmusic.vault.readData
import org.fluidmusic.vault.setDecoy
import org.fluidmusic.vault.syncDeviceKeys
import org.fluidmusic.vault.syncDevicePublic
import org.fluidmusic.vault.syncNewKey
import org.fluidmusic.vault.syncUnwrapKey
import org.fluidmusic.vault.syncWrapKey
import org.fluidmusic.vault.unlockProfile
import org.fluidmusic.vault.validateSecret
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Drives the real Rust vault through the generated Kotlin bindings. */
class VaultTest {
    private val device = ByteArray(32) { 7 }

    @Test
    fun profileLockAndDecoy() {
        val c = createProfile("Sam", "#5E5CE6", null, "pin", "2468", """{"likes":["a"]}""", 1uL, device)
        val withDecoy = setDecoy(c.profile, c.session, "0000", "{}", device)
        val wrong = unlockProfile(withDecoy, "1111", 1uL, device)
        assertTrue(wrong.error is VaultException.Wrong)
        assertNull(wrong.session)
        val normal = unlockProfile(wrong.profile, "2468", 1uL, device)
        assertEquals("normal", normal.session!!.mode())
        assertEquals("""{"likes":["a"]}""", readData(normal.profile, normal.session!!))
        val decoy = unlockProfile(normal.profile, "0000", 1uL, device)
        assertEquals("decoy", decoy.session!!.mode())
        assertEquals("{}", readData(decoy.profile, decoy.session!!))
        // Another device (different secret) can't open it.
        assertTrue(unlockProfile(decoy.profile, "2468", 1uL, ByteArray(32)).error is VaultException.Wrong)
    }

    @Test
    fun rules() {
        assertEquals("", validateSecret("pin", "123456789012"))
        assertEquals("pin_length", validateSecret("pin", "1234567890123"))
        assertEquals("pin_digits", validateSecret("pin", "12a"))
        assertEquals("password_length", validateSecret("password", "short"))
    }

    @Test
    fun syncKeysAndBackups() {
        val keys = syncDeviceKeys()
        val key = syncNewKey()
        val wrapped = syncWrapKey(syncDevicePublic(keys), key, "space")
        assertEquals(key, syncUnwrapKey(keys, wrapped, "space"))
        val file = backupCreate("{}", "backup password", 1uL)
        assertEquals("{}", backupOpen(file, "backup password"))
        try {
            backupOpen(file, "not the password")
            throw AssertionError("expected WrongPassword")
        } catch (e: VaultException.WrongPassword) {
            // expected
        }
    }
}
