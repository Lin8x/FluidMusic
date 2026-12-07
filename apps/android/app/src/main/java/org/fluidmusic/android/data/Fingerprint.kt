package org.fluidmusic.android.data

import android.content.Context
import android.content.pm.PackageManager
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import java.io.File
import java.security.KeyStore
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * "Unlock with fingerprint" (phones and tablets, never TV). The profile's own
 * PIN or password is encrypted with an AES key in the Android Keystore that
 * needs a strong biometric for every use and is destroyed when someone enrols
 * a new fingerprint. Only the ciphertext and IV are stored, in the app's
 * private files. It opens the normal mode only, never decoy mode.
 */
object Fingerprint {
    private fun alias(profileId: String) = "fluidmusic-bio-$profileId"
    private fun file(ctx: Context, profileId: String) = File(ctx.filesDir, "bio-$profileId")

    sealed interface Result {
        data object Ok : Result
        data object Cancelled : Result
        /** Fingerprints changed on the device since it was turned on: it's been turned off. */
        data object Invalidated : Result
        data class Failed(val message: String) : Result
    }

    /** This device has a strong biometric sensor with at least one fingerprint enrolled. */
    fun available(ctx: Context): Boolean {
        if (!ctx.packageManager.hasSystemFeature(PackageManager.FEATURE_FINGERPRINT)) return false
        // Android 9 has no way to ask; making the key fails later if no fingerprint is enrolled.
        if (Build.VERSION.SDK_INT < 29) return true
        val bm = ctx.getSystemService(BiometricManager::class.java) ?: return false
        return if (Build.VERSION.SDK_INT >= 30) bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS
        else @Suppress("DEPRECATION") (bm.canAuthenticate() == BiometricManager.BIOMETRIC_SUCCESS)
    }

    fun isOn(ctx: Context, profileId: String) = file(ctx, profileId).exists()

    /** Turns it off: deletes the stored ciphertext and the Keystore key. */
    fun forget(ctx: Context, profileId: String) {
        file(ctx, profileId).delete()
        runCatching { KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.deleteEntry(alias(profileId)) }
    }

    private fun newKey(profileId: String): SecretKey {
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        val spec = KeyGenParameterSpec.Builder(alias(profileId), KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setUserAuthenticationRequired(true)
            .setInvalidatedByBiometricEnrollment(true)
        if (Build.VERSION.SDK_INT >= 30) spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
        gen.init(spec.build())
        return gen.generateKey()
    }

    private fun key(profileId: String): SecretKey? =
        KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.getKey(alias(profileId), null) as? SecretKey

    private fun prompt(ctx: Context, title: String, sub: String, cancel: String): BiometricPrompt {
        val b = BiometricPrompt.Builder(ctx).setTitle(title).setSubtitle(sub)
        if (Build.VERSION.SDK_INT >= 30) b.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
        b.setNegativeButton(cancel, ctx.mainExecutor) { _, _ -> }
        return b.build()
    }

    private fun run(ctx: Context, p: BiometricPrompt, cipher: Cipher, done: (Cipher?, Result) -> Unit) {
        p.authenticate(
            BiometricPrompt.CryptoObject(cipher), CancellationSignal(), ctx.mainExecutor,
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    done(result.cryptoObject?.cipher, Result.Ok)
                }

                override fun onAuthenticationError(code: Int, msg: CharSequence) {
                    val cancelled = code == BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED || code == BiometricPrompt.BIOMETRIC_ERROR_CANCELED
                    done(null, if (cancelled) Result.Cancelled else Result.Failed(msg.toString()))
                }
            },
        )
    }

    /**
     * Turns it on for a profile: asks for a fingerprint, then stores `secret`
     * (just typed and checked) encrypted with the new key.
     */
    fun enable(ctx: Context, profileId: String, secret: String, title: String, sub: String, cancel: String, done: (Result) -> Unit) {
        forget(ctx, profileId)
        val cipher = try {
            Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, newKey(profileId)) }
        } catch (e: Exception) {
            forget(ctx, profileId)
            return done(Result.Failed(e.message ?: "Keystore"))
        }
        run(ctx, prompt(ctx, title, sub, cancel), cipher) { c, r ->
            if (c == null) {
                forget(ctx, profileId)
                return@run done(r)
            }
            try {
                val sealed = c.doFinal(secret.encodeToByteArray())
                val e = Base64.getEncoder()
                file(ctx, profileId).writeText(e.encodeToString(c.iv) + "\n" + e.encodeToString(sealed))
                done(Result.Ok)
            } catch (ex: Exception) {
                forget(ctx, profileId)
                done(Result.Failed(ex.message ?: "Keystore"))
            }
        }
    }

    /** Asks for a fingerprint and gives back the stored PIN or password. */
    fun unlock(ctx: Context, profileId: String, title: String, sub: String, cancel: String, done: (String?, Result) -> Unit) {
        val parts = runCatching { file(ctx, profileId).readText().split("\n") }.getOrNull()
        val k = runCatching { key(profileId) }.getOrNull()
        if (parts == null || parts.size != 2 || k == null) {
            forget(ctx, profileId)
            return done(null, Result.Invalidated)
        }
        val d = Base64.getDecoder()
        val cipher = try {
            Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, k, GCMParameterSpec(128, d.decode(parts[0]))) }
        } catch (e: KeyPermanentlyInvalidatedException) {
            forget(ctx, profileId)
            return done(null, Result.Invalidated)
        } catch (e: Exception) {
            return done(null, Result.Failed(e.message ?: "Keystore"))
        }
        run(ctx, prompt(ctx, title, sub, cancel), cipher) { c, r ->
            if (c == null) return@run done(null, r)
            val secret = runCatching { c.doFinal(d.decode(parts[1])).decodeToString() }.getOrNull()
            if (secret == null) done(null, Result.Failed("decrypt")) else done(secret, Result.Ok)
        }
    }
}
