package ug.org.cornhill.connectivity

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.UUID

// Phase A reference adapter. The native application must call it from its
// trusted process, never offer an unrestricted signer to the WebView.
class PhaseADeviceKeys {
    data class Identity(val id: String, val publicKey: String)

    private val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    private fun alias(id: String): String {
        require(id.matches(Regex("^[a-f0-9]{32}$")))
        return "ug.org.cornhill.phase-a.v1." + id
    }

    @Synchronized
    fun create(): Identity {
        val id = UUID.randomUUID().toString().replace("-", "")
        val name = alias(id)
        check(!store.containsAlias(name))
        val generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore")
        generator.initialize(KeyGenParameterSpec.Builder(name, KeyProperties.PURPOSE_SIGN)
            .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256)
            .build())
        generator.generateKeyPair()
        return describe(id)
    }

    @Synchronized
    fun describe(id: String): Identity {
        val encoded = checkNotNull(store.getCertificate(alias(id))).publicKey.encoded
        check(encoded.size == 91)
        return Identity(id, base64url(encoded))
    }

    @Synchronized
    fun sign(id: String, message: ByteArray): String {
        require(message.size in 1..4096)
        val key = store.getKey(alias(id), null) as? PrivateKey ?: error("Device key missing")
        val der = Signature.getInstance("SHA256withECDSA").run {
            initSign(key)
            update(message)
            sign()
        }
        return base64url(p1363(der))
    }

    @Synchronized
    fun retire(id: String) {
        store.deleteEntry(alias(id))
    }

    private fun base64url(data: ByteArray): String =
        Base64.encodeToString(data, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)

    private fun p1363(der: ByteArray): ByteArray {
        require(der.size in 8..72 && der[0].toInt() == 0x30 && der[1].toInt() == der.size - 2)
        val result = ByteArray(64)
        var cursor = 2
        for (part in 0..1) {
            require(cursor + 2 <= der.size && der[cursor++].toInt() == 0x02)
            val length = der[cursor++].toInt()
            require(length in 1..33 && cursor + length <= der.size && der[cursor].toInt() >= 0)
            val padding = if (length > 1 && der[cursor].toInt() == 0) 1 else 0
            val width = length - padding
            require(width <= 32 && (padding == 0 || der[cursor + 1].toInt() < 0))
            der.copyInto(result, (part + 1) * 32 - width, cursor + padding, cursor + length)
            cursor += length
        }
        require(cursor == der.size)
        return result
    }
}
