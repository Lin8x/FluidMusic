package org.fluidmusic.android.data

import android.content.Context
import kotlinx.coroutines.delay
import kotlinx.serialization.Serializable

// Syncing with a device on the same network, with no server and no token. One
// of the two keeps the encrypted sync data in the library inside its app; the
// other reaches it through the encrypted channel (server/src/nearby.rs). The
// steps are the same in the computer app (apps/desktop/src/lib/nearby.ts).

/** How other devices see this one now, and which of them ask to sync. */
@Serializable
data class NearbyVisible(val id: String, val port: Int, val requests: List<LinkRequest> = emptyList())

/** The way to the device this one syncs with, on this device. */
@Serializable
data class NearbyWay(val url: String, val token: String)

@Serializable
data class NearbyPair(val code: String, val public_key: String, val name: String = "")

class Nearby(private val ctx: Context, private val app: AppState, private val sync: Sync) {
    /** Which linked device each synced device is, so removing one removes both. */
    private val links = ctx.getSharedPreferences("nearby-links", Context.MODE_PRIVATE)

    val me = modelName()

    private fun own() = app.conn?.takeIf { it.local }?.let { Api(it) } ?: throw ApiException(0, "Music isn't kept on this device")

    suspend fun visible(): NearbyVisible = own().nearbyVisible(me)

    /** Asks [d] to sync; both screens then show the digits this returns. */
    suspend fun ask(d: NearbyDevice): String = own().nearbyLink(d.url, me, deviceKind(ctx))

    /** After [ask]: waits for the yes there, then joins its sync, with a new profile if [fresh]. Returns its name. */
    suspend fun finish(fresh: Boolean): String {
        val a = own()
        val name = a.nearbyFinish()
        try {
            val way = a.nearbyOpen()
            val c = ServerConn(way.url, way.token, name, linked = true, nearby = true)
            sync.join(Api(c), me, fresh)
            app.chooseSyncServer(c)
        } catch (e: Exception) {
            runCatching { a.nearbyForget() }
            throw e
        }
        return name
    }

    /** Stops waiting for the other person's yes. */
    suspend fun cancel() = own().nearbyForget()

    /** Says yes to a device: it gets this profile's sync, and nothing else. */
    suspend fun approve(r: LinkRequest) {
        val a = own()
        val before = app.syncServer
        if (before == null) app.chooseSyncServer(ServerConn("", "", self = true))
        val device = try {
            if (app.data.sync == null) sync.enable(me)
            a.approveLink(r.id, "sync")
        } catch (e: Exception) {
            // Nothing joined, so nothing is left behind but this device's own sync.
            if (app.data.sync == null) app.chooseSyncServer(before)
            throw e
        }
        // It asks for the sync key now, through its own encrypted channel.
        repeat(60) {
            val p = a.nearbyPair(device)
            if (p != null) {
                val id = sync.approve(Sync.PendingLink(p.code, r.name, p.public_key, ""))
                links.edit().putString(id, device).apply()
                return
            }
            delay(1000)
        }
        throw ApiException(0, "“${r.name}” stopped answering. Try again on it.")
    }

    suspend fun deny(r: LinkRequest) = own().denyLink(r.id)

    /** Cuts off a device that synced through this one. */
    suspend fun forget(syncDevice: String) {
        links.getString(syncDevice, null)?.let { own().removeLinked(it) }
        links.edit().remove(syncDevice).apply()
    }

    /** On the device that joined: stops syncing here. The other one keeps its data. */
    suspend fun leave() {
        sync.leave()
        app.chooseSyncServer(null)
        runCatching { own().nearbyForget() }
    }
}
