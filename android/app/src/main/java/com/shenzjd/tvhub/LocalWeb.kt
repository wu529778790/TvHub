package com.shenzjd.tvhub

import android.content.Context
import android.net.Uri
import android.util.Log
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.util.concurrent.TimeUnit

/**
 * 本地前端与数据接口入口。
 *
 * 页面从 https://appassets.androidplatform.net/ 加载，静态资源走 AssetManager；
 * /api/ 接口先交给壳内实现，尚未本地化的接口暂时透传到远端 Worker，便于分批迁移。
 */
class LocalWeb(private val context: Context, private val remoteOrigin: String) {

    private val assetLoader = WebViewAssetLoader.Builder()
        .addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(context))
        .build()

    private val client = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()

    private val config: JSONObject? by lazy {
        try {
            val text = context.assets.open(CONFIG_ASSET).bufferedReader().use { it.readText() }
            JSONObject(text)
        } catch (error: Exception) {
            Log.e(TAG, "读取 $CONFIG_ASSET 失败", error)
            null
        }
    }

    fun intercept(request: WebResourceRequest): WebResourceResponse? {
        val uri = request.url
        return if (uri.path?.startsWith("/api/") == true) handleApi(uri) else assetLoader.shouldInterceptRequest(uri)
    }

    private fun handleApi(uri: Uri): WebResourceResponse = when (uri.path) {
        "/api/sources" -> sourcesResponse()
        "/api/config" -> configResponse()
        else -> proxy(uri)
    }

    private fun sourcesResponse(): WebResourceResponse {
        val data = config ?: return errorResponse(500, "内置片源读取失败")
        val body = JSONObject().apply {
            put("ok", true)
            put("version", data.optInt("version", 1))
            put("sources", data.optJSONArray("publicSources") ?: data.optJSONArray("sources"))
        }
        return jsonResponse(body.toString())
    }

    private fun configResponse(): WebResourceResponse {
        val value = config?.optJSONObject("config") ?: return errorResponse(500, "内置配置读取失败")
        return jsonResponse(value.toString(), cacheControl = "public, max-age=300")
    }

    // 过渡期：没有本地实现的接口仍走 Worker，等 Kotlin 版逐个替换完再删掉这层。
    private fun proxy(uri: Uri): WebResourceResponse {
        val target = buildString {
            append(remoteOrigin.trimEnd('/'))
            append(uri.encodedPath.orEmpty())
            uri.encodedQuery?.takeIf { it.isNotEmpty() }?.let { append('?').append(it) }
        }
        val request = Request.Builder()
            .url(target)
            .header("Accept", "*/*")
            .header("User-Agent", UA)
            .header("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.6")
            .build()

        return try {
            val response = client.newCall(request).execute()
            val body = response.body
            if (body == null) {
                response.close()
                return errorResponse(502, "上游没有返回内容")
            }
            val contentType = response.header("Content-Type") ?: "application/octet-stream"
            val mime = contentType.substringBefore(';').trim().ifEmpty { "application/octet-stream" }
            val headers = LinkedHashMap<String, String>()
            headers["Cache-Control"] = response.header("Cache-Control") ?: "no-store"
            response.header("ETag")?.let { headers["ETag"] = it }
            headers["X-Content-Type-Options"] = "nosniff"
            WebResourceResponse(
                mime,
                charsetOf(contentType, mime),
                response.code,
                response.message.ifBlank { "OK" },
                headers,
                body.byteStream()
            )
        } catch (error: Exception) {
            Log.w(TAG, "代理 ${uri.path} 失败: ${error.message}")
            errorResponse(502, "网络请求失败")
        }
    }

    private fun jsonResponse(
        body: String,
        status: Int = 200,
        cacheControl: String = "no-store"
    ): WebResourceResponse {
        val headers = mapOf(
            "Content-Type" to "application/json; charset=utf-8",
            "Cache-Control" to cacheControl,
            "X-Content-Type-Options" to "nosniff"
        )
        return WebResourceResponse(
            "application/json",
            "utf-8",
            status,
            if (status == 200) "OK" else "Error",
            headers,
            ByteArrayInputStream(body.toByteArray(Charsets.UTF_8))
        )
    }

    private fun errorResponse(status: Int, message: String): WebResourceResponse {
        val body = JSONObject().apply {
            put("ok", false)
            put("error", message)
        }
        return jsonResponse(body.toString(), status)
    }

    // 只给文本类响应带 charset；图片带 charset 会被部分 WebView 当成文本处理。
    private fun charsetOf(contentType: String, mime: String): String? {
        val textual = mime.startsWith("text/") ||
            mime.contains("json") ||
            mime.contains("javascript") ||
            mime.contains("xml") ||
            mime.contains("mpegurl")
        if (!textual) return null
        return CHARSET.find(contentType)?.groupValues?.get(1)?.trim('"', ' ') ?: "utf-8"
    }

    companion object {
        private const val TAG = "LocalWeb"
        private const val CONFIG_ASSET = "web-config.json"
        private const val UA =
            "Mozilla/5.0 (Linux; Android 9; TV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36"
        private val CHARSET = Regex("charset=([^;\\s]+)", RegexOption.IGNORE_CASE)
    }
}
