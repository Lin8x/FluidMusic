package org.fluidmusic.android.data

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/**
 * Whether there's internet, noticed on its own (not a setting). With the server
 * on the same Wi-Fi the library still plays; with nothing at all, downloaded
 * songs do. Parts that need the internet step aside and come back by themselves.
 */
object Net {
    var internet by mutableStateOf(true)
        private set

    fun watch(ctx: Context) {
        val cm = ctx.getSystemService(ConnectivityManager::class.java) ?: return
        fun check() {
            val caps = cm.activeNetwork?.let { cm.getNetworkCapabilities(it) }
            internet = caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
        }
        runCatching {
            check()
            cm.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
                override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
                    internet = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
                }
                override fun onLost(network: Network) = check()
            })
        }
    }
}

enum class NetState { Ok, NoInternetServer, NoConnection, ServerDown }

fun netStateOf(internet: Boolean, serverOffline: Boolean): NetState = when {
    serverOffline -> if (internet) NetState.ServerDown else NetState.NoConnection
    !internet -> NetState.NoInternetServer
    else -> NetState.Ok
}

fun netText(s: NetState): String = when (s) {
    NetState.NoInternetServer -> "No internet right now. Your server is on this Wi-Fi, so your library still plays. Radio and free music come back on their own."
    NetState.NoConnection -> "No internet connection. Songs downloaded to this phone still play. Everything comes back on its own when you reconnect."
    NetState.ServerDown -> "Can't reach your server. Songs downloaded to this phone still play. Your library comes back when the server answers."
    NetState.Ok -> ""
}
