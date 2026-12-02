package ug.org.cornhill.connectivity

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.WebView
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

internal class PhaseAAndroidBridge(context: Context, private val origin: String) : AutoCloseable {
    private val application = context.applicationContext
    private val worker = Executors.newSingleThreadScheduledExecutor()
    private val main = Handler(Looper.getMainLooper())
    private val busy = AtomicBoolean(false)
    private val closed = AtomicBoolean(false)
    private var client: PhaseAAndroidClient? = null
    private var target: WebView? = null
    private var status = JSONObject().put("state", "SIGN_IN")
    private var refresh = false

    fun attach(webView: WebView) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
        check(target == null)
        target = webView
        WebViewCompat.addWebMessageListener(webView, NAME, setOf(origin)) { view, message, sourceOrigin, isMainFrame, reply ->
            val page = view.url.orEmpty()
            if (!isMainFrame || view !== target || closed.get() || sourceOrigin.toString().trimEnd('/') != origin ||
                !page.startsWith("$origin/") ||
                page.removePrefix(origin).substringBefore('?').substringBefore('#') !in paths) return@addWebMessageListener
            val text = message.data ?: return@addWebMessageListener
            if (text.length > 100000) return@addWebMessageListener
            val input = try { JSONObject(text) } catch (_: Exception) { return@addWebMessageListener }
            val id = input.optString("id")
            val action = input.optString("action")
            if (!uuid.matches(id) || action !in actions) return@addWebMessageListener
            if (!busy.compareAndSet(false, true)) {
                reply.postMessage(JSONObject().put("id", id).put("ok", false).put("state", "BUSY").toString())
                return@addWebMessageListener
            }
            worker.execute {
                if (closed.get()) { busy.set(false); return@execute }
                val result = JSONObject().put("id", id)
                try {
                    val current = client ?: PhaseAAndroidClient(application, origin).also { client = it }
                    val value = if (action == "status") status else
                        current.dispatch(action, input.optJSONObject("body") ?: JSONObject())
                    when (action) {
                        "activate", "verify" -> { refresh = true; status = JSONObject().put("state", "APPROVED") }
                        "sync" -> status = value as JSONObject
                        "sign-out" -> { refresh = false; status = value as JSONObject }
                    }
                    result.put("ok", true).put("result", value)
                } catch (_: PhaseAAndroidClient.Denied) {
                    hold()
                    result.put("ok", false).put("state", "SIGN_IN_OR_VERIFY")
                } catch (_: Exception) {
                    result.put("ok", false).put("state", "UNAVAILABLE")
                } finally { busy.set(false) }
                main.post {
                    if (!closed.get() && target === view && view.url == page) reply.postMessage(result.toString())
                }
            }
        }
        worker.scheduleWithFixedDelay({
            if (!closed.get() && refresh && !busy.get()) {
                try { status = client?.dispatch("sync", JSONObject()) as JSONObject }
                catch (_: PhaseAAndroidClient.Denied) { hold() }
                catch (_: Exception) { status = JSONObject().put("state", "PENDING") }
            }
        }, 15, 15, TimeUnit.SECONDS)
    }

    private fun hold() {
        client?.forgetSession()
        refresh = false
        status = JSONObject().put("state", "SIGN_IN_OR_VERIFY")
    }

    override fun close() {
        if (!closed.compareAndSet(false, true)) return
        target?.let { WebViewCompat.removeWebMessageListener(it, NAME) }
        target = null
        worker.shutdownNow()
    }

    private companion object {
        const val NAME = "cornhillAndroidValidation"
        val paths = setOf("/", "/app", "/app.html", "/academics", "/academics.html")
        val actions = setOf("request","activate","verify","devices","decide","revoke","queue","sync","sign-out","status")
        val uuid = Regex("[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}")
    }
}
