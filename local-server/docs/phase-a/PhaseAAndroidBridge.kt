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

internal class PhaseAAndroidBridge(context: Context, private val origin: String, private val relayOrigin: String? = null) : AutoCloseable {
    private val application = context.applicationContext
    private val worker = Executors.newSingleThreadScheduledExecutor()
    private val main = Handler(Looper.getMainLooper())
    private val busy = AtomicBoolean(false)
    private val closed = AtomicBoolean(false)
    private var client: PhaseAAndroidClient? = null
    private var target: WebView? = null
    private var status = JSONObject().put("state", "SIGN_IN")
    private var refresh = false
    private var wake: java.util.concurrent.ScheduledFuture<*>? = null
    private var nextAllowed = 0L
    private var budgetUntil = 0L
    private var failures = 0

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
                    val current = client ?: PhaseAAndroidClient(application, origin, relayOrigin).also { client = it }
                    val value = if (action == "status" || action == "sync" && System.currentTimeMillis() < nextAllowed) status else
                        current.dispatch(action, input.optJSONObject("body") ?: JSONObject())
                    when (action) {
                        "activate", "verify" -> {
                            refresh = true
                            nextAllowed = budgetUntil
                            status = JSONObject().put("state", "APPROVED")
                            schedule(maxOf(0, nextAllowed - System.currentTimeMillis()))
                        }
                        "queue" -> if (refresh && System.currentTimeMillis() >= nextAllowed)
                            schedule(0) else Unit
                        "sync" -> {
                            status = value as JSONObject
                            if (System.currentTimeMillis() >= nextAllowed) finishedSync()
                        }
                        "sign-out" -> { hold(); status = value as JSONObject }
                    }
                    result.put("ok", true).put("result", value)
                } catch (_: PhaseAAndroidClient.Denied) {
                    hold()
                    result.put("ok", false).put("state", "SIGN_IN_OR_VERIFY")
                } catch (failure: PhaseAAndroidClient.Retry) {
                    postpone(failure.deadline)
                    result.put("ok", false).put("state", status.getString("state"))
                } catch (_: Exception) {
                    if (action == "sync" && relayOrigin != null) postpone(null)
                    result.put("ok", false).put("state", "UNAVAILABLE")
                } finally { busy.set(false) }
                main.post {
                    if (!closed.get() && target === view && view.url == page) reply.postMessage(result.toString())
                }
            }
        }
        if (relayOrigin == null) worker.scheduleWithFixedDelay({
            if (!closed.get() && refresh && !busy.get()) {
                try { status = client?.dispatch("sync", JSONObject()) as JSONObject }
                catch (_: PhaseAAndroidClient.Denied) { hold() }
                catch (_: Exception) { status = JSONObject().put("state", "PENDING") }
            }
        }, 15, 15, TimeUnit.SECONDS)
    }

    private fun schedule(delay: Long) {
        if (relayOrigin == null || closed.get() || !refresh) return
        wake?.cancel(false)
        wake = worker.schedule(task@{
            if (closed.get() || !refresh) return@task
            if (busy.get()) { schedule(1000); return@task }
            try {
                status = client?.dispatch("sync", JSONObject()) as JSONObject
                finishedSync()
            } catch (_: PhaseAAndroidClient.Denied) { hold() }
            catch (failure: PhaseAAndroidClient.Retry) { postpone(failure.deadline) }
            catch (_: Exception) { postpone(null) }
        }, delay, TimeUnit.MILLISECONDS)
    }

    private fun finishedSync() {
        if (relayOrigin == null) return
        wake?.cancel(false)
        failures = 0
        nextAllowed = 0
        budgetUntil = 0
        if (status.optInt("pending") > 0) schedule(1000)
    }

    private fun postpone(deadline: Long?) {
        failures = minOf(10, failures + 1)
        val now = System.currentTimeMillis()
        val backoff = minOf(900000L, 15000L * (1L shl (failures - 1)))
        budgetUntil = maxOf(budgetUntil, deadline ?: 0)
        nextAllowed = maxOf(now + backoff, budgetUntil)
        status = JSONObject().put("state", if (deadline == null) "PENDING" else "OFFLINE_BUDGET")
        schedule(maxOf(0, nextAllowed - now))
    }

    private fun hold() {
        wake?.cancel(false)
        nextAllowed = budgetUntil
        failures = 0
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
