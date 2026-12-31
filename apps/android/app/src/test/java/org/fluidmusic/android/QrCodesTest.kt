package org.fluidmusic.android

import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import org.fluidmusic.android.ui.isInvite
import org.fluidmusic.android.ui.readQr
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class QrCodesTest {
    @Test
    fun readsTheCodeInACameraPicture() {
        val text = "fluidmusic://link?v=1&k=${"ab".repeat(32)}&c=K7MQ4XRD&a=http://192.168.1.20:8920,https://music.example.com"
        val m = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 300, 300)
        // Cameras pad each row of the picture.
        val stride = 320
        val luma = ByteArray(stride * 300) { i -> if (i % stride < 300 && m[i % stride, i / stride]) 0 else -1 }
        assertEquals(text, readQr(luma, stride, 300, 300))
        assertNull(readQr(ByteArray(stride * 300), stride, 300, 300))
    }

    @Test
    fun onlyAServersCodeCounts() {
        assertTrue(isInvite("fluidmusic://link?v=1&k=1"))
        assertFalse(isInvite("https://example.com"))
    }
}
