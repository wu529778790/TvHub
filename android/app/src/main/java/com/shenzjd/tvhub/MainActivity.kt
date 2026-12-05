package com.shenzjd.tvhub

import android.animation.ValueAnimator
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
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.animation.AccelerateDecelerateInterpolator
import android.view.inputmethod.EditorInfo
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast

/**
 * 电视壳主界面：整屏 WebView 跑现有网页，播放交给原生 ExoPlayer（见 [PlayerActivity]）。
 * 遥控器方向键/OK 键由 WebView 直接分发成 DOM 键盘事件，网页里的 TV 导航逻辑照常工作。
 */
class MainActivity : Activity() {

    private lateinit var webView: WebView
    private lateinit var bridge: ShellBridge
    private lateinit var localWeb: LocalWeb
    private lateinit var errorPanel: LinearLayout
    private lateinit var errorTitle: TextView
    private lateinit var errorDetail: TextView
    private lateinit var errorHint: TextView
    private lateinit var splashView: LinearLayout
    private var splashPulse: ValueAnimator? = null
    private var updateChecked = false
    private var downloadId = -1L
    private var currentUrl = ""
    private var localFallbackTried = false
    // 从原生播放器退回来时不要重置首页滚动位置：用户刚在那一屏挑的片，滚回顶部等于把他扔回开头
    private var returningFromPlayer = false

    // 电视上网络异常时 WebView 要等半分钟才回调错误，先自己盯一个超时，别让用户对着黑屏等
    private val mainHandler = Handler(Looper.getMainLooper())
    private var pageLoaded = false
    private val loadWatchdog = Runnable {
        Log.i(TAG, "watchdog fired, pageLoaded=$pageLoaded")
        if (!pageLoaded) showError("加载超时：15 秒内没有收到页面响应")
    }

    // 网页内核（Chromium）的主版本号。页面脚本用了可选链等新语法，老内核连解析都过不去，
    // 只会留下一块空页面，所以要把它量出来，出问题时说清楚是内核太旧。
    @Volatile
    private var chromium = 0

    // 页面加载完成、网页却一直没有回「已启动」（见 ShellBridge.booted）：
    // 多半是内核太旧、脚本解析失败，给一句看得懂的提示，而不是留一块空页面。
    private var pageBooted = false
    private val bootWatchdog = Runnable {
        if (!pageBooted && !errorPanel.isShown) {
            Log.w(TAG, "boot watchdog fired, chromium=$chromium")
            showBootFailure()
        }
    }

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

        localWeb = LocalWeb(this, BuildConfig.TVHUB_REMOTE)

        webView = WebView(this)
        webView.layoutParams = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        )
        webView.setBackgroundColor(BG)
        webView.overScrollMode = View.OVER_SCROLL_NEVER
        // 趁 UA 还是默认值先读内核版本；下面的 UA 标记只追加在末尾，不影响这个数
        chromium = Regex("Chrome/(\\d+)").find(webView.settings.userAgentString.orEmpty())
            ?.groupValues?.get(1)?.toIntOrNull() ?: 0
        Log.i(TAG, "webView chromium=$chromium sdk=${Build.VERSION.SDK_INT}")
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
            useWideViewPort = true
            loadWithOverviewMode = true
            // 电视上系统字号可能被放大，CSS 版式按 960×540 设计，别让 textZoom 把布局撑坏
            textZoom = 100
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            javaScriptCanOpenWindowsAutomatically = false
            // 网页靠这个 UA 标记识别电视壳（无 ?tv=1 参数时也能进电视模式）
            userAgentString = "$userAgentString TvHubTV/1.0"
        }
        CookieManager.getInstance().setAcceptCookie(true)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        bridge = ShellBridge(this, webView)
        webView.addJavascriptInterface(bridge, ShellBridge.NAME)
        // 老 WebView（电视上常见 Chromium 83）出错时只能靠 console 和 logcat 判断，先把 console 落到日志
        webView.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                Log.i(TAG, "console ${message.messageLevel()} ${message.sourceId()}:${message.lineNumber()} ${message.message()}")
                return true
            }
        }
        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                localWeb.intercept(request)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                // 网页线路是 iframe，别把子框架导航丢给系统浏览器
                if (!request.isForMainFrame) return false
                val uri = request.url
                val host = uri.host.orEmpty()
                if (host == LOCAL_HOST || host == remoteHost()) return false
                return openExternal(uri)
            }

            override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
                Log.i(TAG, "onPageStarted $url")
                pageLoaded = false
                pageBooted = false
                mainHandler.removeCallbacks(bootWatchdog)
                startWatchdog()
            }

            override fun onPageFinished(view: WebView, url: String) {
                Log.i(TAG, "onPageFinished $url")
                pageLoaded = true
                mainHandler.removeCallbacks(loadWatchdog)
                hideSplash()
                // UA 之外的第二重保险：页面脚本早期就能读到电视标记
                view.evaluateJavascript("window.__TVHUB_TV__=true", null)
                // 只有随包的页面保证会回「已启动」。远端站点的版本不受这里控制，不盯它
                if (BuildConfig.USE_LOCAL_WEB && Uri.parse(url).host == LOCAL_HOST) armBootWatchdog()
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (!request.isForMainFrame) return
                pageLoaded = true
                mainHandler.removeCallbacks(loadWatchdog)
                mainHandler.removeCallbacks(bootWatchdog)
                // 本地资源异常时先回退远端站点，避免一个缺文件就让电视完全打不开
                if (BuildConfig.USE_LOCAL_WEB && !localFallbackTried && request.url.host == LOCAL_HOST) {
                    localFallbackTried = true
                    Log.w(TAG, "本地资源加载失败，回退远端站点")
                    loadRemote()
                    return
                }
                hideSplash()
                // error.description 在 83 上就是 net::ERR_CONNECTION_TIMED_OUT 这类串，直接给用户看
                showError(error.description?.toString().orEmpty())
            }
        }

        root.addView(webView)
        splashView = buildSplash()
        root.addView(splashView)
        errorPanel = buildErrorPanel()
        root.addView(errorPanel)
        setContentView(root)

        // loadUrl 之后 onPageStarted 可能迟迟不来（DNS 或 TCP 卡住），看门狗从这一刻就开始盯
        startWatchdog()
        val entry = startUrl()
        Log.i(TAG, "loadUrl $entry")
        load(entry)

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
        if (!errorPanel.isShown) {
            // 从播放器返回保持原样：这里再 requestFocus 会让 WebView 把 DOM 焦点挪到页面首个控件，
            // 焦点一跳到顶部搜索框，用户就得从头再走一遍。
            if (returningFromPlayer) {
                returningFromPlayer = false
            } else {
                webView.requestFocus()
                // 从桌面/最近任务重新进来时 WebView 还停在原滚动位置，回到首页要重新从 banner 看起。
                // 详情页/搜索页不动。
                webView.evaluateJavascript(
                    "(function(){try{if(location.hash===''||location.hash==='#/')window.scrollTo(0,0)}catch(e){}return true})()",
                    null
                )
            }
        }
        if (!updateChecked) {
            updateChecked = true
            checkUpdate()
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        // 播放器回来只跳过这一次首页回顶，其它来源（桌面、最近任务）照旧
        if (requestCode == ShellBridge.REQ_PLAYER) returningFromPlayer = true
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(loadWatchdog)
        mainHandler.removeCallbacks(bootWatchdog)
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

    private fun buildSplash(): LinearLayout {
        val box = LinearLayout(this)
        box.orientation = LinearLayout.VERTICAL
        box.gravity = Gravity.CENTER
        box.setBackgroundColor(Color.BLACK)
        box.layoutParams = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        )

        // Apple TV 式开机：黑场 + 应用图标轻轻呼吸，不再用老式的圆形进度圈
        val icon = ImageView(this)
        icon.setImageResource(R.mipmap.ic_launcher)
        icon.layoutParams = LinearLayout.LayoutParams(dp(84), dp(84))
        box.addView(icon)

        val title = TextView(this)
        title.text = "TvHub"
        title.setTextColor(Color.parseColor("#f5f5f7"))
        title.textSize = 20f
        title.gravity = Gravity.CENTER
        title.letterSpacing = 0.08f
        title.setPadding(0, dp(20), 0, 0)
        box.addView(title)

        val bar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal)
        bar.isIndeterminate = true
        bar.indeterminateTintList = android.content.res.ColorStateList.valueOf(Color.parseColor("#f5f5f7"))
        bar.layoutParams = LinearLayout.LayoutParams(dp(120), dp(3)).apply { topMargin = dp(28) }
        box.addView(bar)

        splashPulse = ValueAnimator.ofFloat(1f, 1.06f).apply {
            duration = 1100
            repeatCount = ValueAnimator.INFINITE
            repeatMode = ValueAnimator.REVERSE
            interpolator = AccelerateDecelerateInterpolator()
            addUpdateListener { animation ->
                val scale = animation.animatedValue as Float
                icon.scaleX = scale
                icon.scaleY = scale
            }
            start()
        }
        return box
    }

    private fun hideSplash() {
        if (!::splashView.isInitialized) return
        val view = splashView
        splashPulse?.cancel()
        splashPulse = null
        if (view.parent == null || view.alpha == 0f) return
        view.animate().alpha(0f).setDuration(160).withEndAction {
            (view.parent as? ViewGroup)?.removeView(view)
        }.start()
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

        errorTitle = TextView(this)
        errorTitle.setTextColor(Color.parseColor("#e6edf7"))
        errorTitle.textSize = 20f
        errorTitle.gravity = android.view.Gravity.CENTER
        errorTitle.text = LOAD_ERROR_TITLE
        panel.addView(errorTitle)

        errorDetail = TextView(this)
        errorDetail.setTextColor(Color.parseColor("#8f9bb3"))
        errorDetail.textSize = 14f
        errorDetail.gravity = android.view.Gravity.CENTER
        errorDetail.setPadding(64, 18, 64, 0)
        panel.addView(errorDetail)

        errorHint = TextView(this)
        errorHint.setTextColor(Color.parseColor("#6b7689"))
        errorHint.textSize = 13f
        errorHint.gravity = android.view.Gravity.CENTER
        errorHint.setPadding(64, 26, 64, 0)
        errorHint.text = LOAD_ERROR_HINT
        panel.addView(errorHint)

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

    // 默认是「网络不通」的说法；脚本没跑起来时由 showBootFailure 换成内核相关的说法
    private fun showError(detail: String = "", title: String = LOAD_ERROR_TITLE, hint: String = LOAD_ERROR_HINT) {
        hideSplash()
        errorTitle.text = title
        errorDetail.text = detail
        errorHint.text = hint
        errorPanel.visibility = View.VISIBLE
        errorPanel.requestFocus()
    }

    private fun armBootWatchdog() {
        mainHandler.removeCallbacks(bootWatchdog)
        mainHandler.postDelayed(bootWatchdog, BOOT_TIMEOUT_MS)
    }

    /** 网页首屏画完了（网页侧经 ShellBridge.booted 回调）。 */
    fun onPageBooted() {
        pageBooted = true
        mainHandler.removeCallbacks(bootWatchdog)
        Log.i(TAG, "page booted, chromium=$chromium")
    }

    fun chromiumVersion(): Int = chromium

    private fun showBootFailure() {
        val version = if (chromium > 0) "Chromium $chromium" else "未知版本"
        if (chromium in 1 until MIN_CHROMIUM) {
            showError(
                detail = "网页内核是 $version，TvHub 需要 Chromium $MIN_CHROMIUM 及以上",
                title = "这台电视的系统内核太旧",
                hint = "系统 WebView 随电视固件定制，应用没法自行升级它"
            )
            return
        }
        showError(
            detail = "页面加载完成，但脚本没有运行起来（网页内核 $version）",
            title = "页面没有启动",
            hint = "可以点「重新加载」再试一次"
        )
    }

    private fun startUrl(): String =
        if (BuildConfig.USE_LOCAL_WEB) BuildConfig.TVHUB_URL else BuildConfig.TVHUB_REMOTE + "/?tv=1"

    private fun remoteHost(): String = runCatching { Uri.parse(BuildConfig.TVHUB_REMOTE).host.orEmpty() }.getOrDefault("")

    private fun load(url: String) {
        currentUrl = url
        pageLoaded = false
        errorPanel.visibility = View.GONE
        webView.loadUrl(url)
    }

    private fun loadRemote() {
        errorPanel.visibility = View.GONE
        load(BuildConfig.TVHUB_REMOTE + "/?tv=1")
    }

    private fun openExternal(uri: Uri): Boolean {
        return try {
            startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            true
        } catch (error: Exception) {
            Toast.makeText(this, "没有可以打开这个链接的应用", Toast.LENGTH_SHORT).show()
            true
        }
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun startWatchdog() {
        Log.i(TAG, "watchdog armed")
        mainHandler.removeCallbacks(loadWatchdog)
        mainHandler.postDelayed(loadWatchdog, LOAD_TIMEOUT_MS)
    }

    private fun reload() {
        errorPanel.visibility = View.GONE
        pageLoaded = false
        pageBooted = false
        mainHandler.removeCallbacks(bootWatchdog)
        webView.requestFocus()
        startWatchdog()
        val url = currentUrl.ifBlank { startUrl() }
        Log.i(TAG, "reload $url")
        load(url)
    }

    /**
     * 原生搜索输入框。
     *
     * WebView 里对 input 调 focus() 弹系统输入法的时序在部分电视盒子上不可靠，
     * 这里改用系统 Dialog + EditText，输入法和遥控器选字都交给系统；
     * 结果通过回调交回 ShellBridge，再注入 window.__tvhubInputResult，null 表示取消。
     */
    fun showSearchInput(initial: String, onResult: (String?) -> Unit) {
        val input = EditText(this).apply {
            hint = "片名、剧名或演员"
            setText(initial)
            setSelection(text.length)
            setSingleLine(true)
            inputType = InputType.TYPE_CLASS_TEXT
            imeOptions = EditorInfo.IME_ACTION_SEARCH
            textSize = 22f
            setPadding(dp(20), dp(10), dp(20), dp(10))
        }
        val box = FrameLayout(this).apply {
            setPadding(dp(20), dp(4), dp(20), 0)
            addView(
                input,
                FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                )
            )
        }

        var settled = false
        val finish: (String?) -> Unit = { value ->
            if (!settled) {
                settled = true
                onResult(value)
            }
        }

        val dialog = AlertDialog.Builder(this)
            .setTitle("搜索影视")
            .setView(box)
            .setPositiveButton("搜索", null)
            .setNegativeButton("取消", null)
            .setOnCancelListener { finish(null) }
            .create()

        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE)?.setOnClickListener {
                finish(input.text.toString())
                dialog.dismiss()
            }
            dialog.getButton(AlertDialog.BUTTON_NEGATIVE)?.setOnClickListener {
                finish(null)
                dialog.dismiss()
            }
            // 输入法右下角的「搜索」直接提交，不用再按方向键找按钮
            input.setOnEditorActionListener { _, actionId, event ->
                val submitted = actionId == EditorInfo.IME_ACTION_SEARCH ||
                    (event != null && event.keyCode == android.view.KeyEvent.KEYCODE_ENTER)
                if (!submitted) return@setOnEditorActionListener false
                finish(input.text.toString())
                dialog.dismiss()
                true
            }
            dialog.window?.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE)
            input.requestFocus()
        }

        dialog.show()
        input.requestFocus()
    }

    /** 更新检查走远端站点；本地资源只是一个壳，不暴露版本接口。 */
    private fun checkUpdate() {
        UpdateChecker.check(BuildConfig.TVHUB_REMOTE, BuildConfig.VERSION_NAME) { info ->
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
        const val TAG = "TvHubWeb"
        const val LOCAL_HOST = "appassets.androidplatform.net"
        const val LOAD_TIMEOUT_MS = 15000L
        // 随包的页面从本地加载，首屏在页面加载完成的一瞬间就画好了；等这么久还没有「已启动」就是脚本没跑起来
        const val BOOT_TIMEOUT_MS = 8000L
        // 页面脚本用了可选链和空值合并，Chromium 80 才支持；更老的内核会在解析阶段直接失败
        const val MIN_CHROMIUM = 80
        const val LOAD_ERROR_TITLE = "网络连接失败，请检查网络后重试"
        const val LOAD_ERROR_HINT = "页面已经打包在本地；如果这里打不开，多半是片源接口或当前网络被电视拦住了"
        const val BACK_SCRIPT =
            "(function(){try{return !!(window.__tvhubBack&&window.__tvhubBack())}catch(e){return false}})()"
    }
}
