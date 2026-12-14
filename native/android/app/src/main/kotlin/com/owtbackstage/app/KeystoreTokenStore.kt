package com.owtbackstage.app

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import com.owtbackstage.core.BackstageJson
import com.owtbackstage.core.TokenSet
import com.owtbackstage.core.TokenStore
import java.io.File
import java.security.GeneralSecurityException
import java.security.KeyStore
import java.security.ProviderException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * The tokens on the phone: AES-GCM with a key that never leaves the Android Keystore, in a file in
 * the no-backup folder (the iPhone keeps them in the Keychain, this-device-only). A copied file is
 * useless without this phone's key, and backups never carry it.
 *
 * A file the key can no longer open (the key was wiped, or the file is corrupt) is a missing session,
 * not a store that cannot answer: otherwise the app would stay «offline» forever. Any other failure
 * throws, which the app shows as «No se pudo abrir tu sesión todavía».
 */
class KeystoreTokenStore(directory: File) : TokenStore {
    private val file = File(directory, "session.bin")
    private val lock = Any()

    override fun load(): TokenSet? = synchronized(lock) {
        if (!file.exists()) return null
        val bytes = file.readBytes()
        if (bytes.size < 1 + IV_BYTES) return dropUnreadable()
        val ivLength = bytes[0].toInt()
        if (ivLength != IV_BYTES) return dropUnreadable()
        val iv = bytes.copyOfRange(1, 1 + ivLength)
        val sealed = bytes.copyOfRange(1 + ivLength, bytes.size)
        val plain = try {
            val key = existingKey() ?: return dropUnreadable()
            Cipher.getInstance(TRANSFORMATION).run {
                init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, iv))
                doFinal(sealed)
            }
        } catch (e: GeneralSecurityException) {
            // A bad tag, a lost or damaged key: these do not heal by trying again. The key is not tied
            // to the lock screen and this file lives in credential-encrypted storage, so «the phone is
            // not unlocked yet» never gets here (the app cannot run before the first unlock).
            return dropUnreadable(dropKey = true)
        } catch (e: ProviderException) {
            // Keystore failures from the secure hardware arrive wrapped in ProviderException.
            return dropUnreadable(dropKey = true)
        }
        runCatching { BackstageJson.decodeFromString(TokenSet.serializer(), plain.decodeToString()) }.getOrElse { dropUnreadable() }
    }

    override fun save(tokens: TokenSet) = synchronized(lock) {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, existingKey() ?: newKey())
        val sealed = cipher.doFinal(BackstageJson.encodeToString(TokenSet.serializer(), tokens).encodeToByteArray())
        val iv = cipher.iv
        val temp = File(file.parentFile, file.name + ".tmp")
        temp.writeBytes(byteArrayOf(iv.size.toByte()) + iv + sealed)
        if (!temp.renameTo(file)) {
            file.delete()
            check(temp.renameTo(file)) { "could not store the session" }
        }
    }

    override fun clear() {
        synchronized(lock) { file.delete() }
    }

    private fun dropUnreadable(dropKey: Boolean = false): TokenSet? {
        file.delete()
        // A fresh key for the next sign-in, in case the old one is the broken part.
        if (dropKey) runCatching { KeyStore.getInstance(KEYSTORE).apply { load(null) }.deleteEntry(ALIAS) }
        return null
    }

    private fun existingKey(): SecretKey? {
        val store = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        return (store.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.secretKey
    }

    private fun newKey(): SecretKey = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE).run {
        init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        generateKey()
    }

    private companion object {
        const val KEYSTORE = "AndroidKeyStore"
        const val ALIAS = "backstage.session"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val IV_BYTES = 12
        const val TAG_BITS = 128
    }
}
