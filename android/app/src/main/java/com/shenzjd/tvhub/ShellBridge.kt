package com.shenzjd.tvhub

import android.os.Build
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONObject

/**
 * 网页 <-> 壳的唯一通道，注入为 window.TvHubNative。
 * 网页按能力检测（存在 play 方法就走原生播放），不依赖壳版本号。
 */
class ShellBridge(private val activity: MainActivity, private val webView: WebView) {

    init {
        current = this
    }

    @JavascriptInterface
    fun getShellInfo(): String = JSONObject().apply {
        put("name", "TvHub")
        put("version", VERSION)
        put("platform", "android")
        put("sdk", Build.VERSION.SDK_INT)
        put("player", "exo")
        put("tv", true)
    }.toString()

    /**
     * payload: {url, title, startTime, referer, userAgent, lines, favorite}；解析失败直接忽略。
     * 播放器里的收藏、选集、换线通过 [emit] 回传网页（favorite / switch / closed 等事件）。
     */
    @JavascriptInterface
    @Suppress("DEPRECATION")
    fun play(payload: String) {
        val json = parse(payload) ?: return
        if (json.optString("url").isBlank()) return
        activity.runOnUiThread {
            val open = PlayerActivity.current
            if (open != null) open.open(json)
            else activity.startActivityForResult(
                PlayerActivity.intentFor(activity, PlayPayloads.stash(json)),
                REQ_PLAYER
            )
        }
    }

    @JavascriptInterface
    fun stop() {
        activity.runOnUiThread { PlayerActivity.closeCurrent() }
    }

    /**
     * 原生搜索输入框。payload: {initial}。
     * 输入框是异步的，结果通过 window.__tvhubInputResult(文本或 null) 回传。
     */
    @JavascriptInterface
    fun requestInput(payload: String) {
        val json = parse(payload)
        val initial = json?.optString("initial").orEmpty()
        activity.runOnUiThread {
            activity.showSearchInput(initial) { value ->
                val script = if (value == null) {
                    "window.__tvhubInputResult&&window.__tvhubInputResult(null)"
                } else {
                    "window.__tvhubInputResult&&window.__tvhubInputResult(${JSONObject.quote(value)})"
                }
                webView.post { webView.evaluateJavascript(script, null) }
            }
        }
    }

    /** 播放器事件回传：window.__tvhubShellEvent({type:'player', event:'time', ...}) */
    fun emit(event: JSONObject) {
        // 传 JSON 字符串，网页侧解析；避免壳与网页对事件结构各写一份
        val script = "window.__tvhubShellEvent&&window.__tvhubShellEvent(${JSONObject.quote(event.toString())})"
        webView.post { webView.evaluateJavascript(script, null) }
    }

    fun destroy() {
        if (current === this) current = null
    }

    private fun parse(text: String?): JSONObject? = try {
        if (text.isNullOrBlank()) null else JSONObject(text)
    } catch (error: Exception) {
        null
    }

    companion object {
        const val NAME = "TvHubNative"
        const val VERSION = "1.0.0"
        // 起播播放器带 requestCode，回来时主界面据此判断这次 onResume 是「从播放器返回」
        const val REQ_PLAYER = 7001

        @Volatile
        var current: ShellBridge? = null
            private set
    }
}
