package org.fluidmusic.android

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.fluidmusic.android.data.Api
import org.fluidmusic.android.data.ApiException
import org.fluidmusic.android.data.ConfirmYou
import org.fluidmusic.android.data.LinkRequest
import org.fluidmusic.android.data.ServerConn
import org.fluidmusic.android.data.THIS_DEVICE
import org.fluidmusic.android.data.keptKey
import org.fluidmusic.android.data.newRequest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.fluidmusic.android.data.asksAgain
import org.fluidmusic.android.data.x963
import org.junit.Test

class LinkingTest {
    @Test
    fun asksForThePinAgainOnlyAfterTheTimeSet() {
        assertEquals(listOf(false, true, false), listOf(asksAgain(299_999, 5), asksAgain(300_000, 5), asksAgain(Long.MAX_VALUE, 0)))
    }

    @Test
    fun aPublicPointIsAlways65Bytes() {
        val p = x963(java.math.BigInteger.ONE.toByteArray(), java.math.BigInteger("f".repeat(64), 16).toByteArray())
        assertEquals("04" + "0".repeat(63) + "1" + "f".repeat(64), p.joinToString("") { "%02x".format(it) })
    }

    /** What each call was sent with: null, or the X-Confirmed header. */
    private val sent = mutableListOf<String?>()

    /** A server that wants every call confirmed. */
    private fun api(linked: Boolean = true) = Api(
        ServerConn("http://127.0.0.1:1", "fm_x", linked = linked),
        OkHttpClient.Builder().addInterceptor { c ->
            val yes = c.request().header("X-Confirmed")
            sent += yes
            Response.Builder().request(c.request()).protocol(Protocol.HTTP_1_1).code(if (yes == null) 428 else 200).message("")
                .body("{}".toResponseBody("application/json".toMediaType())).build()
        }.build(),
    )

    private fun remove(api: Api, answer: Boolean?): Int = runBlocking {
        if (answer != null) launch(Dispatchers.Default) {
            while (ConfirmYou.asking == null) Thread.sleep(5)
            ConfirmYou.answer(answer)
        }
        try {
            api.removeLinked("d1")
            200
        } catch (e: ApiException) {
            e.status
        }
    }

    @Test fun riskyCallsAreSentAgainOnceConfirmed() {
        assertEquals(200, remove(api(), true))
        assertEquals(listOf(null, "1"), sent)
        assertNull(ConfirmYou.asking)
    }

    @Test fun nothingMoreIsSentWhenCancelled() {
        assertEquals(428, remove(api(), false))
        assertEquals(listOf<String?>(null), sent)
    }

    @Test fun onlyLinkedServersAsk() {
        assertEquals(428, remove(api(linked = false), null))
        assertEquals(listOf<String?>(null), sent)
    }

    @Test fun aRequestFromBeforeTheCodeIsNotOffered() {
        val old = LinkRequest("old", "Someone else", "phone", "full", "000 000")
        val new = LinkRequest("new", "Test phone", "phone", "full", "417 902")
        assertNull(newRequest(setOf("old"), listOf(old)))
        assertEquals(new, newRequest(setOf("old"), listOf(old, new)))
    }

    @Test fun downloadsStayFiledWhenTheAddressChanges() {
        val c = ServerConn("http://127.0.0.1:5000", "t", linked = true, key = "http://192.168.1.20:8920")
        assertEquals("http://192.168.1.20:8920", keptKey(c))
        assertEquals("http://192.168.1.20:8920", keptKey(ServerConn("http://192.168.1.20:8920", "t")))
        assertEquals(THIS_DEVICE, keptKey(ServerConn("http://127.0.0.1:5000", "t", local = true)))
    }
}
