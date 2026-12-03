package com.shenzjd.tvhub

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast

/**
 * 电视壳主界面：整屏 WebView 跑现有网页，播放交给原生 ExoPlayer（见 [PlayerActivity]）。
 * 遥控器方向键/OK 键由 WebView 直接分发成 DOM 键盘事件，网页里的 TV 导航逻辑照常工作。
 */
class MainActivity : Activity() {

    private lateinit var webView: WebView
    private lateinit var bridge: ShellBridge
    private lateinit var errorPanel: LinearLayout
    private var updateChecked = false
    private var downloadId = -1L

    // 下载完成由系统通知，拿到 DownloadManager 的 content:// 地址直接调安装器
    private val downloadReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action != DownloadManager.ACTION_DOWNLOAD_COMPLETE) return
            val id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L)
            if (id != downloadId) return
            val manager = getSystemService(DOWNLOAD_SERVICE) as DownloadManager
            val uri = manager.getUriForDownloadedFile(id)
            if (uri == null) {
                Toast.makeText(this@MainActivity, "更新包下载失败，可以稍后重试", Toast.LENGTH_LONG).show()
                return
            }
            val install = Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            try {
                startActivity(install)
            } catch (error: Exception) {
                Toast.makeText(this@MainActivity, "没有找到安装程序，请手动打开下载好的 APK", Toast.LENGTH_LONG).show()
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        val root = FrameLayout(this)
        root.setBackgroundColor(BG)

        webView = WebView(this)
        webView.layoutParams = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        )
        webView.setBackgroundColor(BG)
        webView.overScrollMode = View.OVER_SCROLL_NEVER
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
            useWideViewPort = true
            loadWithOverviewMode = true
            // 网页靠这个 UA 标记识别电视壳（无 ?tv=1 参数时也能进电视模式）
            userAgentString = "$userAgentString TvHubTV/1.0"
        }
        CookieManager.getInstance().setAcceptCookie(true)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        bridge = ShellBridge(this, webView)
        webView.addJavascriptInterface(bridge, ShellBridge.NAME)
        webView.webChromeClient = WebChromeClient()
        webView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView, url: String) {
                // UA 之外的第二重保险：页面脚本早期就能读到电视标记
                view.evaluateJavascript("window.__TVHUB_TV__=true", null)
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) showError()
            }
        }

        root.addView(webView)
        errorPanel = buildErrorPanel()
        root.addView(errorPanel)
        setContentView(root)

        webView.loadUrl(BuildConfig.TVHUB_URL)

        val filter = IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(downloadReceiver, filter, Context.RECEIVER_EXPORTED)
        } else {
            @Suppress("UnspecifiedRegisterReceiverFlag")
            registerReceiver(downloadReceiver, filter)
        }
    }

    override fun onResume() {
        super.onResume()
        if (!errorPanel.isShown) webView.requestFocus()
        if (!updateChecked) {
            updateChecked = true
            checkUpdate()
        }
    }

    override fun onDestroy() {
        runCatching { unregisterReceiver(downloadReceiver) }
        bridge.destroy()
        (webView.parent as? ViewGroup)?.removeView(webView)
        webView.destroy()
        super.onDestroy()
    }

    /**
     * 返回键先交给网页处理（弹层、二级页、播放页），网页返回 true 就吞掉；否则退出应用。
     * 用 evaluateJavascript 的异步回调判断，避免壳和网页各退一层。
     */
    @Suppress("DEPRECATION", "OverridingDeprecatedMember")
    override fun onBackPressed() {
        if (errorPanel.isShown) {
            finish()
            return
        }
        webView.evaluateJavascript(BACK_SCRIPT) { result ->
            if (result != "true") finish()
        }
    }

    private fun buildErrorPanel(): LinearLayout {
        val panel = LinearLayout(this)
        panel.orientation = LinearLayout.VERTICAL
        panel.gravity = android.view.Gravity.CENTER
        panel.setBackgroundColor(BG)
        panel.visibility = View.GONE
        panel.layoutParams = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        )

        val text = TextView(this)
        text.setTextColor(Color.parseColor("#e6edf7"))
        text.textSize = 20f
        text.gravity = android.view.Gravity.CENTER
        text.text = "网络连接失败，请检查网络后重试"
        panel.addView(text)

        val retry = Button(this)
        retry.text = "重新加载"
        val params = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        )
        params.topMargin = 32
        retry.layoutParams = params
        retry.setOnClickListener { reload() }
        panel.addView(retry)
        return panel
    }

    private fun showError() {
        errorPanel.visibility = View.VISIBLE
        errorPanel.requestFocus()
    }

    private fun reload() {
        errorPanel.visibility = View.GONE
        webView.requestFocus()
        webView.loadUrl(BuildConfig.TVHUB_URL)
    }

    /** 更新检查只认站点同源接口，换域名时跟着 BuildConfig.TVHUB_URL 走。 */
    private fun checkUpdate() {
        val origin = runCatching {
            val uri = java.net.URI(BuildConfig.TVHUB_URL)
            if (uri.scheme == null || uri.host == null) null else "${uri.scheme}://${uri.host}" + (if (uri.port > 0) ":${uri.port}" else "")
        }.getOrNull() ?: return
        UpdateChecker.check(origin, BuildConfig.VERSION_NAME) { info ->
            if (isFinishing || isDestroyed) return@check
            if (info == null || !info.updateAvailable || info.apkUrl.isBlank()) return@check
            showUpdateDialog(info)
        }
    }

    private fun showUpdateDialog(info: UpdateChecker.Info) {
        val notes = info.notes.trim().lineSequence().filter { it.isNotBlank() }.take(6).joinToString("\n")
        AlertDialog.Builder(this)
            .setTitle("发现新版本 ${info.version}")
            .setMessage(notes.ifBlank { "建议更新到最新版本，修复已知问题。" })
            .setPositiveButton("下载更新") { _, _ -> startUpdateDownload(info) }
            .setNegativeButton("以后再说", null)
            .show()
    }

    /** 用系统下载器落到应用私有目录，完成后调安装器，不需要存储权限。 */
    private fun startUpdateDownload(info: UpdateChecker.Info) {
        val request = DownloadManager.Request(Uri.parse(info.apkUrl))
            .setTitle("TvHub ${info.version}")
            .setDescription("正在下载更新")
            .setMimeType("application/vnd.android.package-archive")
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, "tvhub-${info.version}.apk")
        try {
            val manager = getSystemService(DOWNLOAD_SERVICE) as DownloadManager
            downloadId = manager.enqueue(request)
            Toast.makeText(this, "开始下载更新，完成后会提示安装", Toast.LENGTH_SHORT).show()
        } catch (error: Exception) {
            Toast.makeText(this, "下载启动失败，可以稍后重试", Toast.LENGTH_LONG).show()
        }
    }

    private companion object {
        val BG: Int = Color.parseColor("#0b0f16")
        const val BACK_SCRIPT =
            "(function(){try{return !!(window.__tvhubBack&&window.__tvhubBack())}catch(e){return false}})()"
    }
}
