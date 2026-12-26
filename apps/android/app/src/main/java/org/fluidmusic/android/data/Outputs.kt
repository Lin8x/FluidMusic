package org.fluidmusic.android.data

import android.media.AudioDeviceInfo

// The speakers and headphones this device can play on right now. Kept free of
// the player so it can be tested; AudioOutputs.kt in playback uses it.

enum class OutputKind { Speaker, Earpiece, Wired, Usb, Tv, Bluetooth }

/** Somewhere sound can come out. [name] is a Bluetooth or USB device's own name, null for the rest. */
data class Output(val kind: OutputKind, val name: String? = null)

/** What an Android audio device is to a listener, or null for the ones music can't be sent to (calls, casting internals…). */
fun outputKind(type: Int): OutputKind? = when (type) {
    AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> OutputKind.Speaker
    AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> OutputKind.Earpiece
    AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
    AudioDeviceInfo.TYPE_LINE_ANALOG, AudioDeviceInfo.TYPE_LINE_DIGITAL, AudioDeviceInfo.TYPE_AUX_LINE,
    -> OutputKind.Wired
    AudioDeviceInfo.TYPE_USB_DEVICE, AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_USB_ACCESSORY,
    AudioDeviceInfo.TYPE_DOCK, AudioDeviceInfo.TYPE_DOCK_ANALOG,
    -> OutputKind.Usb
    AudioDeviceInfo.TYPE_HDMI, AudioDeviceInfo.TYPE_HDMI_ARC, AudioDeviceInfo.TYPE_HDMI_EARC -> OutputKind.Tv
    // Not TYPE_BLUETOOTH_SCO: that's the same headset's line for calls.
    AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_BLE_HEADSET, AudioDeviceInfo.TYPE_BLE_SPEAKER,
    AudioDeviceInfo.TYPE_HEARING_AID,
    -> OutputKind.Bluetooth
    else -> null
}

/** The output for an Android device type and product name. Android gives the phone's own [model] when a device has no name. */
fun outputOf(type: Int, product: String?, model: String?): Output? {
    val kind = outputKind(type) ?: return null
    val named = kind == OutputKind.Bluetooth || kind == OutputKind.Usb
    return Output(kind, product?.trim()?.takeIf { named && it.isNotEmpty() && it != model })
}

/** Where Android sends music by itself, for versions that can't be asked: what was connected on purpose, before the built-in speaker. */
fun likelyOutput(all: List<Output>): Output? =
    listOf(OutputKind.Bluetooth, OutputKind.Usb, OutputKind.Wired, OutputKind.Tv, OutputKind.Speaker)
        .firstNotNullOfOrNull { k -> all.firstOrNull { it.kind == k } }

/**
 * Whether the output you picked still holds after devices came or went. Newly
 * connected headphones take the music, as everywhere on Android, and a device
 * that's gone can't be played on.
 */
fun keepsPick(pick: Output, before: List<Output>, after: List<Output>): Boolean = pick in after && before.containsAll(after)
