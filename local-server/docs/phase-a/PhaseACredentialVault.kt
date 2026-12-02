package ug.org.cornhill.connectivity

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.io.FileNotFoundException
import java.nio.ByteBuffer
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Trusted code only. Never send plaintext, keys or a general storage handle through WebView IPC. */
internal class PhaseACredentialVault(context: Context) {
    private val root = File(context.noBackupFilesDir, "phase-a-vault-v1")
    private val namespace = context.packageName + ".phase-a.vault.v1"
    private val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    init {
        require(context.packageName == "ug.co.cornhill.school.validation")
        check(root.isDirectory || root.mkdir())
    }

    @Synchronized
    fun save(name: String, plaintext: ByteArray) {
        val target = file(name)
        require(plaintext.size in 1..MAX_PLAINTEXT)
        val cipher = Cipher.getInstance(TRANSFORM)
        cipher.init(Cipher.ENCRYPT_MODE, key(true))
        cipher.updateAAD(binding(name))
        val nonce = cipher.iv
        check(nonce.size == NONCE_BYTES)
        val ciphertext = cipher.doFinal(plaintext)
        val stream = target.startWrite()
        try {
            stream.write(byteArrayOf(1))
            stream.write(nonce)
            stream.write(ciphertext)
            target.finishWrite(stream)
        } catch (error: Exception) {
            target.failWrite(stream)
            throw error
        }
    }

    @Synchronized
    fun load(name: String): ByteArray? {
        val sealed = try {
            file(name).openRead().use { input ->
                val buffer = ByteArray(MAX_PLAINTEXT + NONCE_BYTES + TAG_BYTES + 2)
                var used = 0
                while (used < buffer.size) {
                    val count = input.read(buffer, used, buffer.size - used)
                    if (count == -1) break
                    used += count
                }
                require(used < buffer.size)
                buffer.copyOf(used)
            }
        } catch (_: FileNotFoundException) {
            return null
        }
        require(sealed.size in (2 + NONCE_BYTES + TAG_BYTES)..(MAX_PLAINTEXT + NONCE_BYTES + TAG_BYTES + 1))
        val input = ByteBuffer.wrap(sealed)
        check(input.get() == 1.toByte())
        val nonce = ByteArray(NONCE_BYTES)
        input.get(nonce)
        val cipher = Cipher.getInstance(TRANSFORM)
        cipher.init(Cipher.DECRYPT_MODE, key(false), GCMParameterSpec(128, nonce))
        cipher.updateAAD(binding(name))
        return cipher.doFinal(sealed, 1 + NONCE_BYTES, sealed.size - 1 - NONCE_BYTES)
    }

    @Synchronized
    fun remove(name: String) = file(name).delete()

    private fun file(name: String): AtomicFile {
        require(name.matches(Regex("[a-z0-9-]{1,110}")))
        return AtomicFile(File(root, "$name.aes"))
    }

    private fun key(create: Boolean): SecretKey {
        val existing = keyStore.getKey(namespace, null) as? SecretKey
        if (existing != null) return existing
        check(create) { "The validation credential key is unavailable." }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(KeyGenParameterSpec.Builder(namespace, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setRandomizedEncryptionRequired(true)
            .build())
        return generator.generateKey()
    }

    private fun binding(name: String) = "$namespace:$name".toByteArray(Charsets.UTF_8)

    private companion object {
        const val TRANSFORM = "AES/GCM/NoPadding"
        const val NONCE_BYTES = 12
        const val TAG_BYTES = 16
        const val MAX_PLAINTEXT = 1_500_000
    }
}
