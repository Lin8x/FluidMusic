package org.fluidmusic.android.data

import android.content.Context
import android.content.pm.PackageManager
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.os.Handler
import android.os.Looper
import java.net.InetAddress
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import org.fluidmusic.vault.findNearby

/** What this device heard announced on the network; the Rust code then checks it (server/src/nearby.rs). */
@Serializable
data class LanHint(val id: String, val name: String, val version: String, val app: Boolean, val urls: List<String>)

/** A FluidMusic server or app on this network. */
@Serializable
data class NearbyDevice(
    val id: String,
    val name: String,
    val url: String,
    val version: String = "",
    /** Another FluidMusic app, not a server. */
    val app: Boolean = false,
    /** False: it's there, but its firewall doesn't let this device in. */
    val reachable: Boolean = true,
)

/** An announcement's TXT record (id, name, version, app) and addresses; null if there's nothing to try. */
fun lanHint(attrs: Map<String, ByteArray?>, serviceName: String, hosts: List<String>, port: Int): LanHint? {
    val at = hosts.map { it.substringBefore('%') }.filter { it.isNotBlank() }
    if (at.isEmpty() || port <= 0) return null
    fun txt(k: String) = attrs[k]?.decodeToString()?.trim()?.takeIf { it.isNotEmpty() }
    return LanHint(
        txt("id") ?: serviceName, txt("name") ?: serviceName, txt("version") ?: "", txt("app") == "1",
        at.map { "http://${if (it.contains(':')) "[$it]" else it}:$port" },
    )
}

/** Android 17 and later ask before an app may reach anything on the home network. */
object LocalNetwork {
    const val PERMISSION = "android.permission.ACCESS_LOCAL_NETWORK"
    fun allowed(ctx: Context) = Build.VERSION.SDK_INT < 37 || ctx.checkSelfPermission(PERMISSION) == PackageManager.PERMISSION_GRANTED
}

/**
 * Hears FluidMusic servers and apps announce themselves on the local network
 * (mDNS `_fluidmusic._tcp`) with Android's NsdManager. Some networks drop
 * these, so [search] also asks around. Nothing leaves the local network.
 */
class LanFinder(ctx: Context) {
    private val nsd = ctx.getSystemService(NsdManager::class.java)
    private val main = Handler(Looper.getMainLooper())
    private val heard = mutableListOf<LanHint>()
    private var listener: NsdManager.DiscoveryListener? = null
    private val pending = ArrayDeque<NsdServiceInfo>()
    private var resolving = false

    fun start() {
        if (listener != null || nsd == null) return
        val l = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(serviceType: String) {}
            override fun onDiscoveryStopped(serviceType: String) {}
            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
                main.post { listener = null }
            }
            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}
            override fun onServiceFound(info: NsdServiceInfo) {
                main.post {
                    pending.addLast(info)
                    next()
                }
            }
            override fun onServiceLost(info: NsdServiceInfo) {
                main.post { heard.removeAll { it.name == info.serviceName || it.id == info.serviceName } }
            }
        }
        listener = l
        runCatching { nsd.discoverServices("_fluidmusic._tcp", NsdManager.PROTOCOL_DNS_SD, l) }.onFailure { listener = null }
    }

    fun stop() {
        val l = listener ?: return
        listener = null
        runCatching { nsd?.stopServiceDiscovery(l) }
        pending.clear()
    }

    /** What's on this network now, without [ownId] (this device's own library). Takes a few seconds; call it on the main thread. */
    suspend fun search(ownId: String): List<NearbyDevice> {
        val hints = json.encodeToString(ListSerializer(LanHint.serializer()), heard.toList())
        return withContext(Dispatchers.IO) { json.decodeFromString(findNearby(hints, ownId)) }
    }

    private fun addresses(info: NsdServiceInfo): List<InetAddress> =
        if (Build.VERSION.SDK_INT >= 34) info.hostAddresses else @Suppress("DEPRECATION") listOfNotNull(info.host)

    /** Resolves one service at a time (older Android only allows one at once). */
    private fun next() {
        if (resolving || listener == null || nsd == null) return
        val info = pending.removeFirstOrNull() ?: return
        resolving = true
        @Suppress("DEPRECATION")
        nsd.resolveService(info, object : NsdManager.ResolveListener {
            override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
                main.post {
                    resolving = false
                    next()
                }
            }

            override fun onServiceResolved(r: NsdServiceInfo) {
                main.post {
                    resolving = false
                    lanHint(r.attributes ?: emptyMap(), r.serviceName, addresses(r).mapNotNull { it.hostAddress }, r.port)?.let { h ->
                        heard.removeAll { it.id == h.id }
                        heard.add(h)
                    }
                    next()
                }
            }
        })
    }
}

/** Lets other devices on the network find this one while Settings › Sync is open. */
class LanAnnouncer(ctx: Context) {
    private val nsd = ctx.getSystemService(NsdManager::class.java)
    private var listener: NsdManager.RegistrationListener? = null
    private var said: List<Any>? = null

    fun show(id: String, name: String, version: String, port: Int) {
        val now = listOf(id, name, version, port)
        if (said == now || nsd == null) return
        stop()
        val info = NsdServiceInfo().apply {
            serviceName = "$name ${id.take(4)}"
            serviceType = "_fluidmusic._tcp"
            setPort(port)
            setAttribute("id", id)
            setAttribute("name", name)
            setAttribute("version", version)
            setAttribute("app", "1")
        }
        val l = object : NsdManager.RegistrationListener {
            override fun onServiceRegistered(info: NsdServiceInfo) {}
            override fun onServiceUnregistered(info: NsdServiceInfo) {}
            override fun onRegistrationFailed(info: NsdServiceInfo, errorCode: Int) {}
            override fun onUnregistrationFailed(info: NsdServiceInfo, errorCode: Int) {}
        }
        runCatching { nsd.registerService(info, NsdManager.PROTOCOL_DNS_SD, l) }.onSuccess {
            listener = l
            said = now
        }
    }

    fun stop() {
        listener?.let { l -> runCatching { nsd?.unregisterService(l) } }
        listener = null
        said = null
    }
}
