package ug.org.cornhill.connectivity

import android.content.Context
import android.util.Base64
import android.webkit.CookieManager
import org.json.JSONArray
import org.json.JSONObject
import java.net.URL
import java.security.MessageDigest
import javax.net.ssl.HttpsURLConnection

/** Runs on the validation host's single worker. Uses the existing staff session and Phase A authority. */
internal class PhaseAAndroidClient(context: Context, private val origin: String,
    private val relayOrigin: String? = null) {
    private val deviceCookie = Regex("^__Host-cornhill_device=[A-Za-z0-9_-]{43}; Path=/; Max-Age=[0-9]{1,5}; HttpOnly; Secure; SameSite=Strict$")
    private val cloudflareAuthority = "https://chs-authority.info-cornhillnurandprisch2026.workers.dev"
    private val cloudflareRelay = "https://chs-relay.info-cornhillnurandprisch2026.workers.dev"
    private val keys = PhaseADeviceKeys()
    private val vault = PhaseACredentialVault(context)
    private val registrations = PhaseARegistrationState(context)
    private var grant: Grant? = null
    private var runId: String? = null
    private data class Grant(val staff: String, val device: String, val epoch: String, val revision: Long,
        val from: Long, val until: Long, val sessionHash: String, val relayConnected: Boolean)
    internal class Denied : Exception()
    private class Conflict : Exception()
    internal class Retry(val deadline: Long?) : Exception()

    private fun retryTime(connection: HttpsURLConnection): Retry {
        val delay = connection.getHeaderField("Retry-After")?.toLongOrNull()?.takeIf { it in 1L..86400L }
        return Retry(delay?.let { System.currentTimeMillis() + it * 1000 })
    }
    init {
        val url = URL(origin)
        require(context.packageName == "ug.co.cornhill.school.validation" && url.protocol == "https" &&
            (url.host.startsWith("chs-validation.") || origin == cloudflareAuthority) && origin == "https://" + url.host)
        require(if (origin == cloudflareAuthority || relayOrigin == cloudflareRelay)
            origin == cloudflareAuthority && relayOrigin == cloudflareRelay else true)
    }

    fun dispatch(action: String, data: JSONObject): Any {
        if (action == "sign-out") { grant = null; return state("SIGN_IN") }
        if (action == "queue") return queue(data)
        if (action == "sync") return sync()
        val actor = actor()
        val staff = actor.getString("id")
        if (action in listOf("devices", "decide", "revoke")) {
            if (!role(actor, "director")) throw Denied()
            val fields = JSONObject()
            if (action != "devices") fields.put("deviceId", id(data.getString("deviceId")))
            if (action == "decide") {
                require(data.getLong("revision") > 0 && data.get("approve") is Boolean)
                fields.put("revision", data.getLong("revision")).put("approve", data.getBoolean("approve"))
            }
            val value = enroll(if (action == "devices") "list" else action, fields)
            return if (value is JSONArray) JSONArray().apply {
                for (i in 0 until value.length()) put(summary(value.getJSONObject(i)))
            } else summary(value as JSONObject)
        }
        val canSync = teacher(actor)
        if (!canSync && origin != cloudflareAuthority) throw Denied()
        val storage = storageId(staff)
        val saved = registrations.load(storage) ?: PhaseARegistrationState.State(null, null, null)
        return when (action) {
            "request" -> {
                if (saved.retiring != null) throw Denied()
                val key = saved.pending?.let { keys.describe(it.alias) } ?: keys.create()
                val reference = saved.pending ?: PhaseARegistrationState.Reference(key.id, null)
                if (saved.pending == null) registrations.save(storage, saved.copy(pending = reference))
                val response = obj("request", JSONObject().put("platform", "android").put("publicKey", key.publicKey))
                val bound = reference.copy(deviceId = id(response.getString("deviceId")))
                if (reference.deviceId != null && reference.deviceId != bound.deviceId) throw Denied()
                checkIdentity(response, staff, bound)
                registrations.save(storage, saved.copy(pending = bound))
                summary(if (response.optString("operation") == "enroll") complete(response, bound.alias, "enroll") else response)
            }
            "activate", "verify" -> {
                val ref = if (action == "activate") saved.pending else saved.active
                if (ref == null) throw Denied()
                if (action == "activate" && saved.active != null &&
                    status(staff, saved.active).getString("state") !in listOf("revoked","rejected")) throw Denied()
                val verified = authorize(staff, ref, canSync)
                val retiring = if (action == "activate") saved.active else saved.retiring
                val pending = if (action == "verify") saved.pending else null
                registrations.save(storage, PhaseARegistrationState.State(ref, pending, retiring))
                retiring?.let { keys.retire(it.alias) }
                registrations.save(storage, PhaseARegistrationState.State(ref, pending, null))
                grant = if (canSync) verified else null
                summary(status(staff, ref)).also { if (relayOrigin != null) it.put("relayConnected", verified.relayConnected) }
            }
            else -> throw Denied()
        }
    }

    fun forgetSession() { grant = null }
    private fun state(value: String) = JSONObject().put("state", value)
    private fun role(a: JSONObject, r: String): Boolean {
        val roles = a.getJSONArray("roles")
        return (0 until roles.length()).any { roles.getString(it) == r }
    }
    private fun teacher(a: JSONObject) = !role(a, "director") && listOf("teacher","class_teacher",
        "upper_primary_teacher","lower_primary_teacher","nursery_head").any { role(a, it) }

    private fun actor(): JSONObject {
        val health = request("/api/v1/health")
        if (health.optString("service") != "cornhill-local-api" || health.optString("status") != "ok" ||
            health.opt("productionSyncEnabled") != false || health.opt("testInstallationMode") != true ||
            health.opt("testDatabaseIdentityVerified") != true || health.opt("financeReadOnlyTestMode") != true ||
            health.opt("financeSyntheticWriteTestMode") != false) throw Denied()
        val observed = id(health.optString("validationRunId"))
        if (runId != null && runId != observed) grant = null
        runId = observed
        val result = request("/api/v1/auth/session").getJSONObject("principal")
        if (result.optString("principalType") != "staff") throw Denied()
        id(result.getString("id"))
        return result
    }

    private fun storageId(staff: String) = java.util.UUID.nameUUIDFromBytes(
        "$origin/$runId/$staff".toByteArray(Charsets.UTF_8)).toString().replaceRange(14,15,"4")
    private fun summary(record: JSONObject) = state(record.getString("state"))
        .put("deviceId", id(record.getString("deviceId")))
        .put("platform", record.getString("platform")).put("revision", record.getLong("revision"))
        .apply {
            val fingerprint = record.optString("fingerprint")
            if (origin == cloudflareAuthority && record.optString("state") == "pending_approval" && Regex("^[a-f0-9]{64}$").matches(fingerprint)) {
                put("fingerprint", fingerprint)
            }
        }
    private fun enroll(action: String, data: JSONObject): Any {
        val result = request("/api/v1/connectivity/device-enrollment/$action", data)
        if (result.opt("productionSyncEnabled") != false) throw Denied()
        return result.get("result")
    }
    private fun obj(action: String, data: JSONObject) = enroll(action, data) as JSONObject
    private fun status(staff: String, reference: PhaseARegistrationState.Reference): JSONObject {
        val value = obj("status", JSONObject().put("deviceId", reference.deviceId))
        checkIdentity(value, staff, reference)
        return value
    }
    private fun checkIdentity(record: JSONObject, staff: String, reference: PhaseARegistrationState.Reference) {
        val raw = Base64.decode(keys.describe(reference.alias).publicKey, Base64.URL_SAFE or Base64.NO_WRAP)
        if (record.getString("staffId") != staff || record.getString("deviceId") != reference.deviceId ||
            record.getString("fingerprint") != sha(raw)) throw Denied()
    }
    private fun complete(record: JSONObject, alias: String, operation: String, canSync: Boolean = true): JSONObject {
        val now = System.currentTimeMillis()
        val expires = record.getLong("expiresAt")
        val challenge = id(record.getString("challengeId"))
        val nonce = record.getString("nonce")
        if (record.getString("operation") != operation || expires <= now || expires > now + 120000 ||
            !token.matches(nonce)) throw Denied()
        val bytes = wire(listOf("CHS-SOFTWARE-001:LOCAL-ENROLLMENT-V2", operation, challenge,
            record.getString("deviceId"), record.getString("staffId"), record.getString("fingerprint"), nonce, expires))
        val body = JSONObject().put("challengeId", challenge).put("signature", keys.sign(alias, bytes))
        if (operation == "verify" && relayOrigin != null && canSync) {
            val route = record.getJSONObject("relay")
            if (route.getString("origin") != relayOrigin || route.getString("audience") != "chs-phase-a-relay") throw Denied()
            val publicKey = keys.describe(alias).publicKey
            val proof = wire(listOf(relayProduct, "enrollment", id(route.getString("adminId")),
                id(record.getString("deviceId")), publicKey))
            body.put("relayProof", JSONObject().put("devicePublic", publicKey).put("proof", keys.sign(alias, proof)))
        }
        return obj("complete", body)
    }
    private fun authorize(staff: String, reference: PhaseARegistrationState.Reference, canSync: Boolean = true): Grant {
        val before = status(staff, reference)
        if (before.getString("state") != "approved") throw Denied()
        val challenge = obj("challenge", JSONObject().put("deviceId", reference.deviceId))
        checkIdentity(challenge, staff, reference)
        val result = complete(challenge, reference.alias, "verify", canSync)
        checkIdentity(result, staff, reference)
        val now = System.currentTimeMillis()
        val expiry = result.getLong("proofExpiresAt")
        val revision = before.getLong("revision")
        val epoch = id(before.getString("authorityEpoch"))
        if (revision < 1 || result.opt("ownershipVerified") != true || result.getString("state") != "approved" ||
            result.getString("authorityEpoch") != epoch || result.getLong("revision") != revision ||
            expiry <= now || expiry > now + 120000) throw Denied()
        return Grant(staff, result.getString("deviceId"), epoch, revision, now, expiry,
            sha(cookie("__Host-cornhill_session").toByteArray(Charsets.UTF_8)),
            if (canSync && relayOrigin != null) checkRelay(relayOrigin, result, reference.alias) else false)
    }

    private fun checkRelay(destination: String, record: JSONObject, alias: String): Boolean {
        val credential = record.getJSONObject("relayCredential")
        val device = id(record.getString("deviceId"))
        val now = System.currentTimeMillis()
        val bearer = credential.getString("token")
        val expiry = credential.getLong("expiresAt")
        if (credential.getString("origin") != destination || credential.getString("deviceId") != device ||
            expiry <= now || expiry > now + 45000 || bearer.length > 4096 || !relayToken.matches(bearer)) throw Denied()
        val requestId = java.util.UUID.randomUUID().toString()
        val payload = JSONObject().put("mailbox", device).put("limit", 1)
        val digest = sha(wire(listOf(relayProduct, device, requestId, now, "poll", payload)))
        val signature = keys.sign(alias, wire(listOf(relayProduct, "p256-command", digest)))
        val bytes = JSONObject().put("actor", device).put("requestId", requestId).put("issuedAt", now)
            .put("action", "poll").put("payload", payload).put("signature", signature).toString().toByteArray(Charsets.UTF_8)
        val connection = URL(destination + "/relay/v1/command").openConnection() as HttpsURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = 6000
            connection.readTimeout = 6000
            connection.requestMethod = "POST"
            connection.doOutput = true
            connection.setRequestProperty("Accept", "application/json")
            connection.setRequestProperty("Content-Type", "application/json")
            connection.setRequestProperty("Authorization", "Bearer " + bearer)
            connection.setFixedLengthStreamingMode(bytes.size)
            connection.outputStream.use { it.write(bytes) }
            if (connection.responseCode == 429) throw retryTime(connection)
            if (connection.responseCode != 200 || connection.contentType?.startsWith("application/json") != true) throw Denied()
            val result = JSONObject(readBody(connection, 4096))
            if (result.opt("productionSyncEnabled") != false || result.optString("state") != "PENDING" ||
                result.getJSONArray("messages").length() > 1) throw Denied()
            return true
        } finally { connection.disconnect() }
    }

    private fun queueName(staff: String) = storageId(staff) + "-marks"
    private fun load(staff: String): JSONArray {
        val bytes = vault.load(queueName(staff)) ?: return JSONArray()
        try { return JSONArray(bytes.toString(Charsets.UTF_8)).also { require(it.length() <= 256) } }
        finally { bytes.fill(0) }
    }
    private fun save(staff: String, marks: JSONArray) {
        val bytes = marks.toString().toByteArray(Charsets.UTF_8)
        try { vault.save(queueName(staff), bytes) } finally { bytes.fill(0) }
    }
    private fun queue(body: JSONObject): JSONObject {
        val approval = grant ?: throw Denied()
        val now = System.currentTimeMillis()
        if (now < approval.from || now >= approval.until ||
            sha(cookie("__Host-cornhill_session").toByteArray(Charsets.UTF_8)) != approval.sessionHash) throw Denied()
        val digest = marksDigest(body, approval.staff)
        val pending = load(approval.staff)
        for (i in 0 until pending.length()) {
            val draft = pending.getJSONObject(i)
            if (draft.getJSONObject("body").getString("batchId") == body.getString("batchId")) {
                if (draft.getString("digest") != digest) throw Conflict()
                return state(draft.getString("state"))
            }
        }
        require(pending.length() < 256 && (0 until pending.length()).count {
            pending.getJSONObject(it).getString("state") != "confirmed"
        } < 12)
        save(approval.staff, pending.put(state("queued").put("device", approval.device)
            .put("time", now).put("body", body).put("digest", digest)))
        return state("queued")
    }

    private fun sync(): JSONObject {
        val previous = grant ?: return state("SIGN_IN")
        if (relayOrigin != null) {
            val local = load(previous.staff)
            val states = (0 until local.length()).map { local.getJSONObject(it).getString("state") }
            if ("queued" !in states) return state("CONNECTED").put("pending", 0)
                .put("review", states.count { it == "held" || it == "conflict" })
                .put("confirmed", states.count { it == "confirmed" })
                .put("relayConnected", previous.relayConnected)
        }
        val oldRun = runId
        val actor = actor()
        if (oldRun != runId || actor.getString("id") != previous.staff || !teacher(actor)) throw Denied()
        val reference = registrations.load(storageId(previous.staff))?.active ?: throw Denied()
        val verified = authorize(previous.staff, reference)
        grant = verified
        val pending = load(verified.staff)
        var processed = 0
        for (i in 0 until pending.length()) {
            val draft = pending.getJSONObject(i)
            if (draft.getString("state") != "queued") continue
            val now = System.currentTimeMillis()
            val created = draft.getLong("time")
            if (draft.getString("device") != verified.device || now < created || now >= created + 86400000) {
                draft.put("state", "held")
                save(verified.staff, pending)
                continue
            }
            val body = draft.getJSONObject("body")
            val digest = marksDigest(body, verified.staff)
            if (draft.getString("digest") != digest) throw Denied()
            fun proof(): Map<String, String> {
                if (System.currentTimeMillis() >= verified.until) throw Denied()
                val expiry = System.currentTimeMillis() + 30000
                val signature = keys.sign(reference.alias, wire(listOf("CHS-SOFTWARE-001:MARK-AUTHORITY-V1",
                    verified.epoch, verified.device, verified.revision, verified.staff, digest, expiry)))
                return mapOf("x-cornhill-device-id" to verified.device, "x-cornhill-device-revision" to verified.revision.toString(),
                    "x-cornhill-device-expiry" to expiry.toString(), "x-cornhill-device-signature" to signature)
            }
            val reconcile = "/api/v1/academics/offline/reconcile"
            fun exact(receipt: JSONObject) = receipt.optString("state") == "JOURNAL_CONFIRMED" &&
                receipt.optString("batchId") == body.getString("batchId") && receipt.optString("bodyDigest") == digest &&
                receipt.optInt("appliedCount") == body.getJSONArray("proposals").length()
            var receipt = request(reconcile, body, proof())
            if (!exact(receipt)) {
                if (receipt.optString("state") != "JOURNAL_NOT_CONFIRMED" ||
                    receipt.optString("batchId") != body.getString("batchId")) throw Denied()
                try { request("/api/v1/academics/offline/commit", body, proof()) }
                catch (_: Conflict) {
                    draft.put("state", "conflict")
                    save(verified.staff, pending)
                    continue
                }
                receipt = request(reconcile, body, proof())
            }
            if (!exact(receipt)) throw Denied()
            draft.put("state", "confirmed").put("body", JSONObject().put("batchId", body.getString("batchId")))
            save(verified.staff, pending)
            if (++processed >= 2) break
        }
        val states = (0 until pending.length()).map { pending.getJSONObject(it).getString("state") }
        return state(if ("queued" in states) "PENDING" else "CONNECTED")
            .put("pending", states.count { it == "queued" })
            .put("review", states.count { it == "held" || it == "conflict" })
            .put("confirmed", states.count { it == "confirmed" })
            .also { if (relayOrigin != null) it.put("relayConnected", verified.relayConnected) }
    }

    private fun marksDigest(body: JSONObject, staff: String): String {
        require(body.keys().asSequence().toSet() == setOf("batchId","assessmentId","classId","proposals"))
        val marks = body.getJSONArray("proposals")
        require(marks.length() in 1..100)
        val operations = (0 until marks.length()).map { index ->
            val row = marks.getJSONObject(index)
            require(row.keys().asSequence().toSet() == setOf("operationId","learnerId","subjectId","score","comment","baselineFingerprint"))
            val scoreValue = row.get("score")
            require(scoreValue is Number)
            val score = java.math.BigDecimal(scoreValue.toString()).stripTrailingZeros()
            require(score.signum() >= 0 && score.scale() <= 2 && score.toDouble() <= 10000)
            val raw = row.get("comment")
            require(raw == JSONObject.NULL || raw is String && raw.length in 1..600 && raw.trim() == raw)
            val baseline = row.getString("baselineFingerprint")
            require(Regex("[a-f0-9]{64}").matches(baseline))
            listOf(id(row.getString("operationId")), id(row.getString("learnerId")), id(row.getString("subjectId")),
                score, if (raw == JSONObject.NULL) null else raw, baseline)
        }
        return sha(wire(listOf("CORNHILL-V34-COMMIT-V1", staff, id(body.getString("batchId")),
            id(body.getString("assessmentId")), id(body.getString("classId")), operations)))
    }

    private fun cookie(name: String): String {
        val raw = CookieManager.getInstance().getCookie("$origin/") ?: throw Denied()
        val fields = raw.split(";").map { it.trim().split("=", limit = 2) }
        return fields.filter { it.size == 2 && it[0] == name }.singleOrNull()?.get(1)
            ?.takeIf { token.matches(it) } ?: throw Denied()
    }

    private fun request(path: String, body: JSONObject? = null, proof: Map<String,String> = emptyMap()): JSONObject {
        val connection = URL(origin + path).openConnection() as HttpsURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = 6000
            connection.readTimeout = 6000
            connection.setRequestProperty("Accept", "application/json")
            val session = if (path != "/api/v1/health") cookie("__Host-cornhill_session") else null
            if (session != null) {
                val csrf = cookie("__Host-cornhill_csrf")
                val device = try { "; __Host-cornhill_device=" + cookie("__Host-cornhill_device") } catch (_: Denied) { "" }
                connection.setRequestProperty("Cookie", "__Host-cornhill_session=$session; __Host-cornhill_csrf=$csrf$device")
                if (body != null) connection.setRequestProperty("X-Cornhill-CSRF", csrf)
            }
            if (body != null) {
                val bytes = body.toString().toByteArray(Charsets.UTF_8)
                require(bytes.size <= 100000)
                connection.requestMethod = "POST"
                connection.doOutput = true
                connection.setRequestProperty("Origin", origin)
                connection.setRequestProperty("Content-Type", "application/json")
                proof.forEach { (header, value) -> connection.setRequestProperty(header, value) }
                connection.setFixedLengthStreamingMode(bytes.size)
                connection.outputStream.use { it.write(bytes) }
            }
            when (connection.responseCode) {
                401, 403 -> throw Denied()
                409 -> throw Conflict()
                429 -> throw retryTime(connection)
                !in 200..299 -> error("Unexpected validation response.")
            }
            check(connection.contentType?.startsWith("application/json") == true)
            val result = JSONObject(readBody(connection, 300000))
            if (path == "/api/v1/connectivity/device-enrollment/complete") {
                val setCookie = connection.headerFields.entries.filter { it.key?.equals("Set-Cookie", true) == true }
                    .flatMap { it.value }.singleOrNull { it.startsWith("__Host-cornhill_device=") }
                if (setCookie != null) {
                    require(deviceCookie.matches(setCookie))
                    if (session == null || session != cookie("__Host-cornhill_session")) throw Denied();
                    val manager = CookieManager.getInstance()
                    manager.setCookie("$origin/", setCookie)
                    manager.flush()
                }
            }
            return result
        } finally { connection.disconnect() }
    }

    private fun readBody(connection: HttpsURLConnection, limit: Int): String {
        val result = java.io.ByteArrayOutputStream()
        connection.inputStream.use { stream ->
            val buffer = ByteArray(8192)
            while (true) {
                val count = stream.read(buffer)
                if (count < 0) break
                require(result.size() + count <= limit)
                result.write(buffer, 0, count)
            }
        }
        return result.toString("UTF-8")
    }

    private companion object {
        const val relayProduct = "CHS-SOFTWARE-001:RELAY-REFERENCE-V1"
        val relayToken = Regex("[A-Za-z0-9_-]+[.][A-Za-z0-9_-]+[.][A-Za-z0-9_-]+")
        val uuid = Regex("[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}")
        val token = Regex("[A-Za-z0-9_-]{43}")
        fun id(value: String): String {
            require(uuid.matches(value))
            return value
        }
        fun sha(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(bytes)
            .joinToString("") { "%02x".format(it.toInt() and 255) }
        fun wire(tuple: List<*>): ByteArray = json(tuple).toByteArray(Charsets.UTF_8)
        // The signature tuple must encode strings and decimals the same way as JSON.stringify.
        fun json(value: Any?): String = when(value) {
            null -> "null"
            is JSONObject -> value.toString()
            is List<*> -> value.joinToString(",", "[", "]") { json(it) }
            is java.math.BigDecimal -> value.toPlainString()
            is Number -> value.toString()
            is String -> buildString {
                append('"')
                value.forEachIndexed { i, ch ->
                    when(ch) {
                        '"' -> append("\\\"")
                        '\\' -> append("\\\\")
                        '\b' -> append("\\b")
                        '\t' -> append("\\t")
                        '\n' -> append("\\n")
                        '\u000c' -> append("\\f")
                        '\r' -> append("\\r")
                        else -> if (ch < ' ' ||
                            (ch.isHighSurrogate() && value.getOrNull(i+1)?.isLowSurrogate() != true) ||
                            (ch.isLowSurrogate() && value.getOrNull(i-1)?.isHighSurrogate() != true))
                            append("\\u").append(ch.code.toString(16).padStart(4, '0'))
                        else append(ch)
                    }
                }
                append('"')
            }
            else -> error("Invalid signature tuple.")
        }
    }
}
