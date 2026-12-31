package org.fluidmusic.android.data

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import org.fluidmusic.vault.SecurityChip

/** An EC public point as X9.63: 4, then x and y as 32 bytes each. */
fun x963(x: ByteArray, y: ByteArray): ByteArray {
    // BigInteger adds a zero in front of large numbers and leaves out leading ones.
    fun fixed(b: ByteArray) = ByteArray(maxOf(0, 32 - b.size)) + b.takeLast(32)
    return byteArrayOf(4) + fixed(x) + fixed(y)
}

/**
 * Keeps the key this device signs its requests with in the Android Keystore's
 * secure hardware, so it can't be copied off the device, and encrypts the
 * link's file with a key from there too. Not StrongBox: it's a separate, slow
 * chip, and every request is signed.
 */
object PhoneChip : SecurityChip {
    private fun alias(name: String) = "fluidmusic-link-$name"
    private fun store() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    override fun make(name: String): ByteArray? = runCatching {
        val gen = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore")
        gen.initialize(
            KeyGenParameterSpec.Builder(alias(name), KeyProperties.PURPOSE_SIGN)
                .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .build(),
        )
        val pair = gen.generateKeyPair()
        if (!inHardware(pair.private)) {
            forget(name)
            return null
        }
        val w = (pair.public as ECPublicKey).w
        x963(w.affineX.toByteArray(), w.affineY.toByteArray())
    }.getOrNull()

    @Suppress("DEPRECATION") // The only way before Android 12.
    private fun inHardware(key: PrivateKey): Boolean {
        val info = KeyFactory.getInstance(key.algorithm, "AndroidKeyStore").getKeySpec(key, KeyInfo::class.java)
        if (Build.VERSION.SDK_INT < 31) return info.isInsideSecureHardware
        return info.securityLevel in listOf(
            KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT, KeyProperties.SECURITY_LEVEL_STRONGBOX, KeyProperties.SECURITY_LEVEL_UNKNOWN_SECURE,
        )
    }

    override fun sign(name: String, msg: ByteArray): ByteArray? = runCatching {
        Signature.getInstance("SHA256withECDSA").run {
            initSign(store().getKey(alias(name), null) as PrivateKey)
            update(msg)
            sign()
        }
    }.getOrNull()

    override fun forget(name: String) {
        runCatching { store().deleteEntry(alias(name)) }
    }

    override fun seal(plain: ByteArray): ByteArray? = runCatching { SecureBox.seal(plain) }.getOrNull()
    override fun unseal(sealed: ByteArray): ByteArray? = runCatching { SecureBox.open(sealed) }.getOrNull()
}
