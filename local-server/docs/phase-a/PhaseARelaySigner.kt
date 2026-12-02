package ug.org.cornhill.connectivity

import java.security.MessageDigest

/**
 * Entry point for Phase B's native transport. Keep this instance inside the
 * synthetic host's trusted process. Never expose these methods to WebView code.
 */
internal class PhaseARelaySigner(
    private val keys: PhaseADeviceKeys,
    private val state: PhaseARegistrationState,
    private val readFreshApproval: suspend (String) -> Approval
) {
    data class Approval(
        val staffId: String,
        val deviceId: String,
        val fingerprint: String,
        val state: String,
        val revision: Long,
        val proofExpiresAt: Long,
        val ownershipVerified: Boolean,
        val productionSyncEnabled: Boolean
    )
    data class Enrollment(val deviceId: String, val devicePublic: String, val proof: String)

    suspend fun enrollment(staffId: String, directorId: String, deviceId: String): Enrollment {
        require(uuid.matches(directorId))
        val saved = checkNotNull(state.load(staffId))
        val reference = checkNotNull(saved.pending ?: saved.active)
        val key = identity(staffId, deviceId, reference, requirePossession = false)
        val message = """["$product","enrollment","$directorId","$deviceId","$key"]"""
        return Enrollment(deviceId, key, keys.sign(reference.alias, message.toByteArray(Charsets.UTF_8)))
    }

    suspend fun sign(staffId: String, deviceId: String, proof: ByteArray): String {
        val bytes = proof.copyOf()
        require(bytes.size <= 256 && command.matches(bytes.toString(Charsets.UTF_8)))
        val active = checkNotNull(state.load(staffId)?.active)
        identity(staffId, deviceId, active, requirePossession = true)
        return keys.sign(active.alias, bytes)
    }

    private suspend fun identity(
        staffId: String, deviceId: String, reference: PhaseARegistrationState.Reference, requirePossession: Boolean
    ): String {
        require(uuid.matches(staffId) && uuid.matches(deviceId) && reference.deviceId == deviceId)
        val identity = keys.describe(reference.alias)
        val raw = android.util.Base64.decode(identity.publicKey, android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP)
        val fingerprint = MessageDigest.getInstance("SHA-256").digest(raw).joinToString("") { "%02x".format(it.toInt() and 255) }
        val approval = readFreshApproval(deviceId)
        check(approval.staffId == staffId && approval.deviceId == deviceId && approval.fingerprint == fingerprint &&
            approval.state == "approved" && approval.revision > 0 && !approval.productionSyncEnabled)
        if (requirePossession) check(approval.ownershipVerified && approval.proofExpiresAt > System.currentTimeMillis())
        val saved = checkNotNull(state.load(staffId))
        check((if (requirePossession) saved.active else saved.pending ?: saved.active) == reference)
        return identity.publicKey
    }

    private companion object {
        const val product = "CHS-SOFTWARE-001:RELAY-REFERENCE-V1"
        val uuid = Regex("[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}")
        val command = Regex(Regex.escape("[\"$product\",\"p256-command\",\"") + "[a-f0-9]{64}" + Regex.escape("\"]"))
    }
}
