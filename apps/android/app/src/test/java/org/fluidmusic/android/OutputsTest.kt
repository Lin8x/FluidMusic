package org.fluidmusic.android

import android.media.AudioDeviceInfo
import org.fluidmusic.android.data.Output
import org.fluidmusic.android.data.OutputKind
import org.fluidmusic.android.data.keepsPick
import org.fluidmusic.android.data.likelyOutput
import org.fluidmusic.android.data.outputOf
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OutputsTest {
    private val speaker = Output(OutputKind.Speaker)
    private val earpiece = Output(OutputKind.Earpiece)
    private val buds = Output(OutputKind.Bluetooth, "Pebble Buds")

    @Test
    fun namesBluetoothDevicesAndLeavesOutTheirCallLine() {
        assertEquals(buds, outputOf(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, "Pebble Buds", "Phone 1"))
        assertEquals(buds, outputOf(AudioDeviceInfo.TYPE_BLE_HEADSET, "Pebble Buds ", "Phone 1"))
        assertNull(outputOf(AudioDeviceInfo.TYPE_BLUETOOTH_SCO, "Pebble Buds", "Phone 1"))
        assertNull(outputOf(AudioDeviceInfo.TYPE_TELEPHONY, "Phone 1", "Phone 1"))
    }

    @Test
    fun doesNotCallADeviceByThePhonesModel() {
        assertEquals(speaker, outputOf(AudioDeviceInfo.TYPE_BUILTIN_SPEAKER, "Phone 1", "Phone 1"))
        assertEquals(Output(OutputKind.Bluetooth), outputOf(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, "Phone 1", "Phone 1"))
        assertEquals(Output(OutputKind.Usb), outputOf(AudioDeviceInfo.TYPE_USB_HEADSET, "", "Phone 1"))
    }

    @Test
    fun guessesWhatWasConnectedOnPurpose() {
        assertEquals(buds, likelyOutput(listOf(speaker, earpiece, buds)))
        assertEquals(speaker, likelyOutput(listOf(speaker, earpiece)))
        assertNull(likelyOutput(emptyList()))
    }

    @Test
    fun aPickHoldsUntilItsDeviceGoesOrANewOneConnects() {
        val both = listOf(speaker, earpiece, buds)
        val alone = listOf(speaker, earpiece)
        assertTrue(keepsPick(speaker, both, both))
        assertTrue(keepsPick(speaker, both, alone))
        assertFalse(keepsPick(buds, both, alone))
        assertFalse(keepsPick(speaker, alone, both))
    }
}
