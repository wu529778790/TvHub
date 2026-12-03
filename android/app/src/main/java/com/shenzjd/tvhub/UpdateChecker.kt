package com.shenzjd.tvhub

import android.os.Handler
import android.os.Looper
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/**
 * 启动时问一次 /api/tv/latest：有新版本就交给界面弹窗。
 * 检查失败一律静默——更新提示不该影响正常看片。
 */
object UpdateChecker {

    data class Info(
        val version: String,
        val notes: String,
        val apkUrl: String,
        val size: Long,
        val updateAvailable: Boolean
    )

    fun check(origin: String, currentVersion: String, onResult: (Info?) -> Unit) {
        Thread {
            val info = try {
                request("$origin/api/tv/latest?current=" + URLEncoder.encode(currentVersion, "UTF-8"))
            } catch (error: Exception) {
                null
            }
            Handler(Looper.getMainLooper()).post { onResult(info) }
        }.apply { isDaemon = true }.start()
    }

    private fun request(url: String): Info? {
        val connection = URL(url).openConnection() as HttpURLConnection
        connection.connectTimeout = 6000
        connection.readTimeout = 6000
        connection.setRequestProperty("Accept", "application/json")
        try {
            if (connection.responseCode != 200) return null
            val text = connection.inputStream.bufferedReader().use { it.readText() }
            val json = JSONObject(text)
            val apk = json.optJSONObject("apk")
            return Info(
                version = json.optString("version"),
                notes = json.optString("notes"),
                apkUrl = apk?.optString("url").orEmpty(),
                size = apk?.optLong("size") ?: 0L,
                updateAvailable = json.optBoolean("updateAvailable", false)
            )
        } finally {
            connection.disconnect()
        }
    }
}
