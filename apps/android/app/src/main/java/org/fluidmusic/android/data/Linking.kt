package org.fluidmusic.android.data

import android.content.Context
import android.os.Build
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import org.fluidmusic.vault.VaultException
import org.fluidmusic.vault.linkBegin

// Linking this device to a server with its own key, and the devices linked to
// a server. The work is in the Rust code all apps share (server/src/gateway.rs).

/** A device or server linked with its own key. */
@Serializable
data class LinkedDevice(
    val id: String,
    val name: String,
    val kind: String,
    /** "full", "listen", "sync" or "backups". */
    val permission: String,
    /** "Security chip" or "Software key". */
    val key: String,
    val approved_by: String,
    val last_seen: Long? = null,
    /** "home", "vpn" or "public". */
    val route: String? = null,
)

/** A device waiting for approval; [digits] must be the same on its screen. */
/** Something another device did away from home. */
@Serializable
data class LinkEvent(val at: Long, val who: String, val what: String)

@Serializable
data class LinkRequest(val id: String, val name: String, val kind: String, val wants: String, val digits: String)

@Serializable
data class LinkCode(val code: String, val seconds: Int, val addresses: List<String> = emptyList(), val qr_rows: List<String> = emptyList())

/** This device's link. [route]: "Home network", "VPN"…; null while not connected. */
@Serializable
data class LinkConnection(val name: String, val device: String, val route: String? = null, val never_public: Boolean = false)

/** One line of "Test connection". [ok] is null when it isn't needed or can't be told. */
@Serializable
data class LinkTest(val ok: Boolean? = null, val what: String, val note: String = "")

/** The first request that wasn't [before] the code was shown: that one used this code. */
fun newRequest(before: Set<String>, now: List<LinkRequest>): LinkRequest? = now.firstOrNull { it.id !in before }

/** "Confirm it's you": asked before risky things on a linked server, such as deleting songs. */
object ConfirmYou {
    /** The question being asked; null when none is. */
    var asking by mutableStateOf<CompletableDeferred<Boolean>?>(null)
        private set

    /** Two at once share one question. */
    suspend fun ask(): Boolean = question().await()

    @Synchronized
    private fun question() = asking ?: CompletableDeferred<Boolean>().also { asking = it }

    @Synchronized
    fun answer(ok: Boolean) {
        val a = asking ?: return
        asking = null
        a.complete(ok)
    }
}

/** What the Rust code says went wrong, in plain words. */
fun linkError(e: Throwable): String = (if (e is VaultException.Other) e.detail else e.message)?.ifBlank { null } ?: "Something went wrong"

data class LinkAsk(val digits: String, val id: String)

/** What other devices call this one. */
fun modelName(): String = Build.MODEL?.takeIf { it.isNotBlank() } ?: "Android"

fun deviceKind(ctx: Context): String = when {
    ctx.packageManager.hasSystemFeature(android.content.pm.PackageManager.FEATURE_LEANBACK) -> "tv"
    ctx.resources.configuration.smallestScreenWidthDp >= 600 -> "tablet"
    else -> "phone"
}

/** Asks the server at [address] to link this device (without a [code], only while it's linking); both screens then show the same digits. */
suspend fun askLink(ctx: Context, address: String, code: String): LinkAsk = withContext(Dispatchers.IO) {
    val r = linkBegin(address, code, modelName(), deviceKind(ctx))
    LinkAsk(r.digits, r.id)
}

/**
 * Turns a token sign-in into a proper link. This device is trusted already
 * (its token is an admin's, at home), so it approves itself, after checking
 * that the server saw the same number.
 */
suspend fun upgradeLink(ctx: Context, app: AppState) {
    val api = app.api ?: throw ApiException(0, "Can't reach the server")
    val asked = askLink(ctx, api.conn.url, api.newLinkCode().code)
    val seen = api.linkRequests().firstOrNull { it.id == asked.id }
    if (seen == null || seen.digits != asked.digits) {
        if (seen != null) api.denyLink(seen.id)
        throw ApiException(0, "Something on the network got in between, so nothing was changed.")
    }
    api.approveLink(asked.id, "full")
    // Downloads and the kept library stay filed under the old address.
    app.finishLink(api.conn.filed)
}
