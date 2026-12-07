package org.fluidmusic.android.data

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.mutableStateListOf
import java.net.Inet4Address
import java.net.InetAddress

/** A FluidMusic server announcing itself on the local network. */
data class LanServer(val id: String, val name: String, val version: String, val url: String)

/** The server's TXT record (id, name, version) as a choice; null if it isn't one. */
fun lanServer(attrs: Map<String, ByteArray?>, serviceName: String, host: String, port: Int): LanServer? {
    if (host.isBlank() || port <= 0) return null
    fun txt(k: String) = attrs[k]?.decodeToString()?.trim()?.takeIf { it.isNotEmpty() }
    val h = if (host.contains(':') && !host.startsWith("[")) "[${host.substringBefore('%')}]" else host
    return LanServer(txt("id") ?: serviceName, txt("name") ?: serviceName, txt("version") ?: "", "http://$h:$port")
}

/**
 * Finds FluidMusic servers on the local network (mDNS `_fluidmusic._tcp`,
 * announced by the server) with Android's NsdManager, for one-tap choices on
 * the Connect screen. Nothing leaves the local network.
 */
class LanFinder(ctx: Context) {
    private val nsd = ctx.getSystemService(NsdManager::class.java)
    private val main = Handler(Looper.getMainLooper())
    val found = mutableStateListOf<LanServer>()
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
                main.post { found.removeAll { it.name == info.serviceName || it.id == info.serviceName } }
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

    private fun address(info: NsdServiceInfo): InetAddress? =
        if (Build.VERSION.SDK_INT >= 34) info.hostAddresses.firstOrNull { it is Inet4Address } ?: info.hostAddresses.firstOrNull()
        else @Suppress("DEPRECATION") info.host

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
                    val host = address(r)?.hostAddress ?: ""
                    lanServer(r.attributes ?: emptyMap(), r.serviceName, host, r.port)?.let { s ->
                        found.removeAll { it.id == s.id || it.url == s.url }
                        found.add(s)
                    }
                    next()
                }
            }
        })
    }
}
