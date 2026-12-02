package ug.org.cornhill.connectivity

import android.content.Context
import android.util.AtomicFile
import org.json.JSONObject
import java.io.File
import java.io.FileNotFoundException

/** Key references only. The private key stays in Android Keystore. */
class PhaseARegistrationState(context: Context) {
    private val directory = File(context.noBackupFilesDir, "phase-a-registration-v1")

    data class Reference(val alias: String, val deviceId: String?)
    data class State(val active: Reference?, val pending: Reference?, val retiring: Reference?)

    private fun file(staffId: String): AtomicFile {
        require(uuid.matches(staffId))
        check(directory.isDirectory || directory.mkdir())
        return AtomicFile(File(directory, "$staffId.json"))
    }

    @Synchronized
    fun load(staffId: String): State? {
        val state = try {
            file(staffId).openRead().use { input ->
                val buffer = ByteArray(2049)
                var length = 0
                while (length < buffer.size) {
                    val count = input.read(buffer, length, buffer.size - length)
                    if (count == -1) break
                    length += count
                }
                buffer.copyOf(length)
            }
        } catch (_: FileNotFoundException) {
            return null
        }
        require(state.size in 1..2048)
        val json = JSONObject(state.toString(Charsets.UTF_8))
        require(json.getInt("version") == 1 && json.getString("staffId") == staffId)
        return State(read(json, "active"), read(json, "pending"), read(json, "retiring"))
    }

    @Synchronized
    fun save(staffId: String, state: State) {
        val output = file(staffId)
        val json = JSONObject().put("version", 1).put("staffId", staffId)
        write(json, "active", state.active)
        write(json, "pending", state.pending)
        write(json, "retiring", state.retiring)
        val stream = output.startWrite()
        try {
            stream.write(json.toString().toByteArray(Charsets.UTF_8))
            output.finishWrite(stream)
        } catch (error: Exception) {
            output.failWrite(stream)
            throw error
        }
    }

    private fun read(json: JSONObject, name: String): Reference? {
        val node = json.optJSONObject(name) ?: return null
        val alias = node.getString("alias")
        val id = if (node.has("deviceId")) node.getString("deviceId") else null
        require(aliasPattern.matches(alias) && (id == null || uuid.matches(id)))
        return Reference(alias, id)
    }

    private fun write(json: JSONObject, name: String, value: Reference?) {
        if (value == null) return
        require(aliasPattern.matches(value.alias) && (value.deviceId == null || uuid.matches(value.deviceId)))
        val node = JSONObject().put("alias", value.alias)
        if (value.deviceId != null) node.put("deviceId", value.deviceId)
        json.put(name, node)
    }

    private companion object {
        val aliasPattern = Regex("[a-f0-9]{32}")
        val uuid = Regex("[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}")
    }
}
